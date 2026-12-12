import { randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { evaluateAll } from '@visapath/rules-engine';
import type { ApplicantProfile, ScreeningReport } from '@visapath/schema';
import { decryptJson, encryptJson, KEY_PROVIDER, newDataKey, type KeyProvider } from '../crypto/envelope';
import { DB, type Db, type Tx } from '../db/db';
import { audit } from '../security/audit';
import type { ApplicantContext } from '../security/session.service';
import { RulesetService } from '../rules/ruleset.service';

export type ConsentKind = 'data_processing' | 'ai_processing' | 'document_processing' | 'attorney_share';

/** AAD strings bind each ciphertext to its exact row; a copied blob fails authentication elsewhere. */
export const aad = {
  profile: (sessionId: string, version: number) => `applicant_profiles:${sessionId}:${version}`,
  evaluation: (sessionId: string, id: string) => `evaluations:${sessionId}:${id}`,
  handoff: (id: string) => `attorney_handoffs:${id}`,
};

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

@Injectable()
export class ApplicantService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(KEY_PROVIDER) private readonly keys: KeyProvider,
    @Inject(RulesetService) private readonly rules: RulesetService,
  ) {}

  scope<T>(a: ApplicantContext, fn: (tx: Tx) => Promise<T>) {
    return this.db.withScope({ sessionId: a.sessionId, role: 'applicant' }, fn);
  }

  private async latestConsent(tx: Tx, kind: ConsentKind): Promise<{ id: string; granted: boolean } | null> {
    const rows = await tx<{ id: string; granted: boolean }[]>`
      SELECT id, granted FROM consents WHERE kind = ${kind} ORDER BY created_at DESC, id DESC LIMIT 1`;
    return rows[0] ?? null;
  }

  async requireConsent(tx: Tx, kind: ConsentKind): Promise<string> {
    const c = await this.latestConsent(tx, kind);
    if (!c?.granted) throw new ForbiddenException({ error: 'consent_required', consent: kind });
    return c.id;
  }

  // ---------- consents ----------
  async recordConsent(a: ApplicantContext, kind: ConsentKind, granted: boolean, textVersion: string) {
    return this.scope(a, async (tx) => {
      const [row] = await tx<{ id: string; created_at: Date }[]>`
        INSERT INTO consents (session_id, kind, granted, text_version)
        VALUES (${a.sessionId}, ${kind}, ${granted}, ${textVersion}) RETURNING id, created_at`;
      await audit(tx, {
        actorType: 'applicant', actorId: a.sessionId, action: granted ? 'consent.grant' : 'consent.withdraw',
        entity: 'consent', entityId: row!.id, metadata: { kind, textVersion },
      });
      return { id: row!.id, kind, granted, textVersion, createdAt: row!.created_at };
    });
  }

  async listConsents(a: ApplicantContext) {
    return this.scope(a, (tx) => tx`
      SELECT DISTINCT ON (kind) id, kind, granted, text_version AS "textVersion", created_at AS "createdAt"
      FROM consents ORDER BY kind, created_at DESC, id DESC`);
  }

  // ---------- profile ----------
  async saveProfile(a: ApplicantContext, profile: ApplicantProfile) {
    return this.scope(a, async (tx) => {
      await this.requireConsent(tx, 'data_processing');
      const [row] = await tx<{ next: number }[]>`
        SELECT coalesce(max(version), 0)::int + 1 AS next FROM applicant_profiles`;
      const next = row!.next;
      await tx`
        INSERT INTO applicant_profiles (session_id, version, payload_enc)
        VALUES (${a.sessionId}, ${next}, ${encryptJson(a.dek, profile, aad.profile(a.sessionId, next))})`;
      await audit(tx, { actorType: 'applicant', actorId: a.sessionId, action: 'profile.save', entity: 'profile', metadata: { version: next } });
      return { version: next };
    });
  }

  async loadLatestProfile(tx: Tx, a: ApplicantContext): Promise<{ version: number; profile: ApplicantProfile } | null> {
    const rows = await tx<{ version: number; payload_enc: Buffer }[]>`
      SELECT version, payload_enc FROM applicant_profiles ORDER BY version DESC LIMIT 1`;
    const row = rows[0];
    if (!row) return null;
    return { version: row.version, profile: decryptJson<ApplicantProfile>(a.dek, row.payload_enc, aad.profile(a.sessionId, row.version)) };
  }

  async getProfile(a: ApplicantContext) {
    const latest = await this.scope(a, (tx) => this.loadLatestProfile(tx, a));
    if (!latest) throw new NotFoundException({ error: 'profile_not_found' });
    return latest;
  }

  // ---------- evaluations ----------
  async evaluate(a: ApplicantContext) {
    const registry = await this.rules.current();
    return this.scope(a, async (tx) => {
      await this.requireConsent(tx, 'data_processing');
      const latest = await this.loadLatestProfile(tx, a);
      if (!latest) throw new ConflictException({ error: 'profile_required' });
      const report = evaluateAll(latest.profile, registry, { evaluatedAt: today() });
      const id = randomUUID();
      const statusSummary = Object.fromEntries(report.results.map((r) => [r.classificationId, r.status]));
      await tx`
        INSERT INTO evaluations (id, session_id, profile_version, ruleset_version, ruleset_hash, evaluated_at, as_of_date, report_enc, status_summary)
        VALUES (${id}, ${a.sessionId}, ${latest.version}, ${report.rulesetVersion}, ${report.rulesetHash}, ${report.evaluatedAt},
                ${report.asOfDate}, ${encryptJson(a.dek, report, aad.evaluation(a.sessionId, id))}, ${tx.json(statusSummary)})`;
      await audit(tx, {
        actorType: 'applicant', actorId: a.sessionId, action: 'evaluation.create', entity: 'evaluation', entityId: id,
        metadata: { rulesetVersion: report.rulesetVersion, profileVersion: latest.version },
      });
      return { id, profileVersion: latest.version, report };
    });
  }

  async getEvaluation(a: ApplicantContext, id: string) {
    const rows = await this.scope(a, (tx) => tx<{ id: string; profile_version: number; report_enc: Buffer }[]>`
      SELECT id, profile_version, report_enc FROM evaluations WHERE id = ${id}`);
    const row = rows[0];
    if (!row) throw new NotFoundException({ error: 'evaluation_not_found' });
    return {
      id: row.id,
      profileVersion: row.profile_version,
      report: decryptJson<ScreeningReport>(a.dek, row.report_enc, aad.evaluation(a.sessionId, row.id)),
    };
  }

  // ---------- attorney handoff ----------
  async createHandoff(a: ApplicantContext, orgId: string | null) {
    return this.scope(a, async (tx) => {
      const consentId = await this.requireConsent(tx, 'attorney_share');
      if (orgId) {
        const org = await tx`SELECT 1 FROM orgs WHERE id = ${orgId}`;
        if (org.length === 0) throw new NotFoundException({ error: 'org_not_found' });
      }
      const latest = await this.loadLatestProfile(tx, a);
      if (!latest) throw new ConflictException({ error: 'profile_required' });
      const evals = await tx<{ id: string; report_enc: Buffer }[]>`
        SELECT id, report_enc FROM evaluations WHERE profile_version = ${latest.version} ORDER BY created_at DESC LIMIT 1`;
      const lastEval = evals[0];
      const aiConsent = await this.latestConsent(tx, 'ai_processing');
      const snapshot = {
        // Whether the applicant allowed AI processing when they shared; the attorney-side brief honours it.
        aiConsent: aiConsent?.granted === true,
        profileVersion: latest.version,
        profile: latest.profile,
        evaluation: lastEval ? decryptJson(a.dek, lastEval.report_enc, aad.evaluation(a.sessionId, lastEval.id)) : null,
        sharedAt: new Date().toISOString(),
      };
      const id = randomUUID();
      const dek = newDataKey();
      const { wrapped, keyId } = await this.keys.wrap(dek);
      await tx`
        INSERT INTO attorney_handoffs (id, session_id, org_id, consent_id, snapshot_enc, dek_wrapped, key_id)
        VALUES (${id}, ${a.sessionId}, ${orgId}, ${consentId}, ${encryptJson(dek, snapshot, aad.handoff(id))}, ${wrapped}, ${keyId})`;
      await audit(tx, {
        actorType: 'applicant', actorId: a.sessionId, action: 'handoff.create', entity: 'handoff', entityId: id,
        metadata: { orgId, profileVersion: latest.version },
      });
      return { id, status: 'submitted' as const, orgId };
    });
  }

  async listHandoffs(a: ApplicantContext) {
    return this.scope(a, (tx) => tx`
      SELECT id, org_id AS "orgId", status, created_at AS "createdAt" FROM attorney_handoffs ORDER BY created_at DESC`);
  }

  // ---------- data portability ----------
  async exportAll(a: ApplicantContext) {
    return this.scope(a, async (tx) => {
      const consents = await tx`
        SELECT kind, granted, text_version AS "textVersion", created_at AS "createdAt" FROM consents ORDER BY created_at`;
      const profiles = await tx<{ version: number; payload_enc: Buffer; created_at: Date }[]>`
        SELECT version, payload_enc, created_at FROM applicant_profiles ORDER BY version`;
      const evaluations = await tx<{ id: string; report_enc: Buffer; created_at: Date }[]>`
        SELECT id, report_enc, created_at FROM evaluations ORDER BY created_at`;
      const handoffs = await tx`SELECT id, org_id AS "orgId", status, created_at AS "createdAt" FROM attorney_handoffs ORDER BY created_at`;
      await audit(tx, { actorType: 'applicant', actorId: a.sessionId, action: 'data.export', entity: 'session', entityId: a.sessionId });
      return {
        sessionId: a.sessionId,
        exportedAt: new Date().toISOString(),
        consents,
        profiles: profiles.map((p) => ({
          version: p.version,
          createdAt: p.created_at,
          profile: decryptJson(a.dek, p.payload_enc, aad.profile(a.sessionId, p.version)),
        })),
        evaluations: evaluations.map((e) => ({
          id: e.id,
          createdAt: e.created_at,
          report: decryptJson(a.dek, e.report_enc, aad.evaluation(a.sessionId, e.id)),
        })),
        handoffs,
      };
    });
  }
}

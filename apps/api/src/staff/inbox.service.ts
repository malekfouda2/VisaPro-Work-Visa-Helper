import { randomUUID } from 'node:crypto';
import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { briefCase, PROMPT_VERSIONS, RecordingLlmClient, redactPII, type CaseBrief, type LlmClient } from '@visapath/ai';
import type { ScreeningReport } from '@visapath/schema';
import { decryptJson, encryptJson, KEY_PROVIDER, type KeyProvider } from '../crypto/envelope';
import { DB, type Db, type Tx } from '../db/db';
import { LLM } from '../modules/ai.service';
import { aad } from '../modules/applicant.service';
import { audit } from '../security/audit';
import { StaffAuthService, type StaffContext } from './staff-auth.service';

export type HandoffStatus = 'submitted' | 'accepted' | 'closed' | 'withdrawn';

interface Snapshot {
  aiConsent?: boolean;
  profileVersion: number;
  profile: Record<string, unknown>;
  evaluation: ScreeningReport | null;
  sharedAt: string;
}

const noteAad = (handoffId: string, noteId: string) => `handoff_notes:${handoffId}:${noteId}`;
const briefAad = (handoffId: string) => `attorney_handoffs.brief:${handoffId}`;

const ALLOWED_STATUS: Record<HandoffStatus, HandoffStatus[]> = {
  submitted: ['accepted', 'closed'],
  accepted: ['closed'],
  closed: [],
  withdrawn: [],
};

/** Readable label/value pairs for the brief; keeps the model away from raw ids and nested structures. */
export function factLines(profile: Record<string, unknown>): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  const label = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
  for (const [k, v] of Object.entries(profile)) {
    if (v === null || v === undefined || (Array.isArray(v) && v.length === 0)) continue;
    const value = typeof v === 'object' ? JSON.stringify(v) : String(v);
    out.push({ label: label(k), value: redactPII(value.slice(0, 1500)).text });
  }
  return out;
}

/**
 * Attorney inbox. Visibility is enforced by RLS (firm members see their firm's handoffs; admins see routing
 * metadata only). Snapshots and notes are decrypted here with the handoff's own data key, never for admins.
 */
@Injectable()
export class InboxService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(KEY_PROVIDER) private readonly keys: KeyProvider,
    @Inject(LLM) private readonly llm: LlmClient | null,
    @Inject(StaffAuthService) private readonly auth: StaffAuthService,
  ) {}

  private isFirm(s: StaffContext) {
    return s.roles.includes('attorney') || s.roles.includes('case_manager');
  }

  list(s: StaffContext, status?: HandoffStatus) {
    return this.auth.scope(s, (tx) => tx`
      SELECT id, org_id AS "orgId", status, created_at AS "createdAt", updated_at AS "updatedAt",
             brief_source AS "briefSource",
             (SELECT count(*)::int FROM handoff_notes n WHERE n.handoff_id = h.id) AS "noteCount"
        FROM attorney_handoffs h
       WHERE ${status ? tx`status = ${status}` : tx`true`}
       ORDER BY created_at DESC LIMIT 200`);
  }

  private async loadFirm(tx: Tx, s: StaffContext, id: string) {
    if (!this.isFirm(s)) throw new ForbiddenException({ error: 'role_required', roles: ['attorney', 'case_manager'] });
    const rows = await tx<{ id: string; org_id: string; status: HandoffStatus; created_at: Date; updated_at: Date; snapshot_enc: Buffer; dek_wrapped: Buffer; key_id: string; brief_enc: Buffer | null; brief_source: string | null }[]>`
      SELECT id, org_id, status, created_at, updated_at, snapshot_enc, dek_wrapped, key_id, brief_enc, brief_source
        FROM attorney_handoffs WHERE id = ${id}`;
    const row = rows[0];
    if (!row) throw new NotFoundException({ error: 'handoff_not_found' });
    const dek = await this.keys.unwrap(row.dek_wrapped, row.key_id);
    return { row, dek, snapshot: decryptJson<Snapshot>(dek, row.snapshot_enc, aad.handoff(id)) };
  }

  async get(s: StaffContext, id: string) {
    return this.auth.scope(s, async (tx) => {
      const { row, dek, snapshot } = await this.loadFirm(tx, s, id);
      const notes = await tx<{ id: string; author_id: string; body_enc: Buffer; created_at: Date; author: string | null }[]>`
        SELECT n.id, n.author_id, n.body_enc, n.created_at, u.display_name AS author
          FROM handoff_notes n LEFT JOIN staff_users u ON u.id = n.author_id
         WHERE n.handoff_id = ${id} ORDER BY n.created_at`;
      await audit(tx, { actorType: 'staff', actorId: s.staffId, action: 'handoff.view', entity: 'handoff', entityId: id });
      return {
        id, orgId: row.org_id, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
        snapshot,
        brief: row.brief_enc ? { brief: decryptJson<CaseBrief>(dek, row.brief_enc, briefAad(id)), source: row.brief_source } : null,
        notes: notes.map((n) => ({ id: n.id, authorId: n.author_id, author: n.author, createdAt: n.created_at, body: decryptJson<{ body: string }>(dek, n.body_enc, noteAad(id, n.id)).body })),
      };
    });
  }

  async setStatus(s: StaffContext, id: string, status: HandoffStatus) {
    return this.auth.scope(s, async (tx) => {
      const { row } = await this.loadFirm(tx, s, id);
      if (!ALLOWED_STATUS[row.status].includes(status)) throw new ForbiddenException({ error: 'invalid_status_change', from: row.status, to: status });
      await tx`UPDATE attorney_handoffs SET status = ${status} WHERE id = ${id}`;
      await audit(tx, { actorType: 'staff', actorId: s.staffId, action: 'handoff.status', entity: 'handoff', entityId: id, metadata: { from: row.status, to: status } });
      return { id, status };
    });
  }

  async addNote(s: StaffContext, id: string, body: string) {
    return this.auth.scope(s, async (tx) => {
      const { dek } = await this.loadFirm(tx, s, id);
      const noteId = randomUUID();
      await tx`INSERT INTO handoff_notes (id, handoff_id, author_id, body_enc) VALUES (${noteId}, ${id}, ${s.staffId}, ${encryptJson(dek, { body }, noteAad(id, noteId))})`;
      await audit(tx, { actorType: 'staff', actorId: s.staffId, action: 'handoff.note', entity: 'handoff', entityId: id });
      return { id: noteId };
    });
  }

  /** Generates (or regenerates) the case brief. AI only when the applicant allowed AI processing. */
  async brief(s: StaffContext, id: string) {
    const loaded = await this.auth.scope(s, (tx) => this.loadFirm(tx, s, id));
    const { snapshot, dek } = loaded;
    if (!snapshot.evaluation) throw new NotFoundException({ error: 'no_results_shared' });
    const useAi = snapshot.aiConsent === true && this.llm !== null;
    const rec = useAi ? new RecordingLlmClient(this.llm!) : null;
    const result = await briefCase(rec, { facts: factLines(snapshot.profile), report: snapshot.evaluation });
    await this.auth.scope(s, async (tx) => {
      for (const r of rec?.records ?? []) {
        await tx`
          INSERT INTO ai_calls (session_id, task, model, prompt_version, outcome, fell_back, input_tokens, output_tokens, cache_read_tokens, latency_ms)
          VALUES (NULL, ${r.task}, ${r.model}, ${PROMPT_VERSIONS[r.task]}, ${r.outcome}, ${r.fellBack}, ${r.inputTokens}, ${r.outputTokens}, ${r.cacheReadTokens}, ${r.latencyMs})`;
      }
      await tx`UPDATE attorney_handoffs SET brief_enc = ${encryptJson(dek, result.brief, briefAad(id))}, brief_source = ${result.source} WHERE id = ${id}`;
      await audit(tx, { actorType: 'staff', actorId: s.staffId, action: 'handoff.brief', entity: 'handoff', entityId: id, metadata: { source: result.source, violations: result.violations.length } });
    });
    return { brief: result.brief, source: result.source, aiAllowed: snapshot.aiConsent === true };
  }

  // ---------- admin routing (metadata only) ----------
  adminList(s: StaffContext) {
    return this.auth.scope(s, (tx) => tx`
      SELECT h.id, h.org_id AS "orgId", o.name AS "orgName", h.status, h.created_at AS "createdAt"
        FROM attorney_handoffs h LEFT JOIN orgs o ON o.id = h.org_id
       ORDER BY (h.org_id IS NULL) DESC, h.created_at DESC LIMIT 200`);
  }

  async assign(s: StaffContext, id: string, orgId: string) {
    return this.auth.scope(s, async (tx) => {
      const org = await tx`SELECT 1 FROM orgs WHERE id = ${orgId}`;
      if (org.length === 0) throw new NotFoundException({ error: 'org_not_found' });
      const rows = await tx`UPDATE attorney_handoffs SET org_id = ${orgId} WHERE id = ${id} AND status = 'submitted' RETURNING id`;
      if (rows.length === 0) throw new NotFoundException({ error: 'handoff_not_found' });
      await audit(tx, { actorType: 'staff', actorId: s.staffId, action: 'handoff.assign', entity: 'handoff', entityId: id, metadata: { orgId } });
      return { id, orgId };
    });
  }
}

import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { buildRegistry, contentOf, diffRulesets, hashContent, runSuite, type RulesetContent, type ValidationIssue } from '@visapath/rulesets';
import type { Tx } from '../db/db';
import { audit } from '../security/audit';
import { StaffAuthService, type StaffContext } from '../staff/staff-auth.service';
import { RulesetService } from './ruleset.service';

type Status = 'draft' | 'in_review' | 'approved' | 'published' | 'superseded' | 'rejected';

interface VersionRow {
  id: string;
  version: string;
  status: Status;
  content: RulesetContent;
  content_hash: string;
  validation: ValidationIssue[];
  suite: SuiteSummary | null;
  suite_passed: boolean;
  change_note: string;
  created_by: string | null;
  reviewed_by: string | null;
  review_note: string | null;
}

export interface SuiteSummary {
  total: number;
  failed: number;
  failures: { id: string; title: string; failures: string[] }[];
}

/** DB trigger messages are safe to show staff (they are ours); everything else stays generic. */
function dbRuleError(e: unknown): never {
  const msg = e instanceof Error ? e.message : '';
  const known = ['only drafts can', 'only the author', 'the test suite must pass', 'rule_approver role required', 'a second person must review', 'approver or admin required', 'invalid status change', 'version is not approved', 'new versions start'];
  const hit = known.find((k) => msg.includes(k));
  if (hit) throw new ForbiddenException({ error: 'workflow_rule', message: msg.replace(/^.*?ERROR:\s*/, '') });
  if (msg.includes('ruleset_versions_version_key')) throw new ConflictException({ error: 'version_exists' });
  if (msg.includes('row-level security')) throw new ForbiddenException({ error: 'role_required' });
  throw e;
}

function bumpPatch(v: string): string {
  const [a, b, c] = v.split('.').map(Number);
  return `${a}.${b}.${(c ?? 0) + 1}`;
}

/** Validates content and runs the release-gate suite (KB acceptance T01–T24 + boundary cases). */
export function check(content: unknown): { content: RulesetContent | null; issues: ValidationIssue[]; suite: SuiteSummary | null; passed: boolean; hash: string | null } {
  const built = buildRegistry(content);
  if (!built.ok) return { content: null, issues: built.issues, suite: null, passed: false, hash: null };
  const result = runSuite(built.registry);
  const suite: SuiteSummary = {
    total: result.total,
    failed: result.failed,
    failures: result.cases.filter((c) => !c.passed).slice(0, 50).map((c) => ({ id: c.id, title: c.title, failures: c.failures.slice(0, 10) })),
  };
  const parsed = contentOf(built.registry);
  return { content: parsed, issues: built.issues, suite, passed: result.passed, hash: hashContent(parsed) };
}

/**
 * Rules studio: draft → in_review → approved → published, with a two-person rule enforced by the database
 * (reviewer ≠ author) and the full test suite re-run at every gate.
 */
@Injectable()
export class StudioService {
  constructor(
    @Inject(StaffAuthService) private readonly auth: StaffAuthService,
    @Inject(RulesetService) private readonly live: RulesetService,
  ) {}

  private async load(tx: Tx, id: string): Promise<VersionRow> {
    const rows = await tx<VersionRow[]>`
      SELECT id, version, status, content, content_hash, validation, suite, suite_passed, change_note, created_by, reviewed_by, review_note
        FROM ruleset_versions WHERE id = ${id}`;
    if (!rows[0]) throw new NotFoundException({ error: 'ruleset_version_not_found' });
    return rows[0];
  }

  list(s: StaffContext) {
    return this.auth.scope(s, (tx) => tx`
      SELECT v.id, v.version, v.status, v.change_note AS "changeNote", v.suite_passed AS "suitePassed",
             v.suite->'failed' AS "suiteFailed", jsonb_array_length(v.validation) AS "issueCount",
             v.created_by AS "createdBy", a.display_name AS "author", v.reviewed_by AS "reviewedBy", r.display_name AS "reviewer",
             v.created_at AS "createdAt", v.updated_at AS "updatedAt", v.published_at AS "publishedAt"
        FROM ruleset_versions v
        LEFT JOIN staff_users a ON a.id = v.created_by
        LEFT JOIN staff_users r ON r.id = v.reviewed_by
       ORDER BY v.created_at DESC LIMIT 100`);
  }

  get(s: StaffContext, id: string) {
    return this.auth.scope(s, async (tx) => {
      const v = await this.load(tx, id);
      return {
        id: v.id, version: v.version, status: v.status, content: v.content, hash: v.content_hash, validation: v.validation,
        suite: v.suite, suitePassed: v.suite_passed, changeNote: v.change_note, createdBy: v.created_by, reviewedBy: v.reviewed_by,
        reviewNote: v.review_note, mine: v.created_by === s.staffId,
      };
    });
  }

  /** New draft copied from a version (default: the published one). */
  async createDraft(s: StaffContext, basedOn: string | null, changeNote: string) {
    return this.auth.scope(s, async (tx) => {
      const base = basedOn
        ? await this.load(tx, basedOn)
        : (await tx<VersionRow[]>`SELECT id, version, content FROM ruleset_versions WHERE status = 'published'`)[0];
      if (!base) throw new NotFoundException({ error: 'no_published_ruleset' });
      const taken = new Set((await tx<{ version: string }[]>`SELECT version FROM ruleset_versions`).map((r) => r.version));
      let version = bumpPatch(base.version);
      while (taken.has(version)) version = bumpPatch(version);
      const content = { ...base.content, version };
      const c = check(content);
      try {
        const [row] = await tx<{ id: string }[]>`
          INSERT INTO ruleset_versions (version, based_on, content, content_hash, validation, suite, suite_passed, change_note, created_by)
          VALUES (${version}, ${base.id}, ${tx.json(content as never)}, ${c.hash ?? ''}, ${tx.json(c.issues as never)},
                  ${c.suite ? tx.json(c.suite as never) : null}, ${c.passed}, ${changeNote}, ${s.staffId})
          RETURNING id`;
        await audit(tx, { actorType: 'staff', actorId: s.staffId, action: 'ruleset.draft', entity: 'ruleset_version', entityId: row!.id, metadata: { version, basedOn: base.version } });
        return { id: row!.id, version };
      } catch (e) {
        dbRuleError(e);
      }
    });
  }

  /** Saves a draft. The content is validated and the suite re-run on every save, so the result always matches. */
  async saveDraft(s: StaffContext, id: string, content: unknown, changeNote: string | undefined) {
    const c = check(content);
    if (!c.content) {
      // Keep nothing invalid: report the schema problems without saving.
      return { saved: false, validation: c.issues, suite: null, suitePassed: false };
    }
    const version = c.content.version;
    return this.auth.scope(s, async (tx) => {
      try {
        const rows = await tx`
          UPDATE ruleset_versions
             SET content = ${tx.json(c.content as never)}, version = ${version}, content_hash = ${c.hash!},
                 validation = ${tx.json(c.issues as never)}, suite = ${tx.json(c.suite as never)}, suite_passed = ${c.passed},
                 change_note = coalesce(${changeNote ?? null}, change_note)
           WHERE id = ${id} RETURNING id`;
        if (rows.length === 0) throw new NotFoundException({ error: 'ruleset_version_not_found' });
      } catch (e) {
        if (e instanceof NotFoundException) throw e;
        dbRuleError(e);
      }
      await audit(tx, { actorType: 'staff', actorId: s.staffId, action: 'ruleset.save', entity: 'ruleset_version', entityId: id, metadata: { version, suitePassed: c.passed, errors: c.issues.filter((i) => i.severity === 'error').length } });
      return { saved: true, validation: c.issues, suite: c.suite, suitePassed: c.passed, version };
    });
  }

  private async transition(s: StaffContext, id: string, to: Status, note?: string) {
    return this.auth.scope(s, async (tx) => {
      const v = await this.load(tx, id);
      // Gates re-check the stored content: a passing suite is required to submit, approve and publish.
      if (['in_review', 'approved', 'published'].includes(to)) {
        const c = check(v.content);
        if (!c.passed || c.issues.some((i) => i.severity === 'error')) throw new BadRequestException({ error: 'suite_failed', suite: c.suite, validation: c.issues });
        if (c.hash !== v.content_hash) throw new ConflictException({ error: 'content_hash_mismatch' });
      }
      try {
        if (to === 'published') await tx`SELECT publish_ruleset(${id})`;
        else await tx`UPDATE ruleset_versions SET status = ${to}, review_note = coalesce(${note ?? null}, review_note) WHERE id = ${id}`;
      } catch (e) {
        dbRuleError(e);
      }
      await audit(tx, { actorType: 'staff', actorId: s.staffId, action: `ruleset.${to}`, entity: 'ruleset_version', entityId: id, metadata: { version: v.version, from: v.status } });
      return { id, status: to, version: v.version };
    });
  }

  submit = (s: StaffContext, id: string) => this.transition(s, id, 'in_review');
  withdraw = (s: StaffContext, id: string) => this.transition(s, id, 'draft');
  approve = (s: StaffContext, id: string, note: string) => this.transition(s, id, 'approved', note);
  reject = (s: StaffContext, id: string, note: string) => this.transition(s, id, 'rejected', note);

  async publish(s: StaffContext, id: string) {
    const r = await this.transition(s, id, 'published');
    await this.live.refresh();
    return r;
  }

  async deleteDraft(s: StaffContext, id: string) {
    return this.auth.scope(s, async (tx) => {
      try {
        const rows = await tx`DELETE FROM ruleset_versions WHERE id = ${id} RETURNING id`;
        if (rows.length === 0) throw new NotFoundException({ error: 'ruleset_version_not_found' });
      } catch (e) {
        if (e instanceof NotFoundException) throw e;
        dbRuleError(e);
      }
      await audit(tx, { actorType: 'staff', actorId: s.staffId, action: 'ruleset.delete', entity: 'ruleset_version', entityId: id });
      return { deleted: true };
    });
  }

  /** Changes from `against` (default: the version it was based on, else the published one) to `id`. */
  async diff(s: StaffContext, id: string, against?: string) {
    return this.auth.scope(s, async (tx) => {
      const v = await this.load(tx, id);
      let baseId = against;
      if (!baseId) {
        const [b] = await tx<{ id: string }[]>`
          SELECT coalesce((SELECT based_on FROM ruleset_versions WHERE id = ${id}),
                          (SELECT id FROM ruleset_versions WHERE status = 'published')) AS id`;
        baseId = b?.id ?? undefined;
      }
      if (!baseId || baseId === id) return { base: null, changes: [] };
      const base = await this.load(tx, baseId);
      return { base: { id: base.id, version: base.version }, changes: diffRulesets(base.content, v.content) };
    });
  }

  // ---------- review tasks (source monitor, dataset staleness) ----------
  tasks(s: StaffContext, status: 'open' | 'resolved' | 'dismissed' = 'open') {
    return this.auth.scope(s, (tx) => tx`
      SELECT id, kind, status, subject, affected, summary, summary_source AS "summarySource", details,
             created_at AS "createdAt", resolved_at AS "resolvedAt", resolution_note AS "resolutionNote"
        FROM review_tasks WHERE status = ${status} ORDER BY created_at DESC LIMIT 200`);
  }

  async resolveTask(s: StaffContext, id: string, status: 'resolved' | 'dismissed', note: string) {
    return this.auth.scope(s, async (tx) => {
      const rows = await tx`
        UPDATE review_tasks SET status = ${status}, resolved_by = ${s.staffId}, resolved_at = now(), resolution_note = ${note}
         WHERE id = ${id} AND status = 'open' RETURNING id`;
      if (rows.length === 0) throw new NotFoundException({ error: 'task_not_found' });
      await audit(tx, { actorType: 'staff', actorId: s.staffId, action: `review_task.${status}`, entity: 'review_task', entityId: id });
      return { id, status };
    });
  }
}

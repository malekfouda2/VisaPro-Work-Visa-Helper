/**
 * Phase 6 integration tests: staff SSO (mock OIDC provider), RBAC, attorney inbox, rules studio (two-person
 * publish), review tasks, analytics, audit and save-&-resume links. Real Postgres, non-superuser owner.
 */
import { randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadConfig } from '../../src/config';
import { createDb, type Db } from '../../src/db/db';
import { migrate } from '../../src/db/migrator';
import { seedRuleset } from '../../src/db/seed-ruleset';
import type { Mailer } from '../../src/modules/resume.service';
import { RulesetService } from '../../src/rules/ruleset.service';
import { startMockIdp, type MockIdp } from '../support/mock-idp';

const OWNER_URL = process.env.TEST_DATABASE_URL_MIGRATOR ?? 'postgres://visapath_owner:test_owner_pw@127.0.0.1:55432/visapath_test';
const APP_URL = process.env.TEST_DATABASE_URL ?? 'postgres://visapath_app:test_app_pw@127.0.0.1:55432/visapath_test';
const ORIGIN = 'http://localhost:3000';
const IDP_PORT = 54_455;
const run = randomBytes(4).toString('hex'); // unique emails per run (the test DB persists across files)
const mail = (who: string) => `${who}.${run}@example.test`;

let app: NestFastifyApplication;
let db: Db;
let owner: postgres.Sql;
let idp: MockIdp;
const outbox: { to: string; text: string }[] = [];

interface Res {
  statusCode: number;
  body: string;
  headers: Record<string, string | string[] | undefined>;
  cookies: { name: string; value: string; sameSite?: string; httpOnly?: boolean }[];
  json: () => any;
}
let ip = 0;
async function call(method: string, url: string, o: { staff?: string; session?: string; body?: unknown } = {}): Promise<Res> {
  const f = app.getHttpAdapter().getInstance() as unknown as { inject: (o: object) => Promise<Res> };
  const cookies = [o.staff ? `vp_staff=${o.staff}` : '', o.session ? `vp_session=${o.session}` : ''].filter(Boolean).join('; ');
  ip++;
  return f.inject({
    method,
    url,
    remoteAddress: `10.9.${Math.floor(ip / 250)}.${(ip % 250) + 1}`,
    headers: { origin: ORIGIN, ...(cookies ? { cookie: cookies } : {}), ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(o.body !== undefined ? { payload: JSON.stringify(o.body) } : {}),
  });
}

/** Full browser-less sign-in: login → IdP approve → callback. Returns the staff cookie or the error reason. */
async function signIn(sub: string): Promise<{ token?: string; error?: string }> {
  const start = await call('GET', '/v1/staff/auth/login?returnTo=/admin/rules');
  expect(start.statusCode).toBe(302);
  const back = new URL(await idp.approve(String(start.headers.location), sub));
  const cb = await call('GET', `/v1/staff/auth/callback${back.search}`);
  expect(cb.statusCode).toBe(200);
  const cookie = cb.cookies.find((c) => c.name === 'vp_staff');
  if (cookie) {
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite?.toLowerCase()).toBe('strict');
    expect(cb.body).toContain('url=/admin/rules');
    return { token: cookie.value };
  }
  return { error: /error=([a-z_]+)/.exec(cb.body)?.[1] };
}

const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};
let orgA = '';
let orgB = '';

beforeAll(async () => {
  await migrate(OWNER_URL, resolve(dirname(fileURLToPath(import.meta.url)), '../../db/migrations'), () => {});
  owner = postgres(OWNER_URL, { max: 1, onnotice: () => {} });
  await seedRuleset(owner);
  idp = await startMockIdp({
    port: IDP_PORT,
    clientId: 'visapath-test',
    clientSecret: 'test-secret',
    users: [
      { sub: `admin-${run}`, email: mail('admin'), name: 'Ada Admin', amr: ['pwd', 'mfa'] },
      { sub: `editor-${run}`, email: mail('editor'), name: 'Eve Editor', amr: ['pwd', 'otp'] },
      { sub: `approver-${run}`, email: mail('approver'), name: 'Abe Approver', amr: ['hwk'] },
      { sub: `both-${run}`, email: mail('both'), name: 'Bo Both', amr: ['mfa'] },
      { sub: `attA-${run}`, email: mail('atta'), name: 'Ann Attorney', amr: ['mfa'] },
      { sub: `attB-${run}`, email: mail('attb'), name: 'Bob Attorney', amr: ['mfa'] },
      { sub: `nomfa-${run}`, email: mail('nomfa'), name: 'No MFA', amr: ['pwd'] },
      { sub: `stranger-${run}`, email: mail('stranger'), name: 'Not Provisioned', amr: ['mfa'] },
      { sub: `unverified-${run}`, email: mail('unverified'), name: 'Unverified', amr: ['mfa'], emailVerified: false },
    ],
  });
  db = createDb(APP_URL, 4);
  RulesetService.REFRESH_MS = 0; // always read the published version in tests
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: APP_URL,
    LOCAL_MASTER_KEYS: `k1:${randomBytes(32).toString('base64')}`,
    ALLOWED_ORIGINS: ORIGIN,
    COOKIE_SECURE: 'false',
    APP_PUBLIC_URL: ORIGIN,
    OIDC_ISSUER: idp.issuer,
    OIDC_CLIENT_ID: 'visapath-test',
    OIDC_CLIENT_SECRET: 'test-secret',
    OIDC_REDIRECT_URI: `${ORIGIN}/api/v1/staff/auth/callback`,
    OIDC_ALLOW_INSECURE: 'true',
  });
  const mailer: Mailer = { send: async (m) => void outbox.push(m) };
  app = await createApp(config, { db, llm: null, mailer });
  // Bootstrap admin the way scripts/create-admin.ts does (owner connection).
  await owner`INSERT INTO staff_users (email, display_name, roles) VALUES (${mail('admin')}, 'Ada Admin', ${['admin']})`;
});

afterAll(async () => {
  await app?.close();
  await db?.close();
  await owner?.end({ timeout: 5 });
  await idp?.close();
  RulesetService.REFRESH_MS = 30_000;
});

describe('staff sign-in', () => {
  it('rejects unauthenticated staff requests', async () => {
    expect((await call('GET', '/v1/staff/auth/me')).statusCode).toBe(401);
    expect((await call('GET', '/v1/staff/admin/staff', { staff: 'x'.repeat(43) })).statusCode).toBe(401);
  });

  it('signs in a provisioned admin with MFA and links the SSO identity', async () => {
    const r = await signIn(`admin-${run}`);
    expect(r.token).toBeDefined();
    tokens.admin = r.token!;
    const me = await call('GET', '/v1/staff/auth/me', { staff: tokens.admin });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ email: mail('admin'), roles: ['admin'] });
    const [u] = await owner`SELECT oidc_subject FROM staff_users WHERE email = ${mail('admin')}`;
    expect(u!.oidc_subject).toBe(`admin-${run}`);
  });

  it('admin provisions firms and staff', async () => {
    orgA = (await call('POST', '/v1/staff/admin/orgs', { staff: tokens.admin, body: { name: `Firm A ${run}` } })).json().id;
    orgB = (await call('POST', '/v1/staff/admin/orgs', { staff: tokens.admin, body: { name: `Firm B ${run}` } })).json().id;
    const mk = async (who: string, roles: string[], orgId: string | null = null) => {
      const res = await call('POST', '/v1/staff/admin/staff', { staff: tokens.admin, body: { email: mail(who), displayName: who, roles, orgId } });
      expect(res.statusCode).toBe(201);
      ids[who] = res.json().id;
    };
    await mk('editor', ['rule_editor']);
    await mk('approver', ['rule_approver']);
    await mk('both', ['rule_editor', 'rule_approver']);
    await mk('atta', ['attorney'], orgA);
    await mk('attb', ['attorney'], orgB);
    await mk('nomfa', ['rule_editor']);
    await mk('unverified', ['rule_editor']);
    // Attorneys must belong to a firm; duplicate emails are refused.
    expect((await call('POST', '/v1/staff/admin/staff', { staff: tokens.admin, body: { email: mail('nofirm'), roles: ['attorney'] } })).statusCode).toBe(409);
    expect((await call('POST', '/v1/staff/admin/staff', { staff: tokens.admin, body: { email: mail('editor'), roles: ['rule_editor'] } })).statusCode).toBe(409);
    for (const who of ['editor', 'approver', 'both', 'atta', 'attb']) {
      const r = await signIn(`${who === 'atta' ? 'attA' : who === 'attb' ? 'attB' : who}-${run}`);
      expect(r.token, who).toBeDefined();
      tokens[who] = r.token!;
    }
  });

  it('refuses sign-in without MFA, for unprovisioned people and for unverified emails', async () => {
    expect((await signIn(`nomfa-${run}`)).error).toBe('mfa_required');
    expect((await signIn(`stranger-${run}`)).error).toBe('not_authorized');
    expect((await signIn(`unverified-${run}`)).error).toBe('not_authorized');
  });

  it('a login state works once (no replay)', async () => {
    const start = await call('GET', '/v1/staff/auth/login');
    const back = new URL(await idp.approve(String(start.headers.location), `editor-${run}`));
    expect((await call('GET', `/v1/staff/auth/callback${back.search}`)).cookies.find((c) => c.name === 'vp_staff')).toBeDefined();
    const again = await call('GET', `/v1/staff/auth/callback${back.search}`);
    expect(again.body).toContain('error=invalid_state');
  });

  it('ignores open-redirect return paths', async () => {
    const start = await call('GET', '/v1/staff/auth/login?returnTo=https://evil.example/admin');
    const back = new URL(await idp.approve(String(start.headers.location), `editor-${run}`));
    const cb = await call('GET', `/v1/staff/auth/callback${back.search}`);
    expect(cb.body).toContain('url=/admin"');
  });

  it('enforces roles', async () => {
    expect((await call('GET', '/v1/staff/admin/staff', { staff: tokens.editor })).statusCode).toBe(403);
    expect((await call('GET', '/v1/staff/handoffs', { staff: tokens.editor })).statusCode).toBe(403);
    expect((await call('GET', '/v1/staff/rulesets', { staff: tokens.atta })).statusCode).toBe(403);
    expect((await call('POST', '/v1/staff/rulesets', { staff: tokens.approver, body: {} })).statusCode).toBe(403);
  });

  it('an admin cannot remove their own admin role', async () => {
    const me = (await call('GET', '/v1/staff/auth/me', { staff: tokens.admin })).json();
    expect((await call('PATCH', `/v1/staff/admin/staff/${me.staffId}`, { staff: tokens.admin, body: { disabled: true } })).statusCode).toBe(409);
  });

  it('disabling or changing roles ends sessions at once', async () => {
    const r = await signIn(`unverified-${run}`); // still not linked; use a fresh linked account instead
    expect(r.error).toBe('not_authorized');
    const extra = await signIn(`editor-${run}`);
    expect((await call('GET', '/v1/staff/auth/me', { staff: extra.token })).statusCode).toBe(200);
    await call('PATCH', `/v1/staff/admin/staff/${ids.editor}`, { staff: tokens.admin, body: { roles: ['rule_editor'] } }); // same roles: no change
    expect((await call('GET', '/v1/staff/auth/me', { staff: extra.token })).statusCode).toBe(200);
    await call('PATCH', `/v1/staff/admin/staff/${ids.editor}`, { staff: tokens.admin, body: { disabled: true } });
    expect((await call('GET', '/v1/staff/auth/me', { staff: extra.token })).statusCode).toBe(401);
    expect((await signIn(`editor-${run}`)).error).toBe('not_authorized');
    await call('PATCH', `/v1/staff/admin/staff/${ids.editor}`, { staff: tokens.admin, body: { disabled: false } });
    tokens.editor = (await signIn(`editor-${run}`)).token!;
    expect((await call('GET', '/v1/staff/auth/me', { staff: tokens.editor })).statusCode).toBe(200);
  });

  it('logout ends the session server-side', async () => {
    const t = (await signIn(`approver-${run}`)).token!;
    expect((await call('POST', '/v1/staff/auth/logout', { staff: t })).statusCode).toBe(204);
    expect((await call('GET', '/v1/staff/auth/me', { staff: t })).statusCode).toBe(401);
  });

  it('staff sessions expire after the idle timeout', async () => {
    const t = (await signIn(`approver-${run}`)).token!;
    await owner`UPDATE staff_sessions SET last_seen_at = now() - interval '31 minutes' WHERE staff_id = ${ids.approver!}`;
    expect((await call('GET', '/v1/staff/auth/me', { staff: t })).statusCode).toBe(401);
    tokens.approver = (await signIn(`approver-${run}`)).token!;
  });
});

describe('rules studio (two-person publish)', () => {
  let draft = '';
  let baseVersion = '';

  it('lists the published baseline', async () => {
    const list = (await call('GET', '/v1/staff/rulesets', { staff: tokens.editor })).json();
    const pub = list.find((v: any) => v.status === 'published');
    expect(pub).toBeDefined();
    baseVersion = pub.version;
  });

  it('a draft with a broken threshold fails the suite and cannot be submitted', async () => {
    const created = await call('POST', '/v1/staff/rulesets', { staff: tokens.editor, body: { changeNote: 'Test change' } });
    expect(created.statusCode).toBe(201);
    draft = created.json().id;
    const v = (await call('GET', `/v1/staff/rulesets/${draft}`, { staff: tokens.editor })).json();
    expect(v.status).toBe('draft');
    expect(v.suitePassed).toBe(true);
    const content = v.content;
    const trade = content.classifications.find((c: any) => c.id === 'E1_PRINCIPAL').criteria.find((c: any) => c.id === 'E1.principal_trade');
    trade.expr = JSON.parse(JSON.stringify(trade.expr).replace('"cmp":"gt"', '"cmp":"gte"'));
    const saved = (await call('PUT', `/v1/staff/rulesets/${draft}`, { staff: tokens.editor, body: { content } })).json();
    expect(saved.saved).toBe(true);
    expect(saved.suitePassed).toBe(false);
    expect(saved.suite.failures.map((f: any) => f.id)).toContain('T03');
    const sub = await call('POST', `/v1/staff/rulesets/${draft}/submit`, { staff: tokens.editor });
    expect(sub.statusCode).toBe(400);
    expect(sub.json().error).toBe('suite_failed');
  });

  it('invalid content is reported and not saved', async () => {
    const bad = await call('PUT', `/v1/staff/rulesets/${draft}`, { staff: tokens.editor, body: { content: { version: 'x' } } });
    expect(bad.json().saved).toBe(false);
    expect(bad.json().validation.length).toBeGreaterThan(0);
  });

  it('only the author edits a draft', async () => {
    const v = (await call('GET', `/v1/staff/rulesets/${draft}`, { staff: tokens.both })).json();
    const res = await call('PUT', `/v1/staff/rulesets/${draft}`, { staff: tokens.both, body: { content: v.content } });
    expect(res.statusCode).toBe(403);
  });

  it('a passing draft goes through review by a second person and publishes', async () => {
    const v = (await call('GET', `/v1/staff/rulesets/${draft}`, { staff: tokens.editor })).json();
    const trade = v.content.classifications.find((c: any) => c.id === 'E1_PRINCIPAL').criteria.find((c: any) => c.id === 'E1.principal_trade');
    trade.expr = JSON.parse(JSON.stringify(trade.expr).replace('"cmp":"gte"', '"cmp":"gt"'));
    v.content.classifications[0].summary = `${v.content.classifications[0].summary} (Reviewed.)`;
    const saved = (await call('PUT', `/v1/staff/rulesets/${draft}`, { staff: tokens.editor, body: { content: v.content } })).json();
    expect(saved.suitePassed).toBe(true);

    const diff = (await call('GET', `/v1/staff/rulesets/${draft}/diff`, { staff: tokens.approver })).json();
    expect(diff.base.version).toBe(baseVersion);
    expect(diff.changes.some((c: any) => c.area === 'classification' && c.kind === 'changed')).toBe(true);

    expect((await call('POST', `/v1/staff/rulesets/${draft}/submit`, { staff: tokens.editor })).statusCode).toBe(201);
    // Submitted content is frozen.
    expect((await call('PUT', `/v1/staff/rulesets/${draft}`, { staff: tokens.editor, body: { content: v.content } })).statusCode).toBe(403);
    // Publishing before approval is refused.
    expect((await call('POST', `/v1/staff/rulesets/${draft}/publish`, { staff: tokens.approver })).statusCode).toBe(403);
    expect((await call('POST', `/v1/staff/rulesets/${draft}/approve`, { staff: tokens.approver, body: { note: 'Checked against KB' } })).statusCode).toBe(201);
    const pub = await call('POST', `/v1/staff/rulesets/${draft}/publish`, { staff: tokens.approver });
    expect(pub.statusCode).toBe(201);
    const live = (await call('GET', '/v1/ruleset')).json();
    expect(live.version).toBe(pub.json().version);
    const list = (await call('GET', '/v1/staff/rulesets', { staff: tokens.admin })).json();
    expect(list.filter((x: any) => x.status === 'published')).toHaveLength(1);
    expect(list.find((x: any) => x.version === baseVersion).status).toBe('superseded');
  });

  it('an author cannot approve their own version, even with the approver role', async () => {
    const id = (await call('POST', '/v1/staff/rulesets', { staff: tokens.both, body: { changeNote: 'self review' } })).json().id;
    expect((await call('POST', `/v1/staff/rulesets/${id}/submit`, { staff: tokens.both })).statusCode).toBe(201);
    const self = await call('POST', `/v1/staff/rulesets/${id}/approve`, { staff: tokens.both, body: {} });
    expect(self.statusCode).toBe(403);
    expect(self.json().message).toContain('second person');
    expect((await call('POST', `/v1/staff/rulesets/${id}/reject`, { staff: tokens.approver, body: { note: 'not needed' } })).statusCode).toBe(201);
  });

  it('the database refuses workflow shortcuts even from the app role', async () => {
    const [v] = await owner<{ id: string }[]>`SELECT id FROM ruleset_versions WHERE status = 'rejected' LIMIT 1`;
    await expect(
      db.withScope({ role: 'staff', roles: ['rule_editor', 'rule_approver', 'admin'], staffId: ids.editor }, (tx) => tx`UPDATE ruleset_versions SET status = 'published' WHERE id = ${v!.id}`),
    ).rejects.toThrow(/invalid status change/);
    // The published version was authored by this editor, so RLS lets the row through; the trigger still refuses.
    await expect(
      db.withScope({ role: 'staff', roles: ['rule_editor'], staffId: ids.editor }, (tx) => tx`DELETE FROM ruleset_versions WHERE status = 'published'`),
    ).rejects.toThrow(/only drafts can be deleted/);
    // Someone else's rows are invisible to the delete.
    await expect(
      db.withScope({ role: 'staff', roles: ['rule_editor'], staffId: ids.approver }, (tx) => tx`DELETE FROM ruleset_versions WHERE status = 'published'`),
    ).resolves.toHaveLength(0);
  });

  it('applicants evaluate against the newly published ruleset', async () => {
    const res = await call('POST', '/v1/screenings/preview', { body: { citizenships: ['EG'], goal: ['temporary_work'] } });
    const live = (await call('GET', '/v1/ruleset')).json();
    expect(res.json().rulesetVersion).toBe(live.version);
  });
});

describe('review tasks', () => {
  it('editors see and resolve open tasks raised by the monitor', async () => {
    await db.withScope({ role: 'system', roles: ['system'] }, (tx) => tx`
      INSERT INTO review_tasks (kind, subject, summary) VALUES ('source_changed', ${`https://www.uscis.gov/test-${run}`}, 'Fee table changed.')`);
    const list = (await call('GET', '/v1/staff/review-tasks', { staff: tokens.editor })).json();
    const t = list.find((x: any) => x.subject.endsWith(run));
    expect(t).toBeDefined();
    expect((await call('GET', '/v1/staff/review-tasks', { staff: tokens.atta })).statusCode).toBe(403);
    expect((await call('PUT', `/v1/staff/review-tasks/${t.id}`, { staff: tokens.editor, body: { status: 'resolved', note: 'No rule change needed.' } })).statusCode).toBe(200);
    expect((await call('PUT', `/v1/staff/review-tasks/${t.id}`, { staff: tokens.editor, body: { status: 'resolved', note: 'again' } })).statusCode).toBe(404);
  });
});

describe('attorney inbox', () => {
  let session = '';
  let handoffA = '';
  let handoffUnrouted = '';

  async function applicantWithHandoff(orgId: string | null) {
    const s = await call('POST', '/v1/sessions', { body: {} });
    const token = s.cookies.find((c) => c.name === 'vp_session')!.value;
    for (const kind of ['data_processing', 'attorney_share']) await call('POST', '/v1/consents', { session: token, body: { kind, granted: true, textVersion: 't' } });
    await call('PUT', '/v1/profile', { session: token, body: { citizenships: ['EG'], goal: ['temporary_work'], hasUSJobOffer: false } });
    await call('POST', '/v1/evaluations', { session: token });
    const h = await call('POST', '/v1/handoffs', { session: token, body: { orgId } });
    expect(h.statusCode).toBe(201);
    return { token, id: h.json().id as string };
  }

  it('a firm sees only its own handoffs, with the decrypted snapshot', async () => {
    ({ token: session, id: handoffA } = await applicantWithHandoff(orgA));
    const listA = (await call('GET', '/v1/staff/handoffs', { staff: tokens.atta })).json();
    expect(listA.map((h: any) => h.id)).toContain(handoffA);
    const listB = (await call('GET', '/v1/staff/handoffs', { staff: tokens.attb })).json();
    expect(listB.map((h: any) => h.id)).not.toContain(handoffA);
    expect((await call('GET', `/v1/staff/handoffs/${handoffA}`, { staff: tokens.attb })).statusCode).toBe(404);
    const detail = (await call('GET', `/v1/staff/handoffs/${handoffA}`, { staff: tokens.atta })).json();
    expect(detail.snapshot.profile.citizenships).toEqual(['EG']);
    expect(detail.snapshot.evaluation.results.length).toBeGreaterThan(0);
    expect(detail.snapshot.aiConsent).toBe(false);
  });

  it('notes are encrypted at rest and visible to the firm only', async () => {
    expect((await call('POST', `/v1/staff/handoffs/${handoffA}/notes`, { staff: tokens.atta, body: { body: 'Call client about degree date' } })).statusCode).toBe(201);
    expect((await call('POST', `/v1/staff/handoffs/${handoffA}/notes`, { staff: tokens.attb, body: { body: 'sneaky' } })).statusCode).toBe(404);
    const [raw] = await owner`SELECT body_enc FROM handoff_notes WHERE handoff_id = ${handoffA}`;
    expect(Buffer.from(raw!.body_enc).toString('utf8')).not.toContain('degree date');
    const detail = (await call('GET', `/v1/staff/handoffs/${handoffA}`, { staff: tokens.atta })).json();
    expect(detail.notes.map((n: any) => n.body)).toEqual(['Call client about degree date']);
  });

  it('builds a template brief when the applicant did not allow AI', async () => {
    const res = await call('POST', `/v1/staff/handoffs/${handoffA}/brief`, { staff: tokens.atta });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ source: 'template', aiAllowed: false });
    const detail = (await call('GET', `/v1/staff/handoffs/${handoffA}`, { staff: tokens.atta })).json();
    expect(detail.brief.source).toBe('template');
  });

  it('status moves forward only', async () => {
    expect((await call('PUT', `/v1/staff/handoffs/${handoffA}/status`, { staff: tokens.atta, body: { status: 'accepted' } })).statusCode).toBe(200);
    expect((await call('PUT', `/v1/staff/handoffs/${handoffA}/status`, { staff: tokens.atta, body: { status: 'closed' } })).statusCode).toBe(200);
    expect((await call('PUT', `/v1/staff/handoffs/${handoffA}/status`, { staff: tokens.atta, body: { status: 'accepted' } })).statusCode).toBe(403);
  });

  it('admins route unassigned handoffs but never read them', async () => {
    ({ id: handoffUnrouted } = await applicantWithHandoff(null));
    const routing = (await call('GET', '/v1/staff/handoffs/routing', { staff: tokens.admin })).json();
    expect(routing.find((h: any) => h.id === handoffUnrouted)?.orgId).toBeNull();
    expect((await call('GET', `/v1/staff/handoffs/${handoffUnrouted}`, { staff: tokens.admin })).statusCode).toBe(403);
    expect((await call('PUT', `/v1/staff/handoffs/${handoffUnrouted}/org`, { staff: tokens.atta, body: { orgId: orgA } })).statusCode).toBe(403);
    expect((await call('PUT', `/v1/staff/handoffs/${handoffUnrouted}/org`, { staff: tokens.admin, body: { orgId: orgB } })).statusCode).toBe(200);
    expect((await call('GET', `/v1/staff/handoffs/${handoffUnrouted}`, { staff: tokens.attb })).statusCode).toBe(200);
  });

  it('attorneys cannot move a handoff to another firm (database rule)', async () => {
    await expect(
      db.withScope({ role: 'staff', roles: ['attorney'], staffId: ids.atta, orgId: orgA }, (tx) => tx`UPDATE attorney_handoffs SET org_id = ${orgB} WHERE id = ${handoffA}`),
    ).rejects.toThrow();
  });

  it('deleting the applicant data removes the handoff from the inbox', async () => {
    expect((await call('DELETE', '/v1/sessions/current', { session })).statusCode).toBe(204);
    expect((await call('GET', `/v1/staff/handoffs/${handoffA}`, { staff: tokens.atta })).statusCode).toBe(404);
  });
});

describe('analytics and audit', () => {
  it('returns aggregates with small counts suppressed', async () => {
    const res = await call('GET', '/v1/staff/admin/analytics?from=2000-01-01&to=2100-01-01', { staff: tokens.admin });
    expect(res.statusCode).toBe(200);
    const a = res.json();
    expect(a.minimumCount).toBe(5);
    for (const s of a.statuses) expect(s.count === null || s.count >= 5).toBe(true);
    expect(JSON.stringify(a)).not.toMatch(/session_id|token|email/);
    expect((await call('GET', '/v1/staff/admin/analytics', { staff: tokens.editor })).statusCode).toBe(403);
  });

  it('the analytics function refuses non-admins at the database too', async () => {
    await expect(db.withScope({ role: 'staff', roles: ['attorney'], orgId: orgA }, (tx) => tx`SELECT analytics_summary('2000-01-01', '2100-01-01')`)).rejects.toThrow(/admin role required/);
  });

  it('admins page through the audit trail', async () => {
    const page = (await call('GET', '/v1/staff/admin/audit?limit=5', { staff: tokens.admin })).json();
    expect(page).toHaveLength(5);
    const next = (await call('GET', `/v1/staff/admin/audit?limit=5&before=${page[4].id}`, { staff: tokens.admin })).json();
    expect(Number(next[0].id)).toBeLessThan(Number(page[4].id));
    const actions = (await call('GET', '/v1/staff/admin/audit?limit=200', { staff: tokens.admin })).json().map((e: any) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['ruleset.published', 'staff.login', 'handoff.view']));
  });
});

describe('save and resume by email', () => {
  it('moves the session to a new browser with a single-use link', async () => {
    const s = await call('POST', '/v1/sessions', { body: {} });
    const old = s.cookies.find((c) => c.name === 'vp_session')!.value;
    const sent = await call('POST', '/v1/sessions/current/resume-link', { session: old, body: { email: 'me@example.test', locale: 'en' } });
    expect(sent.statusCode).toBe(202);
    const msg = outbox.at(-1)!;
    expect(msg.to).toBe('me@example.test');
    const link = /(http\S+)/.exec(msg.text)![1]!;
    expect(link.startsWith(`${ORIGIN}/en/resume#`)).toBe(true);
    const token = link.split('#')[1]!;
    // The address is not stored anywhere.
    const [hit] = await owner`SELECT count(*)::int AS n FROM audit_log WHERE metadata::text LIKE '%me@example.test%'`;
    expect(hit!.n).toBe(0);

    const resumed = await call('POST', '/v1/sessions/resume', { body: { token } });
    expect(resumed.statusCode).toBe(201);
    const fresh = resumed.cookies.find((c) => c.name === 'vp_session')!.value;
    expect((await call('GET', '/v1/sessions/current', { session: fresh })).statusCode).toBe(200);
    expect((await call('GET', '/v1/sessions/current', { session: old })).statusCode).toBe(401);
    expect((await call('POST', '/v1/sessions/resume', { body: { token } })).statusCode).toBe(404);
  });

  it('rejects malformed and unknown links', async () => {
    expect((await call('POST', '/v1/sessions/resume', { body: { token: 'short' } })).statusCode).toBe(400);
    expect((await call('POST', '/v1/sessions/resume', { body: { token: randomBytes(32).toString('base64url') } })).statusCode).toBe(404);
  });
});

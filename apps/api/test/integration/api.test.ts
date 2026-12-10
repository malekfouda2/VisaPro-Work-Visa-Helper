/**
 * Integration tests against a real Postgres (infra/docker-compose.test.yml).
 *   pnpm --filter @visapath/api test:integration:db
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadConfig } from '../../src/config';
import { createDb, type Db } from '../../src/db/db';
import { migrate } from '../../src/db/migrator';

const OWNER_URL = process.env.TEST_DATABASE_URL_MIGRATOR ?? 'postgres://visapath_owner:test_owner_pw@127.0.0.1:55432/visapath_test';
const APP_URL = process.env.TEST_DATABASE_URL ?? 'postgres://visapath_app:test_app_pw@127.0.0.1:55432/visapath_test';
const ORIGIN = 'http://localhost:3000';

let app: NestFastifyApplication;
let db: Db;
let owner: postgres.Sql;

const http = () => {
  const f = app.getHttpAdapter().getInstance() as unknown as { inject: (o: object) => Promise<Res> };
  return f.inject.bind(f);
};
let ipCounter = 0;
/** Each simulated client gets its own IP so per-IP rate limits behave as in production. */
const nextIp = () => {
  ipCounter++;
  return `10.0.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`;
};
interface Res {
  statusCode: number;
  body: string;
  headers: Record<string, string | string[] | undefined>;
  cookies: { name: string; value: string; httpOnly?: boolean; sameSite?: string; path?: string }[];
  json: () => any;
}

async function call(method: string, url: string, opts: { cookie?: string; body?: unknown; origin?: string; ip?: string } = {}): Promise<Res> {
  return http()({
    method,
    url,
    remoteAddress: opts.ip ?? nextIp(),
    headers: {
      ...(opts.cookie ? { cookie: `vp_session=${opts.cookie}` } : {}),
      ...(opts.origin ? { origin: opts.origin } : {}),
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(opts.body !== undefined ? { payload: JSON.stringify(opts.body) } : {}),
  });
}

async function newSession(): Promise<{ token: string; sessionId: string }> {
  const res = await call('POST', '/v1/sessions', { body: {} });
  expect(res.statusCode).toBe(201);
  const cookie = res.cookies.find((c) => c.name === 'vp_session')!;
  return { token: cookie.value, sessionId: res.json().sessionId };
}

async function grant(token: string, kind: string, granted = true) {
  const res = await call('POST', '/v1/consents', { cookie: token, body: { kind, granted, textVersion: '2026-12' } });
  expect(res.statusCode).toBe(201);
}

const PROFILE = {
  citizenships: ['EG'],
  goal: ['temporary_work'],
  education: [{ level: 'bachelor', field: 'Computer Science', country: 'EG', awardedOn: '2020-06-01' }],
  hasUSJobOffer: false,
};

beforeAll(async () => {
  await migrate(OWNER_URL, resolve(dirname(fileURLToPath(import.meta.url)), '../../db/migrations'), () => {});
  owner = postgres(OWNER_URL, { max: 1, onnotice: () => {} });
  db = createDb(APP_URL, 4);
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: APP_URL,
    LOCAL_MASTER_KEYS: `k1:${randomBytes(32).toString('base64')}`,
    ALLOWED_ORIGINS: ORIGIN,
    COOKIE_SECURE: 'false',
  });
  app = await createApp(config, { db });
});

afterAll(async () => {
  await app?.close();
  await owner?.end();
});

describe('health and metadata', () => {
  it('liveness and readiness', async () => {
    expect((await call('GET', '/healthz')).statusCode).toBe(200);
    expect((await call('GET', '/readyz')).json().status).toBe('ready');
  });

  it('serves the ruleset and question catalog without a session', async () => {
    const r = (await call('GET', '/v1/ruleset')).json();
    expect(r.hash).toMatch(/^sha256:/);
    expect(r.classifications.length).toBeGreaterThan(20);
    expect((await call('GET', '/v1/questions')).json().questions.length).toBeGreaterThan(30);
  });

  it('sets security headers', async () => {
    const res = await call('GET', '/healthz');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
  });

  it('stateless preview screens without storing anything', async () => {
    const before = await owner`SELECT count(*)::int AS n FROM evaluations`;
    const res = await call('POST', '/v1/screenings/preview', { body: PROFILE });
    expect(res.statusCode).toBe(200);
    expect(res.json().results.find((r: any) => r.classificationId === 'H1B').status).toBe('conditional_match');
    const after = await owner`SELECT count(*)::int AS n FROM evaluations`;
    expect(after[0]!.n).toBe(before[0]!.n);
  });
});

describe('sessions', () => {
  it('issues an HttpOnly SameSite=Strict cookie and never returns the token in the body', async () => {
    const res = await call('POST', '/v1/sessions', { body: { locale: 'ar' } });
    const cookie = res.cookies.find((c) => c.name === 'vp_session')!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe('Strict');
    expect(cookie.path).toBe('/');
    expect(res.body).not.toContain(cookie.value);
    const [row] = await owner`SELECT token_hash FROM anonymous_sessions WHERE id = ${res.json().sessionId}`;
    expect(Buffer.from(row!.token_hash).toString('latin1')).not.toContain(cookie.value);
  });

  it('rejects missing, malformed and unknown session cookies', async () => {
    expect((await call('GET', '/v1/profile')).statusCode).toBe(401);
    expect((await call('GET', '/v1/profile', { cookie: 'not-a-token' })).statusCode).toBe(401);
    expect((await call('GET', '/v1/profile', { cookie: randomBytes(32).toString('base64url') })).statusCode).toBe(401);
  });

  it('rate-limits session creation per client IP', async () => {
    const ip = '203.0.113.7';
    const codes: number[] = [];
    for (let i = 0; i < 10; i++) codes.push((await call('POST', '/v1/sessions', { body: {}, ip })).statusCode);
    expect(codes.every((c) => c === 201)).toBe(true);
    const limited = await call('POST', '/v1/sessions', { body: {}, ip });
    expect(limited.statusCode).toBe(429);
    expect(limited.body).not.toMatch(/stack|node_modules/);
  });

  it('blocks state-changing requests from disallowed origins', async () => {
    expect((await call('POST', '/v1/sessions', { body: {}, origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await call('POST', '/v1/sessions', { body: {}, origin: ORIGIN })).statusCode).toBe(201);
  });
});

describe('profile, consent and evaluation', () => {
  it('requires data-processing consent before storing a profile', async () => {
    const { token } = await newSession();
    const res = await call('PUT', '/v1/profile', { cookie: token, body: PROFILE });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'consent_required', consent: 'data_processing' });
  });

  it('withdrawing consent blocks further processing', async () => {
    const { token } = await newSession();
    await grant(token, 'data_processing');
    await grant(token, 'data_processing', false);
    expect((await call('PUT', '/v1/profile', { cookie: token, body: PROFILE })).statusCode).toBe(403);
  });

  it('rejects invalid profiles without echoing submitted values', async () => {
    const { token } = await newSession();
    await grant(token, 'data_processing');
    const res = await call('PUT', '/v1/profile', { cookie: token, body: { ...PROFILE, citizenships: ['egypt-secret'], passportNumber: 'X123' } });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('egypt-secret');
    expect(res.body).not.toContain('X123');
    expect(res.json().issues.length).toBeGreaterThan(0);
  });

  it('stores profiles encrypted, versions them, and evaluates deterministically', async () => {
    const { token, sessionId } = await newSession();
    await grant(token, 'data_processing');
    expect((await call('PUT', '/v1/profile', { cookie: token, body: PROFILE })).json()).toEqual({ version: 1 });
    expect((await call('PUT', '/v1/profile', { cookie: token, body: PROFILE })).json()).toEqual({ version: 2 });
    expect((await call('GET', '/v1/profile', { cookie: token })).json().profile.education[0].field).toBe('Computer Science');

    const rows = await owner`SELECT payload_enc FROM applicant_profiles WHERE session_id = ${sessionId}`;
    for (const r of rows) expect(Buffer.from(r.payload_enc).toString('latin1')).not.toContain('Computer Science');

    const ev = await call('POST', '/v1/evaluations', { cookie: token });
    expect(ev.statusCode).toBe(201);
    const { id, report } = ev.json();
    expect(report.results.find((r: any) => r.classificationId === 'H1B').status).toBe('conditional_match');
    expect(report.rulesetHash).toMatch(/^sha256:/);
    expect((await call('GET', `/v1/evaluations/${id}`, { cookie: token })).json().report).toEqual(report);

    const [stored] = await owner`SELECT status_summary, report_enc FROM evaluations WHERE id = ${id}`;
    expect(stored!.status_summary.H1B).toBe('conditional_match');
    expect(Buffer.from(stored!.report_enc).toString('latin1')).not.toContain('Computer Science');
  });

  it('rejects invalid ids', async () => {
    const { token } = await newSession();
    expect((await call('GET', '/v1/evaluations/not-a-uuid', { cookie: token })).statusCode).toBe(400);
  });
});

describe('row-level security and isolation', () => {
  it('one session cannot read another session\'s data through the API', async () => {
    const a = await newSession();
    const b = await newSession();
    await grant(a.token, 'data_processing');
    await call('PUT', '/v1/profile', { cookie: a.token, body: PROFILE });
    const { id } = (await call('POST', '/v1/evaluations', { cookie: a.token })).json();
    expect((await call('GET', `/v1/evaluations/${id}`, { cookie: b.token })).statusCode).toBe(404);
    expect((await call('GET', '/v1/profile', { cookie: b.token })).statusCode).toBe(404);
  });

  it('the runtime DB role sees nothing outside its scope, even with raw SQL', async () => {
    const a = await newSession();
    await grant(a.token, 'data_processing');
    await call('PUT', '/v1/profile', { cookie: a.token, body: PROFILE });

    const unscoped = await db.sql`SELECT count(*)::int AS n FROM applicant_profiles`;
    expect(unscoped[0]!.n).toBe(0);
    const other = await db.withScope({ sessionId: randomUUID(), role: 'applicant' }, (tx) => tx`SELECT count(*)::int AS n FROM applicant_profiles`);
    expect(other[0]!.n).toBe(0);
    const own = await db.withScope({ sessionId: a.sessionId, role: 'applicant' }, (tx) => tx`SELECT count(*)::int AS n FROM applicant_profiles`);
    expect(own[0]!.n).toBe(1);

    // Cannot write rows for another session.
    await expect(
      db.withScope({ sessionId: randomUUID(), role: 'applicant' }, (tx) =>
        tx`INSERT INTO consents (session_id, kind, granted, text_version) VALUES (${a.sessionId}, 'data_processing', true, 'x')`),
    ).rejects.toThrow(/row-level security/);
  });

  it('the runtime role cannot read the audit log or bypass RLS', async () => {
    await expect(db.sql`SELECT * FROM audit_log LIMIT 1`).rejects.toThrow(/permission denied/);
    const [role] = await db.sql`SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user`;
    expect(role).toEqual({ rolbypassrls: false, rolsuper: false });
  });
});

describe('attorney handoff', () => {
  it('requires attorney-share consent, and attorneys only see their own firm\'s handoffs', async () => {
    const [firmA] = await owner`INSERT INTO orgs (name) VALUES ('Firm A') RETURNING id`;
    const [firmB] = await owner`INSERT INTO orgs (name) VALUES ('Firm B') RETURNING id`;
    const s = await newSession();
    await grant(s.token, 'data_processing');
    await call('PUT', '/v1/profile', { cookie: s.token, body: PROFILE });
    await call('POST', '/v1/evaluations', { cookie: s.token });

    expect((await call('POST', '/v1/handoffs', { cookie: s.token, body: { orgId: firmA!.id } })).statusCode).toBe(403);
    await grant(s.token, 'attorney_share');
    const created = await call('POST', '/v1/handoffs', { cookie: s.token, body: { orgId: firmA!.id } });
    expect(created.statusCode).toBe(201);
    const handoffId = created.json().id;

    const seen = (orgId: string) =>
      db.withScope({ role: 'attorney', orgId }, (tx) => tx`SELECT id FROM attorney_handoffs WHERE id = ${handoffId}`);
    expect(await seen(firmA!.id)).toHaveLength(1);
    expect(await seen(firmB!.id)).toHaveLength(0);
    // Attorneys cannot read applicant tables directly.
    const profiles = await db.withScope({ role: 'attorney', orgId: firmA!.id }, (tx) => tx`SELECT count(*)::int AS n FROM applicant_profiles`);
    expect(profiles[0]!.n).toBe(0);

    expect((await call('POST', '/v1/handoffs', { cookie: s.token, body: { orgId: randomUUID() } })).statusCode).toBe(404);
  });
});

describe('data rights, retention and audit', () => {
  it('exports all applicant data in readable form', async () => {
    const s = await newSession();
    await grant(s.token, 'data_processing');
    await call('PUT', '/v1/profile', { cookie: s.token, body: PROFILE });
    await call('POST', '/v1/evaluations', { cookie: s.token });
    const exp = (await call('GET', '/v1/sessions/current/export', { cookie: s.token })).json();
    expect(exp.profiles[0].profile.citizenships).toEqual(['EG']);
    expect(exp.evaluations).toHaveLength(1);
    expect(exp.consents.length).toBeGreaterThan(0);
  });

  it('deletes everything on request and the old cookie stops working', async () => {
    const s = await newSession();
    await grant(s.token, 'data_processing');
    await call('PUT', '/v1/profile', { cookie: s.token, body: PROFILE });
    const del = await call('DELETE', '/v1/sessions/current', { cookie: s.token });
    expect(del.statusCode).toBe(204);
    expect((await call('GET', '/v1/sessions/current', { cookie: s.token })).statusCode).toBe(401);
    for (const table of ['anonymous_sessions', 'applicant_profiles', 'consents']) {
      const col = table === 'anonymous_sessions' ? 'id' : 'session_id';
      const [r] = await owner`SELECT count(*)::int AS n FROM ${owner(table)} WHERE ${owner(col)} = ${s.sessionId}`;
      expect(r!.n).toBe(0);
    }
    const audit = await owner`SELECT action FROM audit_log WHERE actor_id = ${s.sessionId} ORDER BY id`;
    expect(audit.map((r) => r.action)).toEqual(['session.create', 'consent.grant', 'profile.save', 'session.delete']);
  });

  it('audit log entries contain no personal data and are append-only, even for the owner', async () => {
    const rows = await owner`SELECT metadata::text AS m FROM audit_log`;
    for (const r of rows) expect(r.m).not.toContain('Computer Science');
    await expect(owner`UPDATE audit_log SET action = 'x' WHERE id = (SELECT min(id) FROM audit_log)`).rejects.toThrow(/append-only/);
    await expect(owner`DELETE FROM audit_log`).rejects.toThrow(/append-only/);
  });

  it('retention purge removes expired sessions with all their data', async () => {
    const s = await newSession();
    await grant(s.token, 'data_processing');
    await call('PUT', '/v1/profile', { cookie: s.token, body: PROFILE });
    await owner`UPDATE anonymous_sessions SET expires_at = now() - interval '1 minute' WHERE id = ${s.sessionId}`;
    expect((await call('GET', '/v1/profile', { cookie: s.token })).statusCode).toBe(401);
    const [purged] = await db.sql`SELECT purge_expired_sessions() AS n`;
    expect(purged!.n).toBeGreaterThanOrEqual(1);
    const [left] = await owner`SELECT count(*)::int AS n FROM applicant_profiles WHERE session_id = ${s.sessionId}`;
    expect(left!.n).toBe(0);
  });
});

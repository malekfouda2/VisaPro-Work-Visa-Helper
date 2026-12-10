/**
 * AI endpoints against a real Postgres, with a scripted (fake) model and scanner.
 *   pnpm --filter @visapath/api test:integration:db
 */
import { randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { AiError, FakeLlmClient, selectPathways, type Explanation } from '@visapath/ai';
import type { ScreeningReport } from '@visapath/schema';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadConfig } from '../../src/config';
import { createDb, type Db } from '../../src/db/db';
import { migrate } from '../../src/db/migrator';
import type { MalwareScanner } from '../../src/documents/scanner';

const OWNER_URL = process.env.TEST_DATABASE_URL_MIGRATOR ?? 'postgres://visapath_owner:test_owner_pw@127.0.0.1:55432/visapath_test';
const APP_URL = process.env.TEST_DATABASE_URL ?? 'postgres://visapath_app:test_app_pw@127.0.0.1:55432/visapath_test';
const MIGRATIONS = resolve(dirname(fileURLToPath(import.meta.url)), '../../db/migrations');

interface Res {
  statusCode: number;
  body: string;
  json: () => any;
  cookies: { name: string; value: string }[];
}

const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(64)]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const EICAR_MARK = Buffer.from('EICAR-TEST');

/** Scripted model: behaviour per task can be swapped per test. */
const behaviour: Record<string, (req: any) => unknown> = {};
const llm = new FakeLlmClient({
  intake_extraction: (r) => behaviour.intake_extraction!(r),
  document_extraction: (r) => behaviour.document_extraction!(r),
  result_explanation: (r) => behaviour.result_explanation!(r),
  question_phrasing: (r) => behaviour.question_phrasing!(r),
  evidence_mapping: (r) => behaviour.evidence_mapping!(r),
});
const scanner: MalwareScanner & { down: boolean } = {
  down: false,
  async scan(data) {
    if (this.down) throw new Error('clamd unreachable');
    return data.includes(EICAR_MARK) ? 'infected' : 'clean';
  },
};

function makeConfig() {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: APP_URL,
    LOCAL_MASTER_KEYS: `k1:${randomBytes(32).toString('base64')}`,
    ALLOWED_ORIGINS: 'http://localhost:3000',
    COOKIE_SECURE: 'false',
    DOCUMENT_MAX_BYTES: '4096',
  });
}

let app: NestFastifyApplication;
let noAiApp: NestFastifyApplication;
let db: Db;
let owner: postgres.Sql;
let ip = 0;

function inject(target: NestFastifyApplication, opts: object): Promise<Res> {
  const f = target.getHttpAdapter().getInstance() as unknown as { inject: (o: object) => Promise<Res> };
  ip++;
  return f.inject({ remoteAddress: `10.9.${Math.floor(ip / 250)}.${(ip % 250) + 1}`, ...opts });
}

function call(method: string, url: string, o: { cookie?: string; body?: unknown; target?: NestFastifyApplication } = {}) {
  return inject(o.target ?? app, {
    method,
    url,
    headers: {
      ...(o.cookie ? { cookie: `vp_session=${o.cookie}` } : {}),
      ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(o.body !== undefined ? { payload: JSON.stringify(o.body) } : {}),
  });
}

function upload(cookie: string, data: Buffer, contentType: string, kind = 'cv') {
  return inject(app, { method: 'POST', url: `/v1/documents?kind=${kind}`, headers: { cookie: `vp_session=${cookie}`, 'content-type': contentType }, payload: data });
}

async function session(target = app, consents: string[] = ['data_processing', 'ai_processing']): Promise<string> {
  const res = await call('POST', '/v1/sessions', { body: {}, target });
  expect(res.statusCode).toBe(201);
  const token = res.cookies.find((c) => c.name === 'vp_session')!.value;
  for (const kind of consents) {
    const c = await call('POST', '/v1/consents', { cookie: token, body: { kind, granted: true, textVersion: '2026-12' }, target });
    expect(c.statusCode).toBe(201);
  }
  return token;
}

const PROFILE = {
  citizenships: ['EG'],
  goal: ['temporary_work'],
  education: [{ level: 'bachelor', field: 'Computer Science', country: 'EG', awardedOn: '2020-06-01' }],
  hasUSJobOffer: false,
  achievements: [{ type: 'judging', description: 'Reviewer for an IEEE conference' }],
};

async function evaluated(token: string, target = app): Promise<{ id: string; report: ScreeningReport }> {
  expect((await call('PUT', '/v1/profile', { cookie: token, body: PROFILE, target })).statusCode).toBe(200);
  const ev = await call('POST', '/v1/evaluations', { cookie: token, target });
  expect(ev.statusCode).toBe(201);
  return ev.json();
}

function faithful(report: ScreeningReport): Explanation {
  return {
    overview: 'A preliminary look at your options. Not legal advice.',
    pathways: selectPathways(report).map((id) => ({
      classificationId: id,
      headline: id,
      explanation: 'Plain-language explanation.',
      whatYouNeed: [],
      citedSources: [],
    })),
  };
}

beforeAll(async () => {
  await migrate(OWNER_URL, MIGRATIONS, () => {});
  owner = postgres(OWNER_URL, { max: 1, onnotice: () => {} });
  db = createDb(APP_URL, 4);
  app = await createApp(makeConfig(), { db, llm, scanner });
  noAiApp = await createApp(makeConfig(), { db: createDb(APP_URL, 2), llm: null, scanner });
});

afterAll(async () => {
  await app?.close();
  await noAiApp?.close();
  await owner?.end();
});

beforeEach(() => {
  scanner.down = false;
  llm.calls.length = 0;
  behaviour.intake_extraction = () => ({
    facts: [
      { path: 'citizenships', valueJson: '["EG"]', quote: 'Egyptian' },
      { path: 'hasUSJobOffer', valueJson: 'true', quote: 'offer from a U.S. company' },
    ],
    clarifyingQuestion: null,
  });
  behaviour.document_extraction = () => ({
    facts: [{ path: 'education', valueJson: JSON.stringify([{ level: 'master', field: 'CS', country: 'EG', awardedOn: '2019-06-01', stem: true }]), quote: 'MSc Computer Science, 2019' }],
    clarifyingQuestion: null,
  });
});

describe('conversational intake', () => {
  it('returns proposals for confirmation without saving anything, and logs metrics only', async () => {
    const token = await session();
    const res = await call('POST', '/v1/intake/messages', {
      cookie: token,
      body: { message: "I'm Egyptian, email me at me@x.io, and I have an offer from a U.S. company.", locale: 'en' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.proposals.map((p: { path: string }) => p.path)).toEqual(['citizenships', 'hasUSJobOffer']);
    expect(body.proposals[0].provenance).toBe('self_reported');
    expect(JSON.stringify(llm.calls[0]!.content)).not.toContain('me@x.io');

    // Nothing persisted: the applicant must confirm via PUT /v1/profile.
    expect((await call('GET', '/v1/profile', { cookie: token })).statusCode).toBe(404);

    const calls = await owner`SELECT task, outcome, prompt_version FROM ai_calls ORDER BY created_at DESC LIMIT 1`;
    expect(calls[0]).toMatchObject({ task: 'intake_extraction', outcome: 'ok' });
    const cols = await owner`SELECT column_name FROM information_schema.columns WHERE table_name = 'ai_calls'`;
    expect(cols.map((c) => c.column_name)).not.toEqual(expect.arrayContaining(['prompt', 'response', 'content']));
  });

  it('requires AI consent', async () => {
    const token = await session(app, ['data_processing']);
    const res = await call('POST', '/v1/intake/messages', { cookie: token, body: { message: 'hello' } });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: 'consent_required', consent: 'ai_processing' });
    expect(llm.calls).toHaveLength(0);
  });

  it('degrades to the form when AI is disabled or failing', async () => {
    const off = await session(noAiApp);
    const r1 = await call('POST', '/v1/intake/messages', { cookie: off, body: { message: 'hello' }, target: noAiApp });
    expect(r1.statusCode).toBe(503);
    expect(r1.json()).toMatchObject({ error: 'ai_unavailable', fallback: 'form' });

    behaviour.intake_extraction = () => new AiError('refused', 'declined');
    const token = await session();
    const r2 = await call('POST', '/v1/intake/messages', { cookie: token, body: { message: 'hello' } });
    expect(r2.statusCode).toBe(503);
    const [row] = await owner`SELECT outcome FROM ai_calls ORDER BY created_at DESC LIMIT 1`;
    expect(row!.outcome).toBe('refused');
  });

  it('rejects unsupported locales and oversized messages', async () => {
    const token = await session();
    expect((await call('POST', '/v1/intake/messages', { cookie: token, body: { message: 'hi', locale: 'xx' } })).statusCode).toBe(400);
    expect((await call('POST', '/v1/intake/messages', { cookie: token, body: { message: 'a'.repeat(4001) } })).statusCode).toBe(400);
  });
});

describe('document intake', () => {
  it('scans, extracts with document provenance, and never stores the file', async () => {
    const token = await session(app, ['data_processing', 'ai_processing', 'document_processing']);
    const res = await upload(token, PDF, 'application/pdf');
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.proposals[0]).toMatchObject({ path: 'education', provenance: 'document_provided' });

    const [doc] = await owner`SELECT status, storage_key, facts_proposed FROM documents WHERE id = ${body.documentId}`;
    expect(doc).toMatchObject({ status: 'purged', storage_key: null, facts_proposed: 1 });
    // The document went to the model as a document block, not as text in the prompt.
    expect(llm.calls[0]!.content[0]!.type).toBe('document');
  });

  it('requires document consent', async () => {
    const token = await session();
    const res = await upload(token, PDF, 'application/pdf');
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ consent: 'document_processing' });
  });

  it('decides file type by content and rejects mismatches', async () => {
    const token = await session(app, ['data_processing', 'ai_processing', 'document_processing']);
    expect((await upload(token, PNG, 'application/pdf')).statusCode).toBe(415);
    expect((await upload(token, Buffer.from('MZ fake exe'), 'image/png')).statusCode).toBe(415);
    expect((await upload(token, PDF, 'text/plain')).statusCode).toBe(415);
    expect(llm.calls).toHaveLength(0);
  });

  it('rejects malware and fails closed when the scanner is down', async () => {
    const token = await session(app, ['data_processing', 'ai_processing', 'document_processing']);
    const infected = await upload(token, Buffer.concat([PDF, EICAR_MARK]), 'application/pdf');
    expect(infected.statusCode).toBe(422);
    scanner.down = true;
    const down = await upload(token, PDF, 'application/pdf');
    expect(down.statusCode).toBe(503);
    expect(llm.calls).toHaveLength(0);
    const docs = (await call('GET', '/v1/documents', { cookie: token })).json();
    expect(docs.map((d: { rejectReason: string }) => d.rejectReason).sort()).toEqual(['malware', 'scan_failed']);
  });

  it('enforces the upload size limit', async () => {
    const token = await session(app, ['data_processing', 'ai_processing', 'document_processing']);
    const big = Buffer.concat([PDF, Buffer.alloc(5000)]);
    expect((await upload(token, big, 'application/pdf')).statusCode).toBe(413);
  });
});

describe('result explanation', () => {
  it('returns a checked AI explanation built only from engine output', async () => {
    const token = await session();
    const { id, report } = await evaluated(token);
    behaviour.result_explanation = () => faithful(report);
    const res = await call('POST', `/v1/evaluations/${id}/explanation`, { cookie: token, body: { locale: 'es' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ source: 'ai', locale: 'es' });
    expect(JSON.stringify(llm.calls[0]!.content)).not.toContain('Computer Science');
  });

  it('falls back to the template when the model output breaks the rules', async () => {
    const token = await session();
    const { id, report } = await evaluated(token);
    behaviour.result_explanation = () => ({ ...faithful(report), overview: 'You qualify — guaranteed!' });
    const res = await call('POST', `/v1/evaluations/${id}/explanation`, { cookie: token, body: { locale: 'en' } });
    expect(res.json()).toMatchObject({ source: 'template', locale: 'en' });
  });

  it('gives the deterministic explanation without AI consent, and never calls the model', async () => {
    const token = await session(app, ['data_processing']);
    const { id } = await evaluated(token);
    const res = await call('POST', `/v1/evaluations/${id}/explanation`, { cookie: token, body: { locale: 'ar' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().source).toBe('template');
    expect(llm.calls).toHaveLength(0);
  });

  it("cannot explain another session's evaluation", async () => {
    const a = await session();
    const { id } = await evaluated(a);
    const b = await session();
    expect((await call('POST', `/v1/evaluations/${id}/explanation`, { cookie: b, body: {} })).statusCode).toBe(404);
  });
});

describe('question phrasing', () => {
  it('serves catalog English without a model call and caches translations', async () => {
    const en = await call('GET', '/v1/questions/hasUSJobOffer?locale=en');
    expect(en.statusCode).toBe(200);
    expect(en.json().phrasedBy).toBe('catalog');
    behaviour.question_phrasing = (r) => {
      const q = JSON.parse(String(r.content[0].text).split('Question JSON:\n')[1] ?? '{}');
      return { prompt: `[fr] ${q.prompt}`, help: null, options: q.options };
    };
    const fr1 = await call('GET', '/v1/questions/hasUSJobOffer?locale=fr');
    const fr2 = await call('GET', '/v1/questions/hasUSJobOffer?locale=fr');
    expect(fr1.json().phrasedBy).toBe('ai');
    expect(fr2.json()).toEqual(fr1.json());
    expect(llm.calls).toHaveLength(1);
    expect((await call('GET', '/v1/questions/notAFact')).statusCode).toBe(404);
  });
});

describe('evidence mapping', () => {
  it('maps achievements for attorney review', async () => {
    const token = await session();
    await evaluated(token);
    behaviour.evidence_mapping = () => ({
      items: [{ index: 0, suggestedCategory: 'judging', strength: 'moderate', gaps: ['no invitation letter'], evidenceToCollect: [] }],
      overallNotes: [],
    });
    const res = await call('POST', '/v1/evidence-map', { cookie: token, body: { target: 'O1A' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ target: 'O1A', distinctCategories: 1, requiresAttorneyReview: true });
  });
});

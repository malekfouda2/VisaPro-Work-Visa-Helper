import { describe, expect, it } from 'vitest';
import { collectFacts, evaluateAll, profileInputsOf } from '@visapath/rules-engine';
import type { ApplicantProfileInput, Dataset } from '@visapath/schema';
import {
  BOUNDARY_CASES, contentHash, diffEntries, runCase, parseCsv, parseTreatyCsv, questions, questionsByFact, registry, treatyRowsToDataset,
} from '../src';

const TODAY = '2026-12-10';
const screen = (p: ApplicantProfileInput, at = TODAY) => evaluateAll(p, registry, { evaluatedAt: at });
const res = (r: ReturnType<typeof screen>, id: string) => {
  const x = r.results.find((y) => y.classificationId === id);
  if (!x) throw new Error(id);
  return x;
};
const crit = (r: ReturnType<typeof screen>, cls: string, id: string) => {
  const c = res(r, cls).criteria.find((x) => x.ruleId === id);
  if (!c) throw new Error(id);
  return c;
};
const job = { employer: 'Acme', occupation: 'Engineer' };

describe('boundary tests (shared with the rules studio)', () => {
  for (const tc of BOUNDARY_CASES) {
    it(`${tc.id}: ${tc.title}`, () => {
      expect(runCase(registry, tc).failures).toEqual([]);
    });
  }
});

describe('phase 2 classifications', () => {
  it('newly covered routes are no longer listed out of scope', () => {
    const ids = registry.outOfScope.map((o) => o.id);
    for (const id of ['H1B1', 'E1_EMPLOYEE', 'EB1B']) expect(ids).not.toContain(id);
    for (const c of registry.classifications) expect(ids).not.toContain(c.id);
  });
});

describe('question catalog', () => {
  it('every profile fact a rule can read has a question', () => {
    const facts = new Set<string>();
    for (const cls of registry.classifications)
      for (const c of cls.criteria) {
        if (c.expr) collectFacts(c.expr, facts);
        if (c.applicableIf) collectFacts(c.applicableIf, facts);
      }
    for (const a of registry.advisories) collectFacts(a.when, facts);
    const inputs = [...facts].flatMap(profileInputsOf);
    const missing = inputs.filter((f) => !questionsByFact[f]);
    expect(missing).toEqual([]);
  });

  it('every fact in the planner output maps to a question or a details label', () => {
    const r = screen({ goal: ['temporary_work', 'permanent_residence', 'business'] });
    const allMissing = r.results.flatMap((x) => x.criteria.flatMap((c) => c.missingFacts));
    for (const f of allMissing) expect(questionsByFact[f] ?? registry.factLabels[f]).toBeTruthy();
  });

  it('questions are unique per fact and select questions have options', () => {
    expect(new Set(questions.map((q) => q.fact)).size).toBe(questions.length);
    for (const q of questions) if (q.input === 'select') expect(q.options?.length).toBeGreaterThan(0);
  });

  it('sensitive questions are flagged', () => {
    expect(questionsByFact['potentialImmigrationIssue']?.sensitive).toBe(true);
  });
});

describe('treaty importer', () => {
  const csv = [
    'country_code,country_name,e1,e1_effective,e2,e2_effective,footnotes',
    'JP,Japan,yes,1953-10-30,yes,1953-10-30,',
    'EG,Egypt,no,,yes,1992-06-27,',
    '"GB","United Kingdom, The",conditional,,conditional,,"see footnote 1, territories"',
  ].join('\n');

  it('parses quoted CSV fields', () => {
    expect(parseCsv('a,"b, c","d ""q"""\n')[0]).toEqual(['a', 'b, c', 'd "q"']);
  });

  it('parses valid rows into a dataset', () => {
    const rows = parseTreatyCsv(csv);
    expect(rows).toHaveLength(3);
    const ds = treatyRowsToDataset(rows, { version: '2026-12-10.dos', retrievedAt: '2026-12-10', publishedAt: null });
    expect(ds.entries?.EG).toEqual({ e1: false, e2: true });
    expect(ds.entries?.GB).toEqual({ e1: null, e2: null });
  });

  it.each([
    ['bad header', 'code,name\nJP,Japan'],
    ['bad flag', 'country_code,country_name,e1,e1_effective,e2,e2_effective,footnotes\nJP,Japan,maybe,,yes,,'],
    ['bad code', 'country_code,country_name,e1,e1_effective,e2,e2_effective,footnotes\nJPN,Japan,yes,,yes,,'],
    ['bad date', 'country_code,country_name,e1,e1_effective,e2,e2_effective,footnotes\nJP,Japan,yes,30/10/1953,yes,,'],
    ['duplicate', 'country_code,country_name,e1,e1_effective,e2,e2_effective,footnotes\nJP,Japan,yes,,yes,,\nJP,Japan,yes,,yes,,'],
    ['wrong column count', 'country_code,country_name,e1,e1_effective,e2,e2_effective,footnotes\nJP,Japan,yes'],
  ])('rejects %s (never guesses)', (_, text) => {
    expect(() => parseTreatyCsv(text)).toThrow();
  });

  it('diff reports added, removed and changed entries for review', () => {
    const before = registry.datasets.find((d) => d.id === 'treaty_countries') as Dataset;
    const after = treatyRowsToDataset(parseTreatyCsv(csv), { version: 'x', retrievedAt: TODAY, publishedAt: null });
    const d = diffEntries(before, after);
    expect(d.removed).toContain('IN');
    expect(d.changed).toEqual([]);
  });
});

describe('ruleset hash', () => {
  it('is stable across key order and present on reports', () => {
    expect(contentHash({ a: 1, b: [1, { c: 2, d: 3 }] })).toBe(contentHash({ b: [1, { d: 3, c: 2 }], a: 1 }));
    expect(registry.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(screen({}).rulesetHash).toBe(registry.hash);
  });
});

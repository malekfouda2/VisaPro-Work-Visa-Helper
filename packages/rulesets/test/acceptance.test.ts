/**
 * KB §8 acceptance tests T01–T24 (synthetic profiles). These are release gates:
 * any ruleset change must keep every test green.
 */
import { describe, expect, it } from 'vitest';
import { evaluateAll } from '@visapath/rules-engine';
import type { ApplicantProfileInput, ScreeningReport } from '@visapath/schema';
import { ACCEPTANCE_CASES, registry, runCase } from '../src';

const TODAY = '2026-12-10';

function screen(profile: ApplicantProfileInput, evaluatedAt = TODAY): ScreeningReport {
  return evaluateAll(profile, registry, { evaluatedAt });
}
describe('KB §8 acceptance tests (shared with the rules studio)', () => {
  for (const tc of ACCEPTANCE_CASES) {
    it(`${tc.id}: ${tc.title}`, () => {
      expect(runCase(registry, tc).failures).toEqual([]);
    });
  }
  it('covers every KB test id T01–T24', () => {
    const ids = new Set(ACCEPTANCE_CASES.map((c) => c.id));
    for (let i = 1; i <= 24; i++) expect(ids.has(`T${String(i).padStart(2, '0')}`)).toBe(true);
  });
});

describe('registry integrity', () => {
  it('every criterion cites at least one source and every logic id resolves', () => {
    const r = screen({});
    expect(r.results).toHaveLength(registry.classifications.length);
    for (const cls of registry.classifications) {
      for (const c of cls.criteria) expect(c.sourceUrls.length).toBeGreaterThan(0);
    }
  });
  it('engine is deterministic for identical input', () => {
    const p = { citizenships: ['JP'], goal: ['business'] as const };
    expect(JSON.stringify(screen({ ...p, goal: [...p.goal] }))).toBe(JSON.stringify(screen({ ...p, goal: [...p.goal] })));
  });
  it('never produces a "met" result on qualitative criteria', () => {
    const r = screen({
      citizenships: ['JP'],
      company: { ongoingTrade: true, bonaFideEnterprise: true, nonMarginal: true, committedInvestmentUSD: 1, totalBusinessCostUSD: 1 },
    });
    for (const res of r.results)
      for (const c of res.criteria) if (c.type === 'qualitative') expect(c.result).not.toBe('met');
  });
});

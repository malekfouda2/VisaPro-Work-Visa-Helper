import { describe, expect, it } from 'vitest';
import {
  and3, or3, not3, andOutcome, orOutcome,
  addMonths, calendarMonths, mergeIntervals, totalMonths, longestContinuousMonths,
  combine, evalExpr, derive,
} from '../src';
import { ApplicantProfile, type Dataset } from '@visapath/schema';

describe('three-valued logic', () => {
  it('AND: false dominates, unknown otherwise', () => {
    expect(and3([true, null, false])).toBe(false);
    expect(and3([true, null])).toBe(null);
    expect(and3([true, true])).toBe(true);
  });
  it('OR: true dominates, unknown otherwise', () => {
    expect(or3([false, null, true])).toBe(true);
    expect(or3([false, null])).toBe(null);
    expect(or3([false, false])).toBe(false);
  });
  it('NOT keeps unknown', () => expect(not3(null)).toBe(null));
  it('outcome precedence', () => {
    expect(andOutcome(['met', 'review', 'unknown'])).toBe('unknown');
    expect(andOutcome(['met', 'review'])).toBe('review');
    expect(andOutcome(['review', 'not_met'])).toBe('not_met');
    expect(orOutcome(['not_met', 'review'])).toBe('review');
    expect(orOutcome(['not_met', 'unknown', 'review'])).toBe('unknown');
    expect(orOutcome(['not_met', 'met'])).toBe('met');
  });
  it('combine nested logic', () => {
    const o = { a: 'not_met', b: 'met', c: 'met' } as const;
    expect(combine({ all: [{ any: ['a', 'b'] }, 'c'] }, o)).toBe('met');
    expect(() => combine('zzz', o)).toThrow();
  });
});

describe('calendar dates', () => {
  it('adds months with end-of-month clamp', () => {
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2023-01-31', 1)).toBe('2023-02-28');
    expect(addMonths('2024-03-15', -3)).toBe('2023-12-15');
  });
  it('counts a full calendar year as 12 months (leap year safe)', () => {
    expect(calendarMonths('2024-01-01', '2024-12-31')).toBe(12);
    expect(calendarMonths('2023-03-01', '2024-02-29')).toBe(12);
    expect(calendarMonths('2024-01-01', '2024-12-30')).toBeLessThan(12);
  });
  it('merges overlapping and adjacent jobs without double counting', () => {
    const merged = mergeIntervals([
      { start: '2020-01-01', end: '2020-12-31' },
      { start: '2020-06-01', end: '2021-06-30' }, // concurrent
      { start: '2021-07-01', end: '2021-12-31' }, // adjacent
    ]);
    expect(merged).toEqual([{ start: '2020-01-01', end: '2021-12-31' }]);
    expect(totalMonths(merged)).toBe(24);
  });
  it('longest continuous stretch ignores gaps', () => {
    expect(
      longestContinuousMonths([
        { start: '2020-01-01', end: '2020-06-30' },
        { start: '2020-08-01', end: '2021-03-31' },
      ]),
    ).toBe(8);
  });
});

const ds: Dataset = {
  id: 'treaty',
  version: 't',
  description: 't',
  sourceUrls: ['https://example.gov'],
  publishedAt: null,
  effectiveFrom: null,
  retrievedAt: '2026-12-01',
  lastVerifiedAt: '2026-12-01',
  ttlDays: 30,
  entries: { JP: { e2: true }, IN: { e2: false }, GB: { e2: null } },
  periods: [{ from: '2020-01-01', until: '2026-12-31', values: { min: 100 } }],
};

function ctx(profile: unknown, evaluatedAt = '2026-12-10') {
  const p = ApplicantProfile.parse(profile);
  const derived = derive(p, evaluatedAt);
  return { facts: { ...p, derived }, derived, datasets: { treaty: ds }, asOf: evaluatedAt, evaluatedAt };
}

describe('expression evaluator', () => {
  const lookup = { op: 'lookupAny', fact: 'citizenships', dataset: 'treaty', field: 'e2' } as const;

  it('unknown citizenship is unknown and reported missing, never false', () => {
    const r = evalExpr(lookup, ctx({}));
    expect(r.value).toBe(null);
    expect([...r.missing]).toContain('citizenships');
  });
  it('dual national: one treaty citizenship suffices', () => {
    expect(evalExpr(lookup, ctx({ citizenships: ['IN', 'JP'] })).value).toBe(true);
  });
  it('unlisted country → unknown + verification, not rejection', () => {
    const r = evalExpr(lookup, ctx({ citizenships: ['FR'] }));
    expect(r.value).toBe(null);
    expect([...r.verification]).toContain('treaty');
  });
  it('conditional entry (null) → unknown', () => {
    expect(evalExpr(lookup, ctx({ citizenships: ['GB'] })).value).toBe(null);
  });
  it('stale dataset flags verification', () => {
    const r = evalExpr(lookup, ctx({ citizenships: ['JP'] }, '2027-03-01'));
    expect(r.value).toBe(true);
    expect([...r.verification]).toContain('treaty');
  });
  it('dated param outside any period → unknown + verification', () => {
    const e = { op: 'cmpParam', fact: 'company.committedInvestmentUSD', cmp: 'gte', dataset: 'treaty', param: 'min' } as const;
    const c = ctx({ company: { committedInvestmentUSD: 500 } });
    expect(evalExpr(e, c).value).toBe(true);
    const later = { ...c, asOf: '2027-01-02' };
    const r = evalExpr(e, later);
    expect(r.value).toBe(null);
    expect([...r.verification]).toContain('treaty');
  });
});

describe('derived facts', () => {
  it('post-bachelor progressive months exclude pre-degree work (KB EB-2)', () => {
    const d = derive(
      ApplicantProfile.parse({
        education: [{ level: 'bachelor', field: 'CS', country: 'EG', awardedOn: '2023-06-01' }],
        employment: [
          { occupation: 'Dev', employer: 'A', country: 'EG', startedOn: '2020-06-01', endedOn: null, hoursPerWeek: 40, progressiveResponsibility: true, relatedToTargetOccupation: true },
        ],
      }),
      '2026-05-31',
    );
    expect(d.postBachelorProgressiveMonths60).toBe(36);
  });
  it('uncertain progressive duties near the threshold → unknown', () => {
    const d = derive(
      ApplicantProfile.parse({
        education: [{ level: 'bachelor', field: 'CS', country: 'EG', awardedOn: '2015-06-01' }],
        employment: [
          { occupation: 'Dev', employer: 'A', country: 'EG', startedOn: '2015-07-01', endedOn: null, hoursPerWeek: 40, progressiveResponsibility: null, relatedToTargetOccupation: true },
        ],
      }),
      '2026-06-01',
    );
    expect(d.postBachelorProgressiveMonths60).toBe(null);
  });
  it('never rounds investment ratios or months up', () => {
    const d = derive(ApplicantProfile.parse({ company: { bilateralTradeVolume: 50, totalTradeVolume: 100 } }), '2026-01-01');
    expect(d.bilateralTradeRatio).toBe(0.5);
  });
});

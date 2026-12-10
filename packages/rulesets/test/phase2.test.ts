import { describe, expect, it } from 'vitest';
import { collectFacts, evaluateAll, profileInputsOf } from '@visapath/rules-engine';
import type { ApplicantProfileInput, Dataset } from '@visapath/schema';
import {
  contentHash, diffEntries, parseCsv, parseTreatyCsv, questions, questionsByFact, registry, treatyRowsToDataset,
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

describe('boundary tests', () => {
  it('IER ownership: 10% met, 9.99% not met', () => {
    expect(crit(screen({ startup: { ownershipPercent: 10 } }), 'IER', 'IER.ownership').result).toBe('met');
    expect(crit(screen({ startup: { ownershipPercent: 9.99 } }), 'IER', 'IER.ownership').result).toBe('not_met');
  });

  it('IER startup age: formed exactly 5 years ago met, one day earlier not met', () => {
    expect(crit(screen({ startup: { formationDate: '2021-12-11' } }), 'IER', 'IER.startup_age').result).toBe('met');
    expect(crit(screen({ startup: { formationDate: '2021-12-09' } }), 'IER', 'IER.startup_age').result).toBe('not_met');
  });

  it('IER thresholds: exact investment amount met, $1 less not met', () => {
    const at = (n: number) =>
      crit(screen({ startup: { qualifiedInvestmentUSD: n, qualifiedGovernmentFundingUSD: 0 } }), 'IER', 'IER.qualified_funding').result;
    expect(at(311_071)).toBe('met');
    expect(at(311_070)).toBe('not_met');
  });

  it('EB-5 reduced threshold: exactly $800,000 with TEA met; $799,999 not met', () => {
    const at = (n: number) =>
      crit(
        screen({ intendedFilingDate: '2026-12-20', company: { committedInvestmentUSD: n, qualifyingTargetedAreaOrInfrastructure: true } }),
        'EB5',
        'EB5.investment_amount',
      ).result;
    expect(at(800_000)).toBe('met');
    expect(at(799_999)).toBe('not_met');
  });

  it('EB-5 jobs: 10 met, 9 not met', () => {
    expect(crit(screen({ company: { plannedQualifyingJobs: 10 } }), 'EB5', 'EB5.job_creation').result).toBe('met');
    expect(crit(screen({ company: { plannedQualifyingJobs: 9 } }), 'EB5', 'EB5.job_creation').result).toBe('not_met');
  });

  it('E-2 control: 50% ownership met; 40% without control not met; 40% with control met', () => {
    const at = (company: Record<string, unknown>) => crit(screen({ company }), 'E2_PRINCIPAL', 'E2.ownership_or_control').result;
    expect(at({ ownershipPercent: 50 })).toBe('met');
    expect(at({ ownershipPercent: 40, operatingControl: false })).toBe('not_met');
    expect(at({ ownershipPercent: 40, operatingControl: true })).toBe('met');
  });

  it('L-1: exactly one continuous year abroad within 3 years met', () => {
    const r = screen({
      employment: [
        { occupation: 'Mgr', employer: 'Parent', country: 'DE', startedOn: '2025-01-01', endedOn: '2025-12-31', hoursPerWeek: 40, relatedToUSEmployer: true },
      ],
    });
    expect(crit(r, 'L1A', 'L1.one_year_abroad').result).toBe('met');
  });

  it('L-1: a year of employment entirely before the 3-year window does not count', () => {
    const r = screen({
      employment: [
        { occupation: 'Mgr', employer: 'Parent', country: 'DE', startedOn: '2020-01-01', endedOn: '2022-06-30', hoursPerWeek: 40, relatedToUSEmployer: true },
      ],
    });
    expect(crit(r, 'L1A', 'L1.one_year_abroad').result).toBe('not_met');
  });

  it('EB-2: exactly 60 months progressive post-bachelor experience met', () => {
    const r = screen({
      education: [{ level: 'bachelor', field: 'CS', country: 'EG', awardedOn: '2021-06-01' }],
      employment: [
        { occupation: 'Dev', employer: 'A', country: 'EG', startedOn: '2021-06-01', endedOn: '2026-05-31', hoursPerWeek: 40, progressiveResponsibility: true, relatedToTargetOccupation: true },
      ],
    });
    expect(crit(r, 'EB2', 'EB2.advanced_degree').result).toBe('met');
  });

  it('J-1 trainee: 5 years experience abroad without degree satisfies the alternative branch', () => {
    const r = screen({
      education: [{ level: 'secondary', field: 'General', country: 'EG', awardedOn: '2015-06-01' }],
      employment: [{ occupation: 'Chef', employer: 'Hotel', country: 'EG', startedOn: '2016-01-01', endedOn: '2021-12-31', hoursPerWeek: 45, relatedToTargetOccupation: true }],
    });
    expect(crit(r, 'J1_TRAINEE', 'J1T.credentials').result).toBe('met');
  });
});

describe('phase 2 classifications', () => {
  it('H-1B1: Chilean met, Singaporean met, Australian not met', () => {
    expect(crit(screen({ citizenships: ['CL'] }), 'H1B1', 'H1B1.citizenship').result).toBe('met');
    expect(crit(screen({ citizenships: ['SG'] }), 'H1B1', 'H1B1.citizenship').result).toBe('met');
    expect(res(screen({ citizenships: ['AU'] }), 'H1B1').status).toBe('not_currently_qualified');
  });

  it('E-1 employee follows E-1 treaty list (Egypt not E-1)', () => {
    expect(res(screen({ citizenships: ['EG'] }), 'E1_EMPLOYEE').status).toBe('not_currently_qualified');
    expect(crit(screen({ citizenships: ['JP'] }), 'E1_EMPLOYEE', 'E1E.treaty_nationality').result).toBe('met');
  });

  it('EB-1B: 2 categories + 3 years research + no offer → conditional on offer, then legal review', () => {
    const base: ApplicantProfileInput = {
      employment: [{ occupation: 'Researcher', employer: 'Uni', country: 'DE', startedOn: '2020-01-01', endedOn: null, hoursPerWeek: 40, relatedToTargetOccupation: true }],
      achievements: [
        { type: 'scholarly_authorship', description: 'Papers' },
        { type: 'judging', description: 'Peer reviewer' },
      ],
    };
    expect(res(screen({ ...base, hasUSJobOffer: false }), 'EB1B').status).toBe('conditional_match');
    expect(
      res(screen({ ...base, hasUSJobOffer: true, usOffer: { ...job, permanent: true, willingToPetition: true } }), 'EB1B').status,
    ).toBe('legal_review_required');
  });

  it('L-2 spouse is work-authorized incident to status; L-2 child is not', () => {
    expect(res(screen({ dependent: { principalClassification: 'L-1A', relationship: 'spouse' } }), 'L2_SPOUSE_WORK').status).toBe('potential_match');
    expect(res(screen({ dependent: { principalClassification: 'L-1A', relationship: 'child' } }), 'L2_SPOUSE_WORK').status).toBe('not_currently_qualified');
  });

  it('E spouse: E-3 spouse potential match; H-1B spouse not under this route', () => {
    expect(res(screen({ dependent: { principalClassification: 'E-3', relationship: 'spouse' } }), 'E_SPOUSE_WORK').status).toBe('potential_match');
    expect(res(screen({ dependent: { principalClassification: 'H-1B', relationship: 'spouse' } }), 'E_SPOUSE_WORK').status).toBe('not_currently_qualified');
  });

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

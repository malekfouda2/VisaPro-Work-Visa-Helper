/**
 * KB §8 acceptance tests T01–T24 (synthetic profiles). These are release gates:
 * any ruleset change must keep every test green.
 */
import { describe, expect, it } from 'vitest';
import { evaluateAll } from '@visapath/rules-engine';
import type { ApplicantProfileInput, ScreeningReport } from '@visapath/schema';
import { registry } from '../src';

const TODAY = '2026-12-10';

function screen(profile: ApplicantProfileInput, evaluatedAt = TODAY): ScreeningReport {
  return evaluateAll(profile, registry, { evaluatedAt });
}
function result(report: ScreeningReport, id: string) {
  const r = report.results.find((x) => x.classificationId === id);
  if (!r) throw new Error(`no result for ${id}`);
  return r;
}
function criterion(report: ScreeningReport, clsId: string, ruleId: string) {
  const c = result(report, clsId).criteria.find((x) => x.ruleId === ruleId);
  if (!c) throw new Error(`no criterion ${ruleId}`);
  return c;
}

const job = (overrides: Record<string, unknown> = {}) => ({
  employer: 'Acme Inc',
  occupation: 'Software Engineer',
  ...overrides,
});
const work = (o: Record<string, unknown> & { startedOn: string }) => ({
  occupation: 'Engineer',
  employer: 'Foreign Co',
  country: 'EG',
  hoursPerWeek: 40,
  endedOn: null,
  ...o,
});

describe('KB §8 acceptance tests', () => {
  it('T01: Egyptian-only citizen with U.S./Egypt trade → E-1 not qualified on nationality; E-2 screened separately', () => {
    const r = screen({
      citizenships: ['EG'],
      goal: ['business'],
      company: { totalTradeVolume: 1_000_000, bilateralTradeVolume: 800_000, ongoingTrade: true, treatyOwnershipPercent: 100 },
    });
    expect(result(r, 'E1_PRINCIPAL').status).toBe('not_currently_qualified');
    expect(criterion(r, 'E1_PRINCIPAL', 'E1.treaty_nationality').result).toBe('not_met');
    expect(criterion(r, 'E2_PRINCIPAL', 'E2.treaty_nationality').result).toBe('met');
    expect(result(r, 'E2_PRINCIPAL').status).not.toBe('out_of_scope');
  });

  it('T02: Egyptian with registered LLC but no investment → E-2 not currently qualified, future route noted', () => {
    const r = screen({
      citizenships: ['EG'],
      goal: ['business'],
      company: { usEntity: true, committedInvestmentUSD: 0, atRisk: false, ownershipPercent: 100, treatyOwnershipPercent: 100 },
    });
    const e2 = result(r, 'E2_PRINCIPAL');
    expect(e2.status).toBe('not_currently_qualified');
    expect(criterion(r, 'E2_PRINCIPAL', 'E2.investment_committed').result).toBe('not_met');
    expect(e2.futureNotes.join(' ')).toMatch(/commit/i);
  });

  it('T03: treaty citizen with exactly 50% bilateral trade → principal trade not met', () => {
    const r = screen({ citizenships: ['JP'], company: { totalTradeVolume: 1_000_000, bilateralTradeVolume: 500_000 } });
    expect(criterion(r, 'E1_PRINCIPAL', 'E1.principal_trade').result).toBe('not_met');
  });

  it('T04: 51% bilateral trade, continuity unknown → ratio met, not marked qualified', () => {
    const r = screen({
      citizenships: ['JP'],
      company: { totalTradeVolume: 1_000_000, bilateralTradeVolume: 510_000, treatyOwnershipPercent: 100 },
    });
    expect(criterion(r, 'E1_PRINCIPAL', 'E1.principal_trade').result).toBe('met');
    expect(result(r, 'E1_PRINCIPAL').status).not.toBe('potential_match');
  });

  it('T05: Canadian permanent resident with only Indian citizenship → TN citizenship not met', () => {
    const r = screen({ citizenships: ['IN'], countryOfResidence: 'CA', hasUSJobOffer: true, usOffer: job({ willingToPetition: true }) });
    expect(criterion(r, 'TN', 'TN.citizenship').result).toBe('not_met');
    expect(result(r, 'TN').status).toBe('not_currently_qualified');
  });

  it('T06: Mexican software developer with unknown TN profession → no automatic TN match', () => {
    const r = screen({ citizenships: ['MX'], hasUSJobOffer: true, usOffer: job({ willingToPetition: true }) });
    expect(['insufficient_information', 'legal_review_required']).toContain(result(r, 'TN').status);
  });

  it('T07: foreign CS bachelor, relevant experience, no U.S. job offer → H-1B conditional match', () => {
    const r = screen({
      citizenships: ['EG'],
      goal: ['temporary_work'],
      education: [{ level: 'bachelor', field: 'Computer Science', country: 'EG', awardedOn: '2020-06-01' }],
      employment: [work({ startedOn: '2020-07-01', relatedToTargetOccupation: true })],
      hasUSJobOffer: false,
    });
    const h = result(r, 'H1B');
    expect(h.status).toBe('conditional_match');
    expect(criterion(r, 'H1B', 'H1B.degree').result).toBe('met');
    expect(criterion(r, 'H1B', 'H1B.employer_petition').result).toBe('not_met');
    expect(h.petitionReadiness).toBe('not_assessed');
  });

  it('T08: bachelor 3 years ago, 6 years total work, no master → advanced-degree branch not met; exceptional ability still open', () => {
    const r = screen({
      goal: ['permanent_residence'],
      education: [{ level: 'bachelor', field: 'CS', country: 'EG', awardedOn: '2023-12-01' }],
      employment: [work({ startedOn: '2020-12-01', progressiveResponsibility: true, relatedToTargetOccupation: true })],
    });
    expect(criterion(r, 'EB2', 'EB2.advanced_degree').result).toBe('not_met');
    expect(['unknown', 'requires_review']).toContain(criterion(r, 'EB2', 'EB2.exceptional_ability').result);
    expect(result(r, 'EB2').status).not.toBe('not_currently_qualified');
    expect(result(r, 'EB2_NIW').status).not.toBe('not_currently_qualified');
  });

  it('T09: advanced degree, NIW endeavor only "software consulting" → underlying EB-2 fits, NIW needs review', () => {
    const r = screen({
      education: [{ level: 'master', field: 'CS', country: 'DE', awardedOn: '2018-06-01' }],
      proposedEndeavor: { description: 'Software consulting' },
    });
    expect(criterion(r, 'EB2_NIW', 'EB2.advanced_degree').result).toBe('met');
    expect(criterion(r, 'EB2_NIW', 'NIW.merit_and_national_importance').result).toBe('requires_review');
    expect(result(r, 'EB2_NIW').status).toBe('legal_review_required');
  });

  it('T10: O-1A with 3 evidence categories but ordinary achievements → count met, acclaim needs legal review', () => {
    const r = screen({
      usOffer: job({ willingToPetition: true }),
      achievements: [
        { type: 'judging', description: 'Reviewed hackathon entries' },
        { type: 'critical_role', description: 'Senior engineer' },
        { type: 'high_salary', description: 'Market salary' },
      ],
    });
    expect(criterion(r, 'O1A', 'O1A.evidence_threshold').result).toBe('met');
    expect(result(r, 'O1A').status).toBe('legal_review_required');
  });

  it('T11: EB-1A with no U.S. job offer but strong evidence → no job-offer rejection; final merits review', () => {
    const r = screen({
      hasUSJobOffer: false,
      achievements: [
        { type: 'award', description: 'National prize' },
        { type: 'published_material', description: 'Major media profile' },
        { type: 'judging', description: 'Journal reviewer' },
        { type: 'original_contribution', description: 'Widely adopted method' },
      ],
    });
    const eb1a = result(r, 'EB1A');
    expect(eb1a.criteria.some((c) => c.result === 'not_met')).toBe(false);
    expect(eb1a.status).toBe('legal_review_required');
  });

  it('T12: Egyptian H-2A applicant with agricultural offer → no rejection from obsolete country list', () => {
    const r = screen({
      citizenships: ['EG'],
      hasUSJobOffer: true,
      usOffer: job({ occupation: 'Farmworker', willingToPetition: true, temporaryOrSeasonalAgricultural: true, meetsJobRequirements: true }),
    });
    const h2a = result(r, 'H2A');
    expect(h2a.status).not.toBe('not_currently_qualified');
    expect(h2a.criteria.some((c) => c.result === 'not_met')).toBe(false);
    expect(h2a.issuanceOrEntryRestrictions).toBe('verification_required');
  });

  it('T13: 11 months at foreign company → L-1 one-year criterion not met', () => {
    const r = screen({
      company: { qualifyingRelationship: true, doingBusinessInUSAndAbroad: true },
      employment: [work({ startedOn: '2026-01-01', endedOn: '2026-11-30', relatedToUSEmployer: true, capacity: 'managerial' })],
    });
    expect(criterion(r, 'L1A', 'L1.one_year_abroad').result).toBe('not_met');
    expect(criterion(r, 'L1B', 'L1.one_year_abroad').result).toBe('not_met');
    expect(result(r, 'L1A').status).toBe('not_currently_qualified');
  });

  it('T14: EB-5 standard project, $900,000, filing Dec 2026 → below threshold', () => {
    const r = screen({
      intendedFilingDate: '2026-12-20',
      company: { committedInvestmentUSD: 900_000, qualifyingTargetedAreaOrInfrastructure: false, atRisk: true },
    });
    expect(criterion(r, 'EB5', 'EB5.investment_amount').result).toBe('not_met');
  });

  it('T14b: $900,000 with project type unknown → reduced threshold not assumed', () => {
    const r = screen({ intendedFilingDate: '2026-12-20', company: { committedInvestmentUSD: 900_000 } });
    expect(criterion(r, 'EB5', 'EB5.investment_amount').result).toBe('unknown');
  });

  it('T15: EB-5 filing Jan 2027 with old threshold stored → verification required', () => {
    const r = screen({
      intendedFilingDate: '2027-01-15',
      company: { committedInvestmentUSD: 1_100_000, qualifyingTargetedAreaOrInfrastructure: false, atRisk: true },
    });
    const c = criterion(r, 'EB5', 'EB5.investment_amount');
    expect(c.result).toBe('unknown');
    expect(c.verificationRequired).toBe(true);
    expect(result(r, 'EB5').dataVerification).toBe('verification_required');
  });

  it('T16: H-4 spouse, principal has no approved I-140 or AC21 → H-4 EAD not currently qualified', () => {
    const r = screen({
      dependent: { principalClassification: 'H-1B', relationship: 'spouse', principalI140Approved: false, principalAC21Extension: false },
    });
    expect(result(r, 'H4_EAD').status).toBe('not_currently_qualified');
  });

  it('T17: F-1 student with only a foreign STEM degree → no STEM OPT extension', () => {
    const r = screen({
      currentUSStatus: 'F-1',
      education: [{ level: 'bachelor', field: 'Mechanical Engineering', country: 'IN', awardedOn: '2022-05-01', stem: true }],
    });
    expect(criterion(r, 'F1_STEM_OPT', 'STEM.us_stem_degree').result).toBe('not_met');
    expect(result(r, 'F1_STEM_OPT').status).toBe('not_currently_qualified');
  });

  it('T18: J-1 trainee with foreign degree + 1 year abroad, no sponsor → conditional match', () => {
    const r = screen({
      education: [{ level: 'bachelor', field: 'Hospitality', country: 'EG', awardedOn: '2023-06-01' }],
      employment: [work({ startedOn: '2023-07-01', endedOn: '2025-06-30', relatedToTargetOccupation: true })],
      program: { type: 'J-1 trainee', sponsorDesignated: false, trainingPlan: false },
    });
    expect(criterion(r, 'J1_TRAINEE', 'J1T.credentials').result).toBe('met');
    expect(result(r, 'J1_TRAINEE').status).toBe('conditional_match');
  });

  it('T19: approved I-140 outside U.S., visa number unavailable → not a Green Card or work authorization', () => {
    const r = screen({
      currentLocation: 'outside_US',
      education: [{ level: 'master', field: 'CS', country: 'IN', awardedOn: '2015-06-01' }],
      immigrantPetition: { classificationId: 'EB2', status: 'approved', visaNumberAvailable: false },
    });
    const eb2 = result(r, 'EB2');
    expect(eb2.petitionReadiness).toBe('petition_approved');
    expect(eb2.visaNumberAvailability).toBe('unavailable');
    expect(eb2.workAuthorization).toBe('not_established');
    expect(r.advisories.map((a) => a.id)).toContain('approved_petition_not_green_card');
  });

  it('T20: dual national (one E-2 treaty, one not) → not rejected because of second citizenship', () => {
    const r = screen({ citizenships: ['IN', 'JP'] });
    expect(criterion(r, 'E2_PRINCIPAL', 'E2.treaty_nationality').result).toBe('met');
    expect(result(r, 'E2_PRINCIPAL').status).not.toBe('not_currently_qualified');
  });

  it('T21: IER with founder funds only → founder money not counted as qualified investment', () => {
    const r = screen({
      goal: ['business'],
      startup: {
        formationDate: '2025-01-01',
        ownershipPercent: 60,
        activeCentralRole: true,
        qualifiedInvestmentUSD: 0,
        qualifiedGovernmentFundingUSD: 0,
        founderOrFamilyFundsUSD: 500_000,
      },
    });
    expect(criterion(r, 'IER', 'IER.qualified_funding').result).toBe('not_met');
    expect(criterion(r, 'IER', 'IER.partial_funding_alternative').result).toBe('not_met');
    expect(result(r, 'IER').status).toBe('not_currently_qualified');
  });

  it('T22: missing nationality / ambiguous dates → unknown stays unknown, ask instead of reject', () => {
    const r = screen({ goal: ['temporary_work', 'business'] });
    for (const id of ['E1_PRINCIPAL', 'E2_PRINCIPAL', 'TN', 'E3']) {
      expect(result(r, id).status).toBe('insufficient_information');
    }
    expect(r.nextQuestions.map((q) => q.fact)).toContain('citizenships');
  });

  it('T23: B-1 visitor with U.S. LLC wanting to code for local clients → no work authorization advisory', () => {
    const r = screen({
      currentLocation: 'US',
      currentUSStatus: 'B-1',
      wantsToWorkWhileInUS: true,
      company: { usEntity: true },
    });
    const ids = r.advisories.map((a) => a.id);
    expect(ids).toContain('visitor_no_work_authorization');
    expect(ids).toContain('llc_not_work_authorization');
    expect(r.results.every((x) => x.workAuthorization === 'not_established')).toBe(true);
  });

  it('T24: possible entry restriction → classification outcome preserved, restriction reviewed separately', () => {
    const base: ApplicantProfileInput = {
      citizenships: ['EG'],
      education: [{ level: 'bachelor', field: 'CS', country: 'EG', awardedOn: '2020-06-01' }],
      hasUSJobOffer: true,
      usOffer: job({ willingToPetition: true, specialtyOccupation: true }),
    };
    const without = screen(base);
    const withFlag = screen({ ...base, possibleEntryRestriction: true });
    for (const r of without.results) {
      expect(result(withFlag, r.classificationId).status).toBe(r.status);
    }
    expect(result(withFlag, 'H1B').issuanceOrEntryRestrictions).toBe('legal_review_required');
    expect(result(without, 'H1B').issuanceOrEntryRestrictions).toBe('verification_required');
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

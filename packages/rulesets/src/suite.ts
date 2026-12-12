/**
 * Release-gate test suites as data, so they run both in CI (vitest) and in the rules studio against a draft
 * ruleset before it can be published. KB §8 acceptance tests T01–T24 plus threshold/boundary cases.
 *
 * A case is a synthetic profile + declarative checks against the engine report. No code in the data.
 */
import { evaluateAll, type Registry } from '@visapath/rules-engine';
import type { ApplicantProfileInput, ClassificationEvaluation, ScreeningReport } from '@visapath/schema';

export const SUITE_DATE = '2026-12-10';

type Expectation = { is?: string | boolean; oneOf?: string[]; not?: string };

export type Check =
  /** A field of one classification result (status, petitionReadiness, workAuthorization, ...). */
  | { cls: string; field: keyof Pick<ClassificationEvaluation, 'status' | 'petitionReadiness' | 'visaNumberAvailability' | 'workAuthorization' | 'issuanceOrEntryRestrictions' | 'dataVerification'>; expect: Expectation }
  /** One criterion's result (or its verificationRequired flag). */
  | { cls: string; rule: string; field?: 'result' | 'verificationRequired'; expect: Expectation }
  /** No criterion of this classification has the given result. */
  | { cls: string; noCriterionWithResult: string }
  /** Joined future notes match this case-insensitive regex. */
  | { cls: string; futureNotesMatch: string }
  /** The planner asks for this fact among the next questions. */
  | { nextQuestion: string }
  /** This advisory fires. */
  | { advisory: string }
  /** Every classification result has this field value. */
  | { everyResult: 'workAuthorization'; expect: Expectation };

export interface SuiteVariant {
  /** Shallow-merged over the case profile. */
  patch: ApplicantProfileInput;
  checks: Check[];
  /** Every classification keeps the same status as in the base profile (e.g. restrictions are reviewed separately). */
  sameStatusesAsBase?: boolean;
}

export interface SuiteCase {
  id: string;
  title: string;
  profile: ApplicantProfileInput;
  evaluatedAt?: string;
  checks: Check[];
  variants?: SuiteVariant[];
}

export interface CaseResult {
  id: string;
  title: string;
  passed: boolean;
  failures: string[];
}

export interface SuiteResult {
  passed: boolean;
  total: number;
  failed: number;
  cases: CaseResult[];
}

// ---------------------------------------------------------------- helpers for case data
const job = (o: Record<string, unknown> = {}) => ({ employer: 'Acme Inc', occupation: 'Software Engineer', ...o });
const work = (o: Record<string, unknown> & { startedOn: string }) => ({
  occupation: 'Engineer', employer: 'Foreign Co', country: 'EG', hoursPerWeek: 40, endedOn: null, ...o,
});
const status = (cls: string, expect: Expectation): Check => ({ cls, field: 'status', expect });
const crit = (cls: string, rule: string, expect: Expectation): Check => ({ cls, rule, expect });

// ---------------------------------------------------------------- KB §8 acceptance cases
export const ACCEPTANCE_CASES: SuiteCase[] = [
  {
    id: 'T01',
    title: 'Egyptian-only citizen with U.S./Egypt trade → E-1 not qualified on nationality; E-2 screened separately',
    profile: {
      citizenships: ['EG'], goal: ['business'],
      company: { totalTradeVolume: 1_000_000, bilateralTradeVolume: 800_000, ongoingTrade: true, treatyOwnershipPercent: 100 },
    },
    checks: [
      status('E1_PRINCIPAL', { is: 'not_currently_qualified' }),
      crit('E1_PRINCIPAL', 'E1.treaty_nationality', { is: 'not_met' }),
      crit('E2_PRINCIPAL', 'E2.treaty_nationality', { is: 'met' }),
      status('E2_PRINCIPAL', { not: 'out_of_scope' }),
    ],
  },
  {
    id: 'T02',
    title: 'Egyptian with registered LLC but no investment → E-2 not currently qualified, future route noted',
    profile: {
      citizenships: ['EG'], goal: ['business'],
      company: { usEntity: true, committedInvestmentUSD: 0, atRisk: false, ownershipPercent: 100, treatyOwnershipPercent: 100 },
    },
    checks: [
      status('E2_PRINCIPAL', { is: 'not_currently_qualified' }),
      crit('E2_PRINCIPAL', 'E2.investment_committed', { is: 'not_met' }),
      { cls: 'E2_PRINCIPAL', futureNotesMatch: 'commit' },
    ],
  },
  {
    id: 'T03',
    title: 'Treaty citizen with exactly 50% bilateral trade → principal trade not met',
    profile: { citizenships: ['JP'], company: { totalTradeVolume: 1_000_000, bilateralTradeVolume: 500_000 } },
    checks: [crit('E1_PRINCIPAL', 'E1.principal_trade', { is: 'not_met' })],
  },
  {
    id: 'T04',
    title: '51% bilateral trade, continuity unknown → ratio met, not marked qualified',
    profile: { citizenships: ['JP'], company: { totalTradeVolume: 1_000_000, bilateralTradeVolume: 510_000, treatyOwnershipPercent: 100 } },
    checks: [crit('E1_PRINCIPAL', 'E1.principal_trade', { is: 'met' }), status('E1_PRINCIPAL', { not: 'potential_match' })],
  },
  {
    id: 'T05',
    title: 'Canadian permanent resident with only Indian citizenship → TN citizenship not met',
    profile: { citizenships: ['IN'], countryOfResidence: 'CA', hasUSJobOffer: true, usOffer: job({ willingToPetition: true }) },
    checks: [crit('TN', 'TN.citizenship', { is: 'not_met' }), status('TN', { is: 'not_currently_qualified' })],
  },
  {
    id: 'T06',
    title: 'Mexican software developer with unknown TN profession → no automatic TN match',
    profile: { citizenships: ['MX'], hasUSJobOffer: true, usOffer: job({ willingToPetition: true }) },
    checks: [status('TN', { oneOf: ['insufficient_information', 'legal_review_required'] })],
  },
  {
    id: 'T07',
    title: 'Foreign CS bachelor, relevant experience, no U.S. job offer → H-1B conditional match',
    profile: {
      citizenships: ['EG'], goal: ['temporary_work'],
      education: [{ level: 'bachelor', field: 'Computer Science', country: 'EG', awardedOn: '2020-06-01' }],
      employment: [work({ startedOn: '2020-07-01', relatedToTargetOccupation: true })],
      hasUSJobOffer: false,
    },
    checks: [
      status('H1B', { is: 'conditional_match' }),
      crit('H1B', 'H1B.degree', { is: 'met' }),
      crit('H1B', 'H1B.employer_petition', { is: 'not_met' }),
      { cls: 'H1B', field: 'petitionReadiness', expect: { is: 'not_assessed' } },
    ],
  },
  {
    id: 'T08',
    title: 'Bachelor 3 years ago, 6 years total work, no master → advanced-degree branch not met; exceptional ability still open',
    profile: {
      goal: ['permanent_residence'],
      education: [{ level: 'bachelor', field: 'CS', country: 'EG', awardedOn: '2023-12-01' }],
      employment: [work({ startedOn: '2020-12-01', progressiveResponsibility: true, relatedToTargetOccupation: true })],
    },
    checks: [
      crit('EB2', 'EB2.advanced_degree', { is: 'not_met' }),
      crit('EB2', 'EB2.exceptional_ability', { oneOf: ['unknown', 'requires_review'] }),
      status('EB2', { not: 'not_currently_qualified' }),
      status('EB2_NIW', { not: 'not_currently_qualified' }),
    ],
  },
  {
    id: 'T09',
    title: 'Advanced degree, NIW endeavor only "software consulting" → underlying EB-2 fits, NIW needs review',
    profile: {
      education: [{ level: 'master', field: 'CS', country: 'DE', awardedOn: '2018-06-01' }],
      proposedEndeavor: { description: 'Software consulting' },
    },
    checks: [
      crit('EB2_NIW', 'EB2.advanced_degree', { is: 'met' }),
      crit('EB2_NIW', 'NIW.merit_and_national_importance', { is: 'requires_review' }),
      status('EB2_NIW', { is: 'legal_review_required' }),
    ],
  },
  {
    id: 'T10',
    title: 'O-1A with 3 evidence categories but ordinary achievements → count met, acclaim needs legal review',
    profile: {
      usOffer: job({ willingToPetition: true }),
      achievements: [
        { type: 'judging', description: 'Reviewed hackathon entries' },
        { type: 'critical_role', description: 'Senior engineer' },
        { type: 'high_salary', description: 'Market salary' },
      ],
    },
    checks: [crit('O1A', 'O1A.evidence_threshold', { is: 'met' }), status('O1A', { is: 'legal_review_required' })],
  },
  {
    id: 'T11',
    title: 'EB-1A with no U.S. job offer but strong evidence → no job-offer rejection; final merits review',
    profile: {
      hasUSJobOffer: false,
      achievements: [
        { type: 'award', description: 'National prize' },
        { type: 'published_material', description: 'Major media profile' },
        { type: 'judging', description: 'Journal reviewer' },
        { type: 'original_contribution', description: 'Widely adopted method' },
      ],
    },
    checks: [{ cls: 'EB1A', noCriterionWithResult: 'not_met' }, status('EB1A', { is: 'legal_review_required' })],
  },
  {
    id: 'T12',
    title: 'Egyptian H-2A applicant with agricultural offer → no rejection from obsolete country list',
    profile: {
      citizenships: ['EG'], hasUSJobOffer: true,
      usOffer: job({ occupation: 'Farmworker', willingToPetition: true, temporaryOrSeasonalAgricultural: true, meetsJobRequirements: true }),
    },
    checks: [
      status('H2A', { not: 'not_currently_qualified' }),
      { cls: 'H2A', noCriterionWithResult: 'not_met' },
      { cls: 'H2A', field: 'issuanceOrEntryRestrictions', expect: { is: 'verification_required' } },
    ],
  },
  {
    id: 'T13',
    title: '11 months at foreign company → L-1 one-year criterion not met',
    profile: {
      company: { qualifyingRelationship: true, doingBusinessInUSAndAbroad: true },
      employment: [work({ startedOn: '2026-01-01', endedOn: '2026-11-30', relatedToUSEmployer: true, capacity: 'managerial' })],
    },
    checks: [
      crit('L1A', 'L1.one_year_abroad', { is: 'not_met' }),
      crit('L1B', 'L1.one_year_abroad', { is: 'not_met' }),
      status('L1A', { is: 'not_currently_qualified' }),
    ],
  },
  {
    id: 'T14',
    title: 'EB-5 standard project, $900,000, filing Dec 2026 → below threshold',
    profile: { intendedFilingDate: '2026-12-20', company: { committedInvestmentUSD: 900_000, qualifyingTargetedAreaOrInfrastructure: false, atRisk: true } },
    checks: [crit('EB5', 'EB5.investment_amount', { is: 'not_met' })],
  },
  {
    id: 'T14b',
    title: '$900,000 with project type unknown → reduced threshold not assumed',
    profile: { intendedFilingDate: '2026-12-20', company: { committedInvestmentUSD: 900_000 } },
    checks: [crit('EB5', 'EB5.investment_amount', { is: 'unknown' })],
  },
  {
    id: 'T15',
    title: 'EB-5 filing Jan 2027 with old threshold stored → verification required',
    profile: { intendedFilingDate: '2027-01-15', company: { committedInvestmentUSD: 1_100_000, qualifyingTargetedAreaOrInfrastructure: false, atRisk: true } },
    checks: [
      crit('EB5', 'EB5.investment_amount', { is: 'unknown' }),
      { cls: 'EB5', rule: 'EB5.investment_amount', field: 'verificationRequired', expect: { is: true } },
      { cls: 'EB5', field: 'dataVerification', expect: { is: 'verification_required' } },
    ],
  },
  {
    id: 'T16',
    title: 'H-4 spouse, principal has no approved I-140 or AC21 → H-4 EAD not currently qualified',
    profile: { dependent: { principalClassification: 'H-1B', relationship: 'spouse', principalI140Approved: false, principalAC21Extension: false } },
    checks: [status('H4_EAD', { is: 'not_currently_qualified' })],
  },
  {
    id: 'T17',
    title: 'F-1 student with only a foreign STEM degree → no STEM OPT extension',
    profile: {
      currentUSStatus: 'F-1',
      education: [{ level: 'bachelor', field: 'Mechanical Engineering', country: 'IN', awardedOn: '2022-05-01', stem: true }],
    },
    checks: [crit('F1_STEM_OPT', 'STEM.us_stem_degree', { is: 'not_met' }), status('F1_STEM_OPT', { is: 'not_currently_qualified' })],
  },
  {
    id: 'T18',
    title: 'J-1 trainee with foreign degree + 1 year abroad, no sponsor → conditional match',
    profile: {
      education: [{ level: 'bachelor', field: 'Hospitality', country: 'EG', awardedOn: '2023-06-01' }],
      employment: [work({ startedOn: '2023-07-01', endedOn: '2025-06-30', relatedToTargetOccupation: true })],
      program: { type: 'J-1 trainee', sponsorDesignated: false, trainingPlan: false },
    },
    checks: [crit('J1_TRAINEE', 'J1T.credentials', { is: 'met' }), status('J1_TRAINEE', { is: 'conditional_match' })],
  },
  {
    id: 'T19',
    title: 'Approved I-140 outside U.S., visa number unavailable → not a Green Card or work authorization',
    profile: {
      currentLocation: 'outside_US',
      education: [{ level: 'master', field: 'CS', country: 'IN', awardedOn: '2015-06-01' }],
      immigrantPetition: { classificationId: 'EB2', status: 'approved', visaNumberAvailable: false },
    },
    checks: [
      { cls: 'EB2', field: 'petitionReadiness', expect: { is: 'petition_approved' } },
      { cls: 'EB2', field: 'visaNumberAvailability', expect: { is: 'unavailable' } },
      { cls: 'EB2', field: 'workAuthorization', expect: { is: 'not_established' } },
      { advisory: 'approved_petition_not_green_card' },
    ],
  },
  {
    id: 'T20',
    title: 'Dual national (one E-2 treaty, one not) → not rejected because of second citizenship',
    profile: { citizenships: ['IN', 'JP'] },
    checks: [crit('E2_PRINCIPAL', 'E2.treaty_nationality', { is: 'met' }), status('E2_PRINCIPAL', { not: 'not_currently_qualified' })],
  },
  {
    id: 'T21',
    title: 'IER with founder funds only → founder money not counted as qualified investment',
    profile: {
      goal: ['business'],
      startup: {
        formationDate: '2025-01-01', ownershipPercent: 60, activeCentralRole: true,
        qualifiedInvestmentUSD: 0, qualifiedGovernmentFundingUSD: 0, founderOrFamilyFundsUSD: 500_000,
      },
    },
    checks: [
      crit('IER', 'IER.qualified_funding', { is: 'not_met' }),
      crit('IER', 'IER.partial_funding_alternative', { is: 'not_met' }),
      status('IER', { is: 'not_currently_qualified' }),
    ],
  },
  {
    id: 'T22',
    title: 'Missing nationality / ambiguous dates → unknown stays unknown, ask instead of reject',
    profile: { goal: ['temporary_work', 'business'] },
    checks: [
      ...['E1_PRINCIPAL', 'E2_PRINCIPAL', 'TN', 'E3'].map((id) => status(id, { is: 'insufficient_information' })),
      { nextQuestion: 'citizenships' },
    ],
  },
  {
    id: 'T23',
    title: 'B-1 visitor with U.S. LLC wanting to code for local clients → no work authorization advisory',
    profile: { currentLocation: 'US', currentUSStatus: 'B-1', wantsToWorkWhileInUS: true, company: { usEntity: true } },
    checks: [
      { advisory: 'visitor_no_work_authorization' },
      { advisory: 'llc_not_work_authorization' },
      { everyResult: 'workAuthorization', expect: { is: 'not_established' } },
    ],
  },
  {
    id: 'T24',
    title: 'Possible entry restriction → classification outcome preserved, restriction reviewed separately',
    profile: {
      citizenships: ['EG'],
      education: [{ level: 'bachelor', field: 'CS', country: 'EG', awardedOn: '2020-06-01' }],
      hasUSJobOffer: true,
      usOffer: job({ willingToPetition: true, specialtyOccupation: true }),
    },
    checks: [{ cls: 'H1B', field: 'issuanceOrEntryRestrictions', expect: { is: 'verification_required' } }],
    variants: [
      {
        patch: { possibleEntryRestriction: true },
        sameStatusesAsBase: true,
        checks: [{ cls: 'H1B', field: 'issuanceOrEntryRestrictions', expect: { is: 'legal_review_required' } }],
      },
    ],
  },
];

// ---------------------------------------------------------------- boundary / regression cases
const boundary = (id: string, title: string, profile: ApplicantProfileInput, checks: Check[]): SuiteCase => ({ id, title, profile, checks });

export const BOUNDARY_CASES: SuiteCase[] = [
  boundary('B01a', 'IER ownership exactly 10% → met', { startup: { ownershipPercent: 10 } }, [crit('IER', 'IER.ownership', { is: 'met' })]),
  boundary('B01b', 'IER ownership 9.99% → not met', { startup: { ownershipPercent: 9.99 } }, [crit('IER', 'IER.ownership', { is: 'not_met' })]),
  boundary('B02a', 'IER startup formed exactly 5 years ago → met', { startup: { formationDate: '2021-12-11' } }, [crit('IER', 'IER.startup_age', { is: 'met' })]),
  boundary('B02b', 'IER startup formed 5 years and 2 days ago → not met', { startup: { formationDate: '2021-12-09' } }, [crit('IER', 'IER.startup_age', { is: 'not_met' })]),
  boundary('B03a', 'IER qualified investment exactly $311,071 → met', { startup: { qualifiedInvestmentUSD: 311_071, qualifiedGovernmentFundingUSD: 0 } }, [crit('IER', 'IER.qualified_funding', { is: 'met' })]),
  boundary('B03b', 'IER qualified investment $311,070 → not met', { startup: { qualifiedInvestmentUSD: 311_070, qualifiedGovernmentFundingUSD: 0 } }, [crit('IER', 'IER.qualified_funding', { is: 'not_met' })]),
  boundary('B04a', 'EB-5 TEA exactly $800,000 → met', { intendedFilingDate: '2026-12-20', company: { committedInvestmentUSD: 800_000, qualifyingTargetedAreaOrInfrastructure: true } }, [crit('EB5', 'EB5.investment_amount', { is: 'met' })]),
  boundary('B04b', 'EB-5 TEA $799,999 → not met', { intendedFilingDate: '2026-12-20', company: { committedInvestmentUSD: 799_999, qualifyingTargetedAreaOrInfrastructure: true } }, [crit('EB5', 'EB5.investment_amount', { is: 'not_met' })]),
  boundary('B05a', 'EB-5 10 jobs → met', { company: { plannedQualifyingJobs: 10 } }, [crit('EB5', 'EB5.job_creation', { is: 'met' })]),
  boundary('B05b', 'EB-5 9 jobs → not met', { company: { plannedQualifyingJobs: 9 } }, [crit('EB5', 'EB5.job_creation', { is: 'not_met' })]),
  boundary('B06a', 'E-2 50% ownership → met', { company: { ownershipPercent: 50 } }, [crit('E2_PRINCIPAL', 'E2.ownership_or_control', { is: 'met' })]),
  boundary('B06b', 'E-2 40% without control → not met', { company: { ownershipPercent: 40, operatingControl: false } }, [crit('E2_PRINCIPAL', 'E2.ownership_or_control', { is: 'not_met' })]),
  boundary('B06c', 'E-2 40% with operating control → met', { company: { ownershipPercent: 40, operatingControl: true } }, [crit('E2_PRINCIPAL', 'E2.ownership_or_control', { is: 'met' })]),
  boundary(
    'B07a', 'L-1 exactly one continuous year abroad within 3 years → met',
    { employment: [{ occupation: 'Mgr', employer: 'Parent', country: 'DE', startedOn: '2025-01-01', endedOn: '2025-12-31', hoursPerWeek: 40, relatedToUSEmployer: true }] },
    [crit('L1A', 'L1.one_year_abroad', { is: 'met' })],
  ),
  boundary(
    'B07b', 'L-1 year entirely before the 3-year window → not met',
    { employment: [{ occupation: 'Mgr', employer: 'Parent', country: 'DE', startedOn: '2020-01-01', endedOn: '2022-06-30', hoursPerWeek: 40, relatedToUSEmployer: true }] },
    [crit('L1A', 'L1.one_year_abroad', { is: 'not_met' })],
  ),
  boundary(
    'B08', 'EB-2 exactly 60 months progressive post-bachelor experience → met',
    {
      education: [{ level: 'bachelor', field: 'CS', country: 'EG', awardedOn: '2021-06-01' }],
      employment: [{ occupation: 'Dev', employer: 'A', country: 'EG', startedOn: '2021-06-01', endedOn: '2026-05-31', hoursPerWeek: 40, progressiveResponsibility: true, relatedToTargetOccupation: true }],
    },
    [crit('EB2', 'EB2.advanced_degree', { is: 'met' })],
  ),
  boundary(
    'B09', 'J-1 trainee 5 years experience abroad without degree → alternative branch met',
    {
      education: [{ level: 'secondary', field: 'General', country: 'EG', awardedOn: '2015-06-01' }],
      employment: [{ occupation: 'Chef', employer: 'Hotel', country: 'EG', startedOn: '2016-01-01', endedOn: '2021-12-31', hoursPerWeek: 45, relatedToTargetOccupation: true }],
    },
    [crit('J1_TRAINEE', 'J1T.credentials', { is: 'met' })],
  ),
  boundary('B10a', 'H-1B1 Chilean citizen → met', { citizenships: ['CL'] }, [crit('H1B1', 'H1B1.citizenship', { is: 'met' })]),
  boundary('B10b', 'H-1B1 Singaporean citizen → met', { citizenships: ['SG'] }, [crit('H1B1', 'H1B1.citizenship', { is: 'met' })]),
  boundary('B10c', 'H-1B1 Australian → not currently qualified', { citizenships: ['AU'] }, [status('H1B1', { is: 'not_currently_qualified' })]),
  boundary('B11a', 'E-1 employee follows E-1 treaty list: Egypt not E-1', { citizenships: ['EG'] }, [status('E1_EMPLOYEE', { is: 'not_currently_qualified' })]),
  boundary('B11b', 'E-1 employee: Japan is E-1', { citizenships: ['JP'] }, [crit('E1_EMPLOYEE', 'E1E.treaty_nationality', { is: 'met' })]),
  {
    id: 'B12',
    title: 'EB-1B: 2 categories + 3 years research, no offer → conditional; with permanent offer → legal review',
    profile: {
      employment: [{ occupation: 'Researcher', employer: 'Uni', country: 'DE', startedOn: '2020-01-01', endedOn: null, hoursPerWeek: 40, relatedToTargetOccupation: true }],
      achievements: [{ type: 'scholarly_authorship', description: 'Papers' }, { type: 'judging', description: 'Peer reviewer' }],
      hasUSJobOffer: false,
    },
    checks: [status('EB1B', { is: 'conditional_match' })],
    variants: [
      {
        patch: { hasUSJobOffer: true, usOffer: { employer: 'Acme', occupation: 'Engineer', permanent: true, willingToPetition: true } },
        checks: [status('EB1B', { is: 'legal_review_required' })],
      },
    ],
  },
  boundary('B13a', 'L-2 spouse → work-authorized incident to status', { dependent: { principalClassification: 'L-1A', relationship: 'spouse' } }, [status('L2_SPOUSE_WORK', { is: 'potential_match' })]),
  boundary('B13b', 'L-2 child → not work-authorized', { dependent: { principalClassification: 'L-1A', relationship: 'child' } }, [status('L2_SPOUSE_WORK', { is: 'not_currently_qualified' })]),
  boundary('B14a', 'E-3 spouse → potential match', { dependent: { principalClassification: 'E-3', relationship: 'spouse' } }, [status('E_SPOUSE_WORK', { is: 'potential_match' })]),
  boundary('B14b', 'H-1B spouse → not under the E spouse route', { dependent: { principalClassification: 'H-1B', relationship: 'spouse' } }, [status('E_SPOUSE_WORK', { is: 'not_currently_qualified' })]),
];

// ---------------------------------------------------------------- runner
function describe(e: Expectation): string {
  if (e.is !== undefined) return `= ${String(e.is)}`;
  if (e.oneOf) return `∈ {${e.oneOf.join(', ')}}`;
  return `≠ ${e.not}`;
}

function meets(actual: unknown, e: Expectation): boolean {
  if (e.is !== undefined && actual !== e.is) return false;
  if (e.oneOf && !e.oneOf.includes(String(actual))) return false;
  if (e.not !== undefined && actual === e.not) return false;
  return true;
}

function runChecks(report: ScreeningReport, checks: Check[], prefix = ''): string[] {
  const failures: string[] = [];
  const find = (id: string) => report.results.find((r) => r.classificationId === id);
  for (const c of checks) {
    if ('nextQuestion' in c) {
      if (!report.nextQuestions.some((q) => q.fact === c.nextQuestion)) failures.push(`${prefix}next questions should include ${c.nextQuestion}`);
      continue;
    }
    if ('advisory' in c) {
      if (!report.advisories.some((a) => a.id === c.advisory)) failures.push(`${prefix}advisory ${c.advisory} should fire`);
      continue;
    }
    if ('everyResult' in c) {
      const bad = report.results.filter((r) => !meets(r[c.everyResult], c.expect)).map((r) => r.classificationId);
      if (bad.length) failures.push(`${prefix}every ${c.everyResult} ${describe(c.expect)}; not for ${bad.join(', ')}`);
      continue;
    }
    const r = find(c.cls);
    if (!r) {
      failures.push(`${prefix}classification ${c.cls} is missing`);
      continue;
    }
    if ('noCriterionWithResult' in c) {
      const hit = r.criteria.filter((x) => x.result === c.noCriterionWithResult).map((x) => x.ruleId);
      if (hit.length) failures.push(`${prefix}${c.cls}: no criterion should be ${c.noCriterionWithResult}; got ${hit.join(', ')}`);
    } else if ('futureNotesMatch' in c) {
      if (!new RegExp(c.futureNotesMatch, 'i').test(r.futureNotes.join(' '))) failures.push(`${prefix}${c.cls}: future notes should mention /${c.futureNotesMatch}/`);
    } else if ('rule' in c) {
      const cr = r.criteria.find((x) => x.ruleId === c.rule);
      if (!cr) {
        failures.push(`${prefix}${c.cls}: criterion ${c.rule} is missing`);
        continue;
      }
      const field = c.field ?? 'result';
      const actual = cr[field];
      if (!meets(actual, c.expect)) failures.push(`${prefix}${c.cls} ${c.rule} ${field} ${describe(c.expect)}, got ${String(actual)}`);
    } else {
      const actual = r[c.field];
      if (!meets(actual, c.expect)) failures.push(`${prefix}${c.cls} ${c.field} ${describe(c.expect)}, got ${String(actual)}`);
    }
  }
  return failures;
}

export function runCase(registry: Registry, tc: SuiteCase): CaseResult {
  const at = tc.evaluatedAt ?? SUITE_DATE;
  let failures: string[];
  try {
    const base = evaluateAll(tc.profile, registry, { evaluatedAt: at });
    failures = runChecks(base, tc.checks);
    for (const [i, v] of (tc.variants ?? []).entries()) {
      const rep = evaluateAll({ ...tc.profile, ...v.patch }, registry, { evaluatedAt: at });
      const p = `variant ${i + 1}: `;
      failures.push(...runChecks(rep, v.checks, p));
      if (v.sameStatusesAsBase) {
        for (const r of base.results) {
          const other = rep.results.find((x) => x.classificationId === r.classificationId);
          if (other?.status !== r.status) failures.push(`${p}${r.classificationId} status changed from ${r.status} to ${other?.status ?? 'missing'}`);
        }
      }
    }
  } catch (e) {
    failures = [`engine error: ${e instanceof Error ? e.message : String(e)}`];
  }
  return { id: tc.id, title: tc.title, passed: failures.length === 0, failures };
}

export function runSuite(registry: Registry, cases: SuiteCase[] = [...ACCEPTANCE_CASES, ...BOUNDARY_CASES]): SuiteResult {
  const results = cases.map((c) => runCase(registry, c));
  const failed = results.filter((r) => !r.passed).length;
  return { passed: failed === 0, total: results.length, failed, cases: results };
}

import type { CriterionInput } from '@visapath/schema';
import { and, anyOf, defineClassification, gt, gte, lookupAny, or, present, truthy, VERIFIED } from '../dsl';

const TREATY_URL = 'https://travel.state.gov/content/travel/en/us-visas/visa-information-resources/fees/treaty.html';
const E1_URL = 'https://www.uscis.gov/working-in-the-united-states/temporary-workers/e-1-treaty-traders';
const E2_URL = 'https://www.uscis.gov/working-in-the-united-states/temporary-workers/e-2-treaty-investors';
const E_DOS_URL = 'https://travel.state.gov/content/travel/en/us-visas/employment/treaty-trader-investor-visa-e.html';
const H1B_URL = 'https://www.uscis.gov/working-in-the-united-states/h-1b-specialty-occupations';
const H1B_CAP_URL = 'https://www.uscis.gov/working-in-the-united-states/temporary-workers/h-1b-specialty-occupations/h-1b-cap-season';
const LCA_URL = 'https://flag.dol.gov/programs/LCA';
const H2A_URL = 'https://flag.dol.gov/programs/H-2A';
const H2_RULE_URL = 'https://www.uscis.gov/newsroom/news-releases/dhs-helps-companies-fill-more-jobs-strengthens-worker-protections-in-the-h-2-programs-with-final';
const L1A_URL = 'https://www.uscis.gov/working-in-the-united-states/temporary-workers/l-1a-intracompany-transferee-executive-or-manager';
const L1B_URL = 'https://www.uscis.gov/working-in-the-united-states/temporary-workers/l-1b-intracompany-transferee-specialized-knowledge';
const L_POLICY_URL = 'https://www.uscis.gov/policy-manual/volume-2-part-l-chapter-2';
const O1_URL = 'https://www.uscis.gov/working-united-states/temporary-workers/o-1-visa-individuals-extraordinary-ability-or-achievement';
const O_POLICY_URL = 'https://www.uscis.gov/policy-manual/volume-2-part-m-chapter-4';
const TN_URL = 'https://www.uscis.gov/working-in-the-united-states/temporary-workers/tn-nafta-professionals';

const v = { lastVerifiedAt: VERIFIED };

// ---------- shared criteria ----------
const usJobOffer = (id: string, src: string): CriterionInput => ({
  id,
  description: 'Has a qualifying U.S. job offer from an employer willing to file the petition',
  type: 'process',
  sourceUrls: [src],
  expr: and(truthy('hasUSJobOffer'), truthy('usOffer.willingToPetition')),
  obtainable: true,
  reasons: {
    met: 'You reported a U.S. job offer and an employer willing to petition.',
    not_met: 'A U.S. employer job offer and petition are required. This is a sponsor prerequisite, not a judgment of your qualifications.',
  },
  ...v,
});

const qualifyingRelationship = (id: string, src: string): CriterionInput => ({
  id,
  description: 'U.S. employer and foreign employer are parent, branch, subsidiary or affiliate',
  type: 'objective',
  sourceUrls: [src, L_POLICY_URL],
  expr: truthy('company.qualifyingRelationship'),
  evidence: ['Corporate registrations', 'Share/ownership records', 'Organization chart'],
  ...v,
});

const oneYearAbroad = (id: string, src: string): CriterionInput => ({
  id,
  description: 'At least one continuous year of qualifying full-time employment abroad with the related company within the preceding three years',
  type: 'objective',
  sourceUrls: [src, L_POLICY_URL],
  expr: gte('derived.l1ContinuousMonths', 12),
  reasons: {
    met: 'Reported employment abroad shows at least one continuous year within the last three years.',
    not_met: 'Reported qualifying employment abroad is under one continuous year in the last three years. Counting exceptions (e.g. brief U.S. trips) need review.',
  },
  evidence: ['Employment letters with exact dates', 'Payroll records'],
  ...v,
});

const doingBusiness = (id: string, src: string): CriterionInput => ({
  id,
  description: 'Qualifying organization doing business in the U.S. and at least one other country',
  type: 'objective',
  sourceUrls: [src],
  expr: truthy('company.doingBusinessInUSAndAbroad'),
  ...v,
});

// ---------- E-1 ----------
export const E1_PRINCIPAL = defineClassification({
  id: 'E1_PRINCIPAL',
  name: 'E-1 Treaty Trader (principal)',
  shortName: 'E-1',
  family: 'nonimmigrant',
  goals: ['business', 'temporary_work'],
  summary: 'For nationals of treaty countries carrying on substantial, ongoing trade mainly between the U.S. and their treaty country.',
  sponsor: 'No outside employer; the trader/enterprise applies.',
  duration: 'Generally up to 2 years, renewable in up-to-2-year increments while requirements continue.',
  sourceUrls: [E1_URL, E_DOS_URL, TREATY_URL],
  criteria: [
    {
      id: 'E1.treaty_nationality',
      description: 'Citizen of an E-1 treaty country',
      type: 'objective',
      sourceUrls: [TREATY_URL],
      expr: lookupAny('citizenships', 'treaty_countries', 'e1'),
      reasons: {
        met: 'One of your citizenships is listed as an E-1 treaty country.',
        not_met: 'None of your reported citizenships is an E-1 treaty country. E-1 and E-2 treaty lists differ, so check E-2 separately.',
        unknown: 'Citizenship is missing, or the country must be checked against the official DOS treaty table.',
      },
      ...v,
    },
    {
      id: 'E1.enterprise_nationality',
      description: 'Enterprise is at least 50% owned by nationals of the treaty country',
      type: 'objective',
      sourceUrls: [E1_URL],
      expr: gte('company.treatyOwnershipPercent', 50),
      ...v,
    },
    {
      id: 'E1.principal_trade',
      description: 'More than 50% of the international trade is between the U.S. and the treaty country',
      type: 'objective',
      sourceUrls: [E1_URL],
      expr: gt('derived.bilateralTradeRatio', 0.5),
      reasons: {
        met: 'Reported U.S.–treaty-country trade is over 50% of total international trade.',
        not_met: 'Principal trade must be strictly more than 50%. Exactly 50% or less does not satisfy this rule.',
      },
      evidence: ['Trade calculations', 'Invoices', 'Shipping/service records'],
      ...v,
    },
    {
      id: 'E1.substantial_ongoing_trade',
      description: 'Substantial, continuous, existing trade (not a single future contract)',
      type: 'qualitative',
      sourceUrls: [E1_URL],
      expr: truthy('company.ongoingTrade'),
      requiresLegalReview: true,
      evidence: ['Contracts', 'Invoices', 'Bank records showing continuous trade'],
      ...v,
    },
  ],
  nextSteps: ['Gather trade records for the past 12+ months', 'Verify treaty status on the DOS table', 'Attorney review of substantiality'],
});

// ---------- E-2 ----------
export const E2_PRINCIPAL = defineClassification({
  id: 'E2_PRINCIPAL',
  name: 'E-2 Treaty Investor (principal)',
  shortName: 'E-2',
  family: 'nonimmigrant',
  goals: ['business', 'temporary_work'],
  summary: 'For treaty-country nationals who invest substantial capital in a real U.S. business they develop and direct.',
  sponsor: 'No outside employer; the investor/enterprise applies.',
  duration: 'Generally up to 2 years, renewable; not a direct Green Card.',
  sourceUrls: [E2_URL, E_DOS_URL, TREATY_URL],
  criteria: [
    {
      id: 'E2.treaty_nationality',
      description: 'Citizen of an E-2 treaty country',
      type: 'objective',
      sourceUrls: [TREATY_URL],
      expr: lookupAny('citizenships', 'treaty_countries', 'e2'),
      reasons: {
        met: 'One of your citizenships is listed as an E-2 treaty country.',
        not_met: 'None of your reported citizenships is an E-2 treaty country.',
        unknown: 'Citizenship is missing, or the country must be checked against the official DOS treaty table.',
      },
      ...v,
    },
    {
      id: 'E2.enterprise_nationality',
      description: 'Enterprise is at least 50% owned by nationals of the treaty country',
      type: 'objective',
      sourceUrls: [E2_URL],
      expr: gte('company.treatyOwnershipPercent', 50),
      ...v,
    },
    {
      id: 'E2.investment_committed',
      description: 'Capital is invested or actively being invested and is at commercial risk',
      type: 'objective',
      sourceUrls: [E2_URL],
      expr: and(gt('company.committedInvestmentUSD', 0), truthy('company.atRisk')),
      reasons: {
        not_met: 'No capital is committed and at risk yet. Registering an LLC or holding uncommitted cash does not count.',
      },
      futureNote: 'E-2 may become possible once you actually commit qualifying, at-risk capital to the business.',
      ...v,
    },
    {
      id: 'E2.lawful_funds',
      description: 'Funds come from a lawful source and are possessed/controlled by the investor',
      type: 'objective',
      sourceUrls: [E2_URL],
      expr: truthy('company.lawfulSourceOfFunds'),
      evidence: ['Bank statements', 'Source-of-funds documents'],
      ...v,
    },
    {
      id: 'E2.ownership_or_control',
      description: 'At least 50% ownership or actual operational control',
      type: 'objective',
      sourceUrls: [E2_URL],
      expr: or(gte('company.ownershipPercent', 50), truthy('company.operatingControl')),
      ...v,
    },
    {
      id: 'E2.substantial_investment',
      description: 'Investment is substantial relative to the total cost of the business (no fixed minimum)',
      type: 'qualitative',
      sourceUrls: [E2_URL],
      expr: and(gt('company.committedInvestmentUSD', 0), gt('company.totalBusinessCostUSD', 0)),
      requiresLegalReview: true,
      evidence: ['Business plan', 'Purchase/lease contracts', 'Expenditure records'],
      ...v,
    },
    {
      id: 'E2.non_marginal',
      description: 'Real, operating enterprise that is not marginal (capacity beyond supporting the investor\'s family)',
      type: 'qualitative',
      sourceUrls: [E2_URL],
      expr: and(truthy('company.bonaFideEnterprise'), truthy('company.nonMarginal')),
      requiresLegalReview: true,
      evidence: ['Payroll', 'Hiring forecast', 'Revenue evidence', '5-year business plan'],
      ...v,
    },
  ],
  nextSteps: ['Document committed funds and source of funds', 'Prepare business plan', 'Attorney review of substantiality and marginality'],
});

// ---------- E-2 employee ----------
export const E2_EMPLOYEE = defineClassification({
  id: 'E2_EMPLOYEE',
  name: 'E-2 Treaty Enterprise Employee',
  shortName: 'E-2 employee',
  family: 'nonimmigrant',
  goals: ['temporary_work'],
  summary: 'For employees of a qualifying E-2 enterprise who share its treaty nationality and are executives/supervisors or essential workers.',
  sponsor: 'The qualifying treaty enterprise.',
  duration: 'Generally up to 2 years, renewable.',
  sourceUrls: [E2_URL, E_DOS_URL, TREATY_URL],
  criteria: [
    {
      id: 'E2E.treaty_nationality',
      description: 'Citizen of an E-2 treaty country, same nationality as the enterprise',
      type: 'objective',
      sourceUrls: [TREATY_URL],
      expr: lookupAny('citizenships', 'treaty_countries', 'e2'),
      ...v,
    },
    {
      id: 'E2E.enterprise_nationality',
      description: 'Employer is at least 50% owned by nationals of that treaty country',
      type: 'objective',
      sourceUrls: [E2_URL],
      expr: gte('company.treatyOwnershipPercent', 50),
      ...v,
    },
    usJobOffer('E2E.job_offer', E2_URL),
    {
      id: 'E2E.role',
      description: 'Executive/supervisory role or essential skills for the enterprise',
      type: 'qualitative',
      sourceUrls: [E2_URL],
      expr: present('usOffer.occupation'),
      requiresLegalReview: true,
      ...v,
    },
  ],
  nextSteps: ['Confirm the enterprise\'s E-2 registration/nationality', 'Document essential skills or executive duties'],
});

// ---------- E-3 ----------
export const E3 = defineClassification({
  id: 'E3',
  name: 'E-3 Australian Specialty Occupation Worker',
  shortName: 'E-3',
  family: 'nonimmigrant',
  goals: ['temporary_work'],
  summary: 'For Australian citizens with a U.S. specialty-occupation job offer and a relevant bachelor\'s degree or equivalent.',
  sponsor: 'U.S. employer (certified LCA); initial consular cases generally need no approved I-129.',
  duration: 'Generally up to 2 years, renewable.',
  sourceUrls: [E_DOS_URL],
  criteria: [
    {
      id: 'E3.citizenship',
      description: 'Australian citizen',
      type: 'objective',
      sourceUrls: [E_DOS_URL],
      expr: anyOf('citizenships', ['AU']),
      reasons: { not_met: 'E-3 is only for Australian citizens.' },
      ...v,
    },
    usJobOffer('E3.job_offer', E_DOS_URL),
    {
      id: 'E3.specialty_occupation',
      description: 'Offered job is a specialty occupation',
      type: 'objective',
      sourceUrls: [E_DOS_URL],
      expr: truthy('usOffer.specialtyOccupation'),
      obtainable: true,
      ...v,
    },
    {
      id: 'E3.degree',
      description: 'Relevant U.S. bachelor\'s or higher, or foreign equivalent',
      type: 'objective',
      sourceUrls: [E_DOS_URL],
      expr: truthy('derived.hasBachelorOrHigher'),
      ...v,
    },
  ],
  nextSteps: ['Employer files LCA_URL', 'Apply at a U.S. consulate'],
});

// ---------- H-1B ----------
export const H1B = defineClassification({
  id: 'H1B',
  name: 'H-1B Specialty Occupation',
  shortName: 'H-1B',
  family: 'nonimmigrant',
  goals: ['temporary_work'],
  summary: 'For professionals in jobs that require at least a bachelor\'s degree in a specific field. Dual intent allowed.',
  sponsor: 'U.S. employer petition (I-129) with certified LCA; cap registration/selection unless cap-exempt.',
  duration: 'Generally up to 3 years initially, 6 years total (exceptions apply).',
  sourceUrls: [H1B_URL, H1B_CAP_URL, LCA_URL],
  criteria: [
    usJobOffer('H1B.employer_petition', H1B_URL),
    {
      id: 'H1B.specialty_occupation',
      description: 'Offered position requires a bachelor\'s or higher in a specific specialty',
      type: 'objective',
      sourceUrls: [H1B_URL],
      expr: truthy('usOffer.specialtyOccupation'),
      obtainable: true,
      ...v,
    },
    {
      id: 'H1B.degree',
      description: 'Holds a U.S. bachelor\'s or higher, or foreign equivalent',
      type: 'objective',
      sourceUrls: [H1B_URL],
      expr: truthy('derived.hasBachelorOrHigher'),
      reasons: { not_met: 'No bachelor\'s degree reported. A credential-equivalency route may still apply (see next criterion).' },
      ...v,
    },
    {
      id: 'H1B.degree_equivalency',
      description: 'Education/training/experience equivalency or required license',
      type: 'qualitative',
      sourceUrls: [H1B_URL],
      requiresLegalReview: true,
      reasons: { requires_review: 'Equivalency of education and experience needs a credential evaluation; no automatic years-for-degree substitution.' },
      ...v,
    },
    {
      id: 'H1B.cap',
      description: 'Cap-exempt employer, or selected in the H-1B cap registration',
      type: 'process',
      sourceUrls: [H1B_CAP_URL],
      expr: or(truthy('usOffer.capExempt')),
      reasons: { unknown: 'Unless the employer is cap-exempt, cap registration and selection are required (wage-weighted from FY2027).' },
      ...v,
    },
  ],
  // Cap status affects filing readiness, not professional eligibility.
  logic: { all: ['H1B.employer_petition', 'H1B.specialty_occupation', { any: ['H1B.degree', 'H1B.degree_equivalency'] }] },
  nextSteps: ['Find a U.S. employer willing to sponsor', 'Get a credential evaluation if your degree is foreign', 'Check the current cap season and fee/litigation status'],
});

// ---------- H-2A ----------
export const H2A = defineClassification({
  id: 'H2A',
  name: 'H-2A Temporary Agricultural Worker',
  shortName: 'H-2A',
  family: 'nonimmigrant',
  goals: ['temporary_work'],
  summary: 'For temporary or seasonal farm work. Since Jan 17, 2025 there is no USCIS designated-country requirement.',
  sponsor: 'U.S. employer with DOL temporary labor certification and I-129.',
  duration: 'Certified period; generally up to 3 years maximum.',
  sourceUrls: [H2A_URL, H2_RULE_URL],
  criteria: [
    usJobOffer('H2A.job_offer', H2A_URL),
    {
      id: 'H2A.temporary_agricultural',
      description: 'Offered job is temporary or seasonal agricultural work',
      type: 'objective',
      sourceUrls: [H2A_URL],
      expr: truthy('usOffer.temporaryOrSeasonalAgricultural'),
      obtainable: true,
      ...v,
    },
    {
      id: 'H2A.labor_certification',
      description: 'Employer has a DOL temporary labor certification',
      type: 'process',
      sourceUrls: [H2A_URL],
      expr: truthy('usOffer.laborCertificationObtained'),
      obtainable: true,
      ...v,
    },
    {
      id: 'H2A.meets_job_terms',
      description: 'Applicant meets the job\'s stated requirements',
      type: 'objective',
      sourceUrls: [H2A_URL],
      expr: truthy('usOffer.meetsJobRequirements'),
      ...v,
    },
  ],
  nextSteps: ['Confirm employer\'s labor certification', 'Check current visa/entry restrictions for your citizenship'],
});

// ---------- L-1A ----------
export const L1A = defineClassification({
  id: 'L1A',
  name: 'L-1A Intracompany Executive or Manager',
  shortName: 'L-1A',
  family: 'nonimmigrant',
  goals: ['temporary_work', 'business'],
  summary: 'For managers and executives transferring to a related U.S. company (including starting a new U.S. office).',
  sponsor: 'The qualifying U.S. entity files the petition.',
  duration: 'Up to 3 years initially (1 year for a new office); 7 years maximum.',
  sourceUrls: [L1A_URL, L_POLICY_URL],
  criteria: [
    qualifyingRelationship('L1.qualifying_relationship', L1A_URL),
    doingBusiness('L1.doing_business', L1A_URL),
    oneYearAbroad('L1.one_year_abroad', L1A_URL),
    {
      id: 'L1A.new_office_prior_capacity',
      description: 'New office: prior employment abroad was managerial or executive',
      type: 'objective',
      sourceUrls: [L_POLICY_URL],
      applicableIf: truthy('company.newOffice'),
      expr: truthy('derived.l1PriorManagerialExecutive'),
      ...v,
    },
    {
      id: 'L1A.us_role',
      description: 'U.S. role is primarily managerial or executive (title alone is not enough)',
      type: 'qualitative',
      sourceUrls: [L_POLICY_URL],
      expr: truthy('usOffer.managerialOrExecutiveRole'),
      requiresLegalReview: true,
      evidence: ['Detailed duty breakdown with % time', 'Organization chart', 'Subordinate job descriptions'],
      ...v,
    },
    {
      id: 'L1A.new_office_premises',
      description: 'New office: premises secured, funding and plan to support a managerial role within one year',
      type: 'qualitative',
      sourceUrls: [L_POLICY_URL],
      applicableIf: truthy('company.newOffice'),
      requiresLegalReview: true,
      evidence: ['Lease', 'Funding proof', 'Business plan'],
      ...v,
    },
  ],
  nextSteps: ['Document the corporate relationship', 'Collect exact employment dates abroad', 'Draft detailed U.S. duties'],
});

// ---------- L-1B ----------
export const L1B = defineClassification({
  id: 'L1B',
  name: 'L-1B Intracompany Specialized Knowledge',
  shortName: 'L-1B',
  family: 'nonimmigrant',
  goals: ['temporary_work'],
  summary: 'For employees with special knowledge of the company\'s products or processes transferring to a related U.S. company.',
  sponsor: 'The qualifying U.S. entity files the petition.',
  duration: 'Up to 3 years initially (1 year for a new office); 5 years maximum.',
  sourceUrls: [L1B_URL, L_POLICY_URL],
  criteria: [
    qualifyingRelationship('L1.qualifying_relationship', L1B_URL),
    doingBusiness('L1.doing_business', L1B_URL),
    oneYearAbroad('L1.one_year_abroad', L1B_URL),
    {
      id: 'L1B.specialized_knowledge',
      description: 'U.S. role requires special or advanced knowledge of the organization (not general industry expertise)',
      type: 'qualitative',
      sourceUrls: [L1B_URL],
      expr: truthy('usOffer.requiresSpecializedKnowledge'),
      requiresLegalReview: true,
      ...v,
    },
  ],
  nextSteps: ['Describe what knowledge is specific to your company', 'Collect exact employment dates abroad'],
});

// ---------- O-1A ----------
export const O1A = defineClassification({
  id: 'O1A',
  name: 'O-1A Extraordinary Ability (sciences, education, business, athletics)',
  shortName: 'O-1A',
  family: 'nonimmigrant',
  goals: ['temporary_work'],
  summary: 'For people with sustained national or international acclaim at the top of their field.',
  sponsor: 'U.S. employer or U.S. agent petition (a company you own may petition; no personal self-petition).',
  duration: 'Up to 3 years initially; extensions typically 1 year.',
  sourceUrls: [O1_URL, O_POLICY_URL],
  criteria: [
    {
      id: 'O1A.petitioner',
      description: 'U.S. employer or agent willing to petition',
      type: 'process',
      sourceUrls: [O1_URL],
      expr: truthy('usOffer.willingToPetition'),
      obtainable: true,
      ...v,
    },
    {
      id: 'O1A.evidence_threshold',
      description: 'Major internationally recognized award, OR evidence in at least 3 of 8 regulatory categories',
      type: 'objective',
      sourceUrls: [O_POLICY_URL],
      expr: or(truthy('derived.hasMajorAward'), gte('derived.o1aCriteriaCount', 3)),
      reasons: {
        met: 'Your reported evidence touches at least 3 distinct categories. This is a preliminary count, not a finding of acclaim.',
        not_met: 'Fewer than 3 distinct evidence categories reported and no major award.',
      },
      ...v,
    },
    {
      id: 'O1A.sustained_acclaim',
      description: 'Overall: sustained acclaim and among the small percentage at the top of the field',
      type: 'qualitative',
      sourceUrls: [O_POLICY_URL],
      requiresLegalReview: true,
      reasons: { requires_review: 'Meeting 3 categories is not enough on its own. The evidence as a whole must show sustained acclaim.' },
      ...v,
    },
  ],
  nextSteps: ['Map each achievement to one criterion', 'Collect independent evidence (press, judging invitations, citations)', 'Attorney review'],
});

// ---------- TN ----------
export const TN = defineClassification({
  id: 'TN',
  name: 'TN USMCA Professional',
  shortName: 'TN',
  family: 'nonimmigrant',
  goals: ['temporary_work'],
  summary: 'For Canadian and Mexican citizens in a listed USMCA profession with prearranged U.S. employment.',
  sponsor: 'Prearranged U.S. employer (self-employment not allowed).',
  duration: 'Up to 3 years per admission/extension.',
  sourceUrls: [TN_URL],
  criteria: [
    {
      id: 'TN.citizenship',
      description: 'Canadian or Mexican citizen (permanent residence is not enough)',
      type: 'objective',
      sourceUrls: [TN_URL],
      expr: anyOf('citizenships', ['CA', 'MX']),
      reasons: { not_met: 'TN requires Canadian or Mexican citizenship. Residence alone does not qualify.' },
      ...v,
    },
    usJobOffer('TN.prearranged_employment', TN_URL),
    {
      id: 'TN.listed_profession',
      description: 'Actual duties and credentials match a listed USMCA profession',
      type: 'qualitative',
      sourceUrls: [TN_URL],
      expr: present('usOffer.tnProfessionCategory'),
      requiresLegalReview: true,
      reasons: {
        unknown: 'We need to know which USMCA profession your job maps to. Not every job title (e.g. "software developer") is listed.',
      },
      ...v,
    },
  ],
  nextSteps: ['Map your duties to a USMCA profession', 'Gather degree/license for that profession'],
});

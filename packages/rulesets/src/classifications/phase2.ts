import { and, anyOf, defineClassification, eq, gte, lookupAny, present, truthy, VERIFIED } from '../dsl';

const v = { lastVerifiedAt: VERIFIED };

const TEMP_DIR = 'https://www.uscis.gov/working-united-states/temporary-workers/temporary-nonimmigrant-workers';
const LCA_URL = 'https://flag.dol.gov/programs/LCA';
const TREATY_URL = 'https://travel.state.gov/content/travel/en/us-visas/visa-information-resources/fees/treaty.html';
const E1_URL = 'https://www.uscis.gov/working-in-the-united-states/temporary-workers/e-1-treaty-traders';
const E_DOS_URL = 'https://travel.state.gov/content/travel/en/us-visas/employment/treaty-trader-investor-visa-e.html';
const EB1_URL = 'https://www.uscis.gov/working-in-the-united-states/permanent-workers/employment-based-immigration-first-preference-eb-1';
const BULLETIN = 'https://travel.state.gov/content/travel/en/legal/visa-law0/visa-bulletin.html';
const I765 = 'https://www.uscis.gov/i-765';

// ---------- H-1B1 ----------
export const H1B1 = defineClassification({
  id: 'H1B1',
  name: 'H-1B1 Free Trade Specialty Occupation (Chile / Singapore)',
  shortName: 'H-1B1',
  family: 'nonimmigrant',
  goals: ['temporary_work'],
  summary: 'Specialty-occupation work visa for Chilean and Singaporean citizens, with separate reserved numbers.',
  sponsor: 'U.S. employer with a certified LCA; temporary intent required.',
  duration: 'Generally 1-year admissions, renewable.',
  sourceUrls: [TEMP_DIR, LCA_URL],
  criteria: [
    {
      id: 'H1B1.citizenship',
      description: 'Citizen of Chile or Singapore',
      type: 'objective',
      sourceUrls: [TEMP_DIR],
      expr: anyOf('citizenships', ['CL', 'SG']),
      reasons: { not_met: 'H-1B1 is only for citizens of Chile or Singapore.' },
      ...v,
    },
    {
      id: 'H1B1.job_offer',
      description: 'U.S. specialty-occupation job offer from a participating employer',
      type: 'process',
      sourceUrls: [TEMP_DIR],
      expr: and(truthy('hasUSJobOffer'), truthy('usOffer.willingToPetition'), truthy('usOffer.specialtyOccupation')),
      obtainable: true,
      ...v,
    },
    {
      id: 'H1B1.degree',
      description: 'Relevant bachelor\'s or higher, or equivalent',
      type: 'objective',
      sourceUrls: [TEMP_DIR],
      expr: truthy('derived.hasBachelorOrHigher'),
      ...v,
    },
  ],
  nextSteps: ['Employer obtains a certified LCA', 'Apply at a U.S. consulate showing temporary intent'],
});

// ---------- E-1 employee ----------
export const E1_EMPLOYEE = defineClassification({
  id: 'E1_EMPLOYEE',
  name: 'E-1 Treaty Trader Employee',
  shortName: 'E-1 employee',
  family: 'nonimmigrant',
  goals: ['temporary_work'],
  summary: 'For employees of a qualifying E-1 trading enterprise who share its treaty nationality and are executives/supervisors or essential workers.',
  sponsor: 'The qualifying treaty trading enterprise.',
  duration: 'Generally up to 2 years, renewable.',
  sourceUrls: [E1_URL, E_DOS_URL, TREATY_URL],
  criteria: [
    {
      id: 'E1E.treaty_nationality',
      description: 'Citizen of an E-1 treaty country, same nationality as the enterprise',
      type: 'objective',
      sourceUrls: [TREATY_URL],
      expr: lookupAny('citizenships', 'treaty_countries', 'e1'),
      ...v,
    },
    {
      id: 'E1E.enterprise_nationality',
      description: 'Employer is at least 50% owned by nationals of that treaty country',
      type: 'objective',
      sourceUrls: [E1_URL],
      expr: gte('company.treatyOwnershipPercent', 50),
      ...v,
    },
    {
      id: 'E1E.job_offer',
      description: 'Job offer from the treaty enterprise',
      type: 'process',
      sourceUrls: [E1_URL],
      expr: and(truthy('hasUSJobOffer'), truthy('usOffer.willingToPetition')),
      obtainable: true,
      ...v,
    },
    {
      id: 'E1E.role',
      description: 'Executive/supervisory role or essential skills for the enterprise',
      type: 'qualitative',
      sourceUrls: [E1_URL],
      expr: present('usOffer.occupation'),
      requiresLegalReview: true,
      ...v,
    },
  ],
  nextSteps: ['Confirm the enterprise qualifies as an E-1 trader', 'Document essential skills or executive duties'],
});

// ---------- EB-1B ----------
export const EB1B = defineClassification({
  id: 'EB1B',
  name: 'EB-1B Outstanding Professor or Researcher (Green Card)',
  shortName: 'EB-1B',
  family: 'immigrant',
  goals: ['permanent_residence'],
  summary: 'Green Card for internationally recognized researchers and professors with a permanent research or tenure-track offer. No PERM.',
  sponsor: 'U.S. university or qualifying research employer files I-140.',
  duration: 'Permanent residence after visa number.',
  sourceUrls: [EB1_URL, BULLETIN],
  visaBulletinCategory: 'EB1',
  criteria: [
    {
      id: 'EB1B.experience',
      description: 'At least 3 years of teaching or research experience in the academic field',
      type: 'objective',
      sourceUrls: [EB1_URL],
      expr: gte('derived.experienceMonths36', 36),
      reasons: { unknown: 'Need dates and relevance of research/teaching roles. Experience during a degree has special rules.' },
      ...v,
    },
    {
      id: 'EB1B.evidence_threshold',
      description: 'Evidence in at least 2 of 6 categories (prizes, memberships, published material about the work, judging, original research, scholarly authorship)',
      type: 'objective',
      sourceUrls: [EB1_URL],
      expr: gte('derived.eb1bCriteriaCount', 2),
      ...v,
    },
    {
      id: 'EB1B.permanent_offer',
      description: 'Permanent research position or tenure/tenure-track offer from a qualifying employer',
      type: 'process',
      sourceUrls: [EB1_URL],
      expr: and(truthy('hasUSJobOffer'), truthy('usOffer.permanent'), truthy('usOffer.willingToPetition')),
      obtainable: true,
      reasons: { not_met: 'EB-1B needs a permanent research or tenure-track offer; a private employer needs 3+ full-time researchers.' },
      ...v,
    },
    {
      id: 'EB1B.international_recognition',
      description: 'Overall: internationally recognized as outstanding in the academic field',
      type: 'qualitative',
      sourceUrls: [EB1_URL],
      requiresLegalReview: true,
      ...v,
    },
  ],
  nextSteps: ['Collect citation and peer-review records', 'Confirm the offer is permanent or tenure-track', 'Check the Visa Bulletin'],
});

// ---------- Dependent spouse work authorization ----------
export const L2_SPOUSE_WORK = defineClassification({
  id: 'L2_SPOUSE_WORK',
  name: 'L-2 Spouse Employment Authorization',
  shortName: 'L-2 spouse',
  family: 'work_authorization',
  goals: ['dependent_work'],
  summary: 'Spouses of L-1 workers are generally employment authorized incident to valid L-2 status. Children are not.',
  sponsor: 'None; derived from the L-1 principal.',
  duration: 'Tied to L-2 status and I-94.',
  sourceUrls: [TEMP_DIR, I765],
  criteria: [
    {
      id: 'L2.principal',
      description: 'Principal holds L-1A or L-1B',
      type: 'objective',
      sourceUrls: [TEMP_DIR],
      expr: anyOf('dependent.principalClassification', ['L-1A', 'L-1B', 'L-1']),
      ...v,
    },
    {
      id: 'L2.spouse',
      description: 'Applicant is the spouse (L-2 children cannot work based on L-2)',
      type: 'objective',
      sourceUrls: [TEMP_DIR],
      expr: eq('dependent.relationship', 'spouse'),
      reasons: { not_met: 'L-2 children are not employment authorized based on L-2 status.' },
      ...v,
    },
  ],
  nextSteps: ['Confirm your I-94 shows the spouse annotation (e.g. L-2S)', 'Keep the principal\'s status valid'],
});

export const E_SPOUSE_WORK = defineClassification({
  id: 'E_SPOUSE_WORK',
  name: 'E-1/E-2/E-3 Spouse Employment Authorization',
  shortName: 'E spouse',
  family: 'work_authorization',
  goals: ['dependent_work'],
  summary: 'Spouses of E-1, E-2 and E-3 principals are generally employment authorized incident to valid status. Children are not.',
  sponsor: 'None; derived from the E principal.',
  duration: 'Tied to dependent E status and I-94.',
  sourceUrls: [TEMP_DIR, E_DOS_URL],
  criteria: [
    {
      id: 'ESP.principal',
      description: 'Principal holds E-1, E-2 or E-3',
      type: 'objective',
      sourceUrls: [TEMP_DIR],
      expr: anyOf('dependent.principalClassification', ['E-1', 'E-2', 'E-3']),
      ...v,
    },
    {
      id: 'ESP.spouse',
      description: 'Applicant is the spouse (children cannot work based on dependent E status)',
      type: 'objective',
      sourceUrls: [TEMP_DIR],
      expr: eq('dependent.relationship', 'spouse'),
      reasons: { not_met: 'Children are not employment authorized based on dependent E status.' },
      ...v,
    },
  ],
  nextSteps: ['Confirm your I-94 shows the spouse annotation (e.g. E-2S)', 'A derivative spouse need not always share treaty nationality — verify'],
});

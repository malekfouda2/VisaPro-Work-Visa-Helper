import type { CriterionInput } from '@visapath/schema';
import { and, defineClassification, gte, gteParam, or, present, truthy, VERIFIED } from '../dsl';

const EB1 = 'https://www.uscis.gov/working-in-the-united-states/permanent-workers/employment-based-immigration-first-preference-eb-1';
const EB1A_POLICY = 'https://www.uscis.gov/policy-manual/volume-6-part-f-chapter-2';
const EB2 = 'https://www.uscis.gov/working-in-the-united-states/permanent-workers/employment-based-immigration-second-preference-eb-2';
const EB2_POLICY = 'https://www.uscis.gov/policy-manual/volume-6-part-f-chapter-5';
const EB3 = 'https://www.uscis.gov/working-united-states/permanent-workers/employment-based-immigration-third-preference-eb-3';
const PERM = 'https://flag.dol.gov/programs/perm';
const EB5 = 'https://www.uscis.gov/eb-5';
const EB5_POLICY = 'https://www.uscis.gov/policy-manual/volume-6-part-g-chapter-2';
const BULLETIN = 'https://travel.state.gov/content/travel/en/legal/visa-law0/visa-bulletin.html';

const v = { lastVerifiedAt: VERIFIED };
const GC_STEPS = ['Check the Visa Bulletin for your chargeability country', 'Plan consular processing or adjustment of status'];

const permJobOffer = (id: string, src: string): CriterionInput => ({
  id,
  description: 'Permanent, full-time U.S. job offer with employer petition and approved PERM labor certification',
  type: 'process',
  sourceUrls: [src, PERM],
  expr: and(truthy('hasUSJobOffer'), truthy('usOffer.permanent'), truthy('usOffer.willingToPetition')),
  obtainable: true,
  reasons: { not_met: 'This category needs a permanent U.S. job offer and an employer who will complete PERM and file the I-140.' },
  ...v,
});

// ---------- EB-1A ----------
export const EB1A = defineClassification({
  id: 'EB1A',
  name: 'EB-1A Extraordinary Ability (Green Card)',
  shortName: 'EB-1A',
  family: 'immigrant',
  goals: ['permanent_residence'],
  summary: 'Self-petition for people at the very top of their field. No job offer or PERM needed.',
  sponsor: 'Self-petition allowed (I-140).',
  duration: 'Permanent residence after visa number + consular processing/adjustment.',
  sourceUrls: [EB1, EB1A_POLICY, BULLETIN],
  visaBulletinCategory: 'EB1',
  criteria: [
    {
      id: 'EB1A.evidence_threshold',
      description: 'One-time major international achievement, OR evidence in at least 3 of 10 categories',
      type: 'objective',
      sourceUrls: [EB1A_POLICY],
      expr: or(truthy('derived.hasMajorAward'), gte('derived.eb1aCriteriaCount', 3)),
      ...v,
    },
    {
      id: 'EB1A.final_merits',
      description: 'Final merits: sustained acclaim, top of field, will continue work, substantial prospective benefit',
      type: 'qualitative',
      sourceUrls: [EB1A_POLICY],
      requiresLegalReview: true,
      reasons: { requires_review: 'After the count, USCIS weighs all evidence together. An O-1 approval does not establish EB-1A.' },
      ...v,
    },
  ],
  nextSteps: ['Map evidence to criteria', 'Attorney final-merits review', ...GC_STEPS],
});

// ---------- EB-1C ----------
export const EB1C = defineClassification({
  id: 'EB1C',
  name: 'EB-1C Multinational Manager or Executive (Green Card)',
  shortName: 'EB-1C',
  family: 'immigrant',
  goals: ['permanent_residence'],
  summary: 'Green Card for managers/executives of multinational companies. No PERM; prior L-1A not required.',
  sponsor: 'Qualifying U.S. employer files I-140.',
  duration: 'Permanent residence after visa number.',
  sourceUrls: [EB1, BULLETIN],
  visaBulletinCategory: 'EB1',
  criteria: [
    {
      id: 'EB1C.us_employer_one_year',
      description: 'U.S. employer has been doing business for at least one year',
      type: 'objective',
      sourceUrls: [EB1],
      expr: gte('company.usOperatingHistoryMonths', 12),
      ...v,
    },
    {
      id: 'EB1C.qualifying_relationship',
      description: 'Qualifying relationship between U.S. and foreign entity',
      type: 'objective',
      sourceUrls: [EB1],
      expr: truthy('company.qualifyingRelationship'),
      ...v,
    },
    {
      id: 'EB1C.one_year_abroad_mgr',
      description: 'At least 1 year of managerial/executive employment abroad within the applicable 3-year window',
      type: 'objective',
      sourceUrls: [EB1],
      expr: gte('derived.eb1cContinuousMonths', 12),
      reasons: { unknown: 'Need exact dates and capacity of employment abroad. A different lookback applies if already working for the U.S. employer.' },
      ...v,
    },
    {
      id: 'EB1C.petition',
      description: 'U.S. employer willing to file I-140',
      type: 'process',
      sourceUrls: [EB1],
      expr: truthy('usOffer.willingToPetition'),
      obtainable: true,
      ...v,
    },
    {
      id: 'EB1C.us_role',
      description: 'U.S. role is primarily managerial or executive',
      type: 'qualitative',
      sourceUrls: [EB1],
      expr: truthy('usOffer.managerialOrExecutiveRole'),
      requiresLegalReview: true,
      ...v,
    },
  ],
  nextSteps: ['Document corporate relationship and org charts', ...GC_STEPS],
});

// ---------- EB-2 ----------
const eb2AdvancedDegree: CriterionInput = {
  id: 'EB2.advanced_degree',
  description: 'Advanced degree (or foreign equivalent), OR bachelor\'s + 5 years progressive post-bachelor experience in the specialty',
  type: 'objective',
  sourceUrls: [EB2, EB2_POLICY],
  expr: or(
    truthy('derived.hasAdvancedDegree'),
    and(truthy('derived.hasBachelorOrHigher'), gte('derived.postBachelorProgressiveMonths60', 60)),
  ),
  reasons: {
    met: 'Reported education/experience fits the advanced-degree branch (verify relevance to the field).',
    not_met: 'No advanced degree, and under 5 years of progressive experience after the bachelor\'s. Total work years do not count. The exceptional-ability branch is evaluated separately.',
  },
  ...v,
};

const eb2Exceptional: CriterionInput = {
  id: 'EB2.exceptional_ability',
  description: 'Exceptional ability: at least 3 of 6 criteria plus overall expertise significantly above ordinary',
  type: 'qualitative',
  sourceUrls: [EB2, EB2_POLICY],
  expr: gte('derived.eb2ExceptionalCount', 3),
  requiresLegalReview: true,
  ...v,
};

export const EB2_CLS = defineClassification({
  id: 'EB2',
  name: 'EB-2 Advanced Degree / Exceptional Ability (employer-sponsored)',
  shortName: 'EB-2',
  family: 'immigrant',
  goals: ['permanent_residence'],
  summary: 'Green Card for advanced-degree professionals or people of exceptional ability, usually with employer sponsorship and PERM.',
  sponsor: 'U.S. employer: PERM labor certification + I-140.',
  duration: 'Permanent residence after visa number.',
  sourceUrls: [EB2, EB2_POLICY, BULLETIN],
  visaBulletinCategory: 'EB2',
  criteria: [
    eb2AdvancedDegree,
    eb2Exceptional,
    permJobOffer('EB2.job_offer_perm', EB2),
    {
      id: 'EB2.job_requires_advanced',
      description: 'The job itself requires an advanced degree or equivalent',
      type: 'objective',
      sourceUrls: [EB2],
      expr: truthy('usOffer.requiresAdvancedDegree'),
      obtainable: true,
      ...v,
    },
  ],
  logic: { all: [{ any: ['EB2.advanced_degree', 'EB2.exceptional_ability'] }, 'EB2.job_offer_perm', 'EB2.job_requires_advanced'] },
  nextSteps: ['Find an employer willing to start PERM', ...GC_STEPS],
});

export const EB2_NIW = defineClassification({
  id: 'EB2_NIW',
  name: 'EB-2 National Interest Waiver (NIW)',
  shortName: 'EB-2 NIW',
  family: 'immigrant',
  goals: ['permanent_residence'],
  summary: 'Self-petition Green Card if your specific proposed work has national importance and you are well positioned to advance it.',
  sponsor: 'Self-petition or employer (I-140); no job offer or PERM if the waiver is granted.',
  duration: 'Permanent residence after visa number.',
  sourceUrls: [EB2, EB2_POLICY, BULLETIN],
  visaBulletinCategory: 'EB2',
  criteria: [
    eb2AdvancedDegree,
    eb2Exceptional,
    {
      id: 'NIW.merit_and_national_importance',
      description: 'Dhanasar prong 1: proposed endeavor has substantial merit and national importance (specific impact, not just the industry)',
      type: 'qualitative',
      sourceUrls: [EB2_POLICY],
      expr: present('proposedEndeavor.description'),
      requiresLegalReview: true,
      reasons: { requires_review: 'Evidence must show the specific endeavor\'s broader impact. Working in AI or software alone is not enough.' },
      ...v,
    },
    {
      id: 'NIW.well_positioned',
      description: 'Dhanasar prong 2: well positioned to advance the endeavor',
      type: 'qualitative',
      sourceUrls: [EB2_POLICY],
      expr: present('proposedEndeavor.description'),
      requiresLegalReview: true,
      ...v,
    },
    {
      id: 'NIW.balance',
      description: 'Dhanasar prong 3: on balance, waiving the job offer and labor certification benefits the U.S.',
      type: 'qualitative',
      sourceUrls: [EB2_POLICY],
      expr: present('proposedEndeavor.description'),
      requiresLegalReview: true,
      ...v,
    },
  ],
  logic: {
    all: [
      { any: ['EB2.advanced_degree', 'EB2.exceptional_ability'] },
      'NIW.merit_and_national_importance',
      'NIW.well_positioned',
      'NIW.balance',
    ],
  },
  nextSteps: ['Write a specific proposed-endeavor statement', 'Collect impact evidence and recommendation letters', ...GC_STEPS],
});

// ---------- EB-3 ----------
export const EB3_PROFESSIONAL = defineClassification({
  id: 'EB3_PROFESSIONAL',
  name: 'EB-3 Professional',
  shortName: 'EB-3 Professional',
  family: 'immigrant',
  goals: ['permanent_residence'],
  summary: 'Green Card for bachelor\'s-degree professionals with a permanent U.S. job offer.',
  sponsor: 'U.S. employer: PERM + I-140.',
  duration: 'Permanent residence after visa number.',
  sourceUrls: [EB3, PERM, BULLETIN],
  visaBulletinCategory: 'EB3',
  criteria: [
    {
      id: 'EB3P.degree',
      description: 'U.S. bachelor\'s or single foreign equivalent degree (experience cannot substitute)',
      type: 'objective',
      sourceUrls: [EB3],
      expr: truthy('derived.hasBachelorOrHigher'),
      ...v,
    },
    permJobOffer('EB3P.job_offer_perm', EB3),
    {
      id: 'EB3P.job_requires_degree',
      description: 'Job normally requires at least a bachelor\'s degree',
      type: 'objective',
      sourceUrls: [EB3],
      expr: truthy('usOffer.requiresDegree'),
      obtainable: true,
      ...v,
    },
  ],
  nextSteps: ['Find an employer willing to start PERM', ...GC_STEPS],
});

export const EB3_SKILLED = defineClassification({
  id: 'EB3_SKILLED',
  name: 'EB-3 Skilled Worker',
  shortName: 'EB-3 Skilled',
  family: 'immigrant',
  goals: ['permanent_residence'],
  summary: 'Green Card for jobs that need at least 2 years of training or experience.',
  sponsor: 'U.S. employer: PERM + I-140.',
  duration: 'Permanent residence after visa number.',
  sourceUrls: [EB3, PERM, BULLETIN],
  visaBulletinCategory: 'EB3',
  criteria: [
    {
      id: 'EB3S.experience',
      description: 'At least 2 years of qualifying training or experience (relevant postsecondary education may count)',
      type: 'objective',
      sourceUrls: [EB3],
      expr: gte('derived.experienceMonths24', 24),
      ...v,
    },
    permJobOffer('EB3S.job_offer_perm', EB3),
    {
      id: 'EB3S.job_requires_two_years',
      description: 'Permanent, non-seasonal job requiring at least 2 years of training/experience',
      type: 'objective',
      sourceUrls: [EB3],
      expr: gte('usOffer.requiredExperienceMonths', 24),
      obtainable: true,
      ...v,
    },
  ],
  nextSteps: ['Find an employer willing to start PERM', ...GC_STEPS],
});

export const EB3_OTHER = defineClassification({
  id: 'EB3_OTHER',
  name: 'EB-3 Other Worker',
  shortName: 'EB-3 Other',
  family: 'immigrant',
  goals: ['permanent_residence'],
  summary: 'Green Card for permanent jobs needing less than 2 years of training or experience.',
  sponsor: 'U.S. employer: PERM + I-140.',
  duration: 'Permanent residence after visa number (often longer waits).',
  sourceUrls: [EB3, PERM, BULLETIN],
  visaBulletinCategory: 'EB3',
  criteria: [
    permJobOffer('EB3O.job_offer_perm', EB3),
    {
      id: 'EB3O.meets_requirements',
      description: 'Able to perform the job as required',
      type: 'objective',
      sourceUrls: [EB3],
      expr: truthy('usOffer.meetsJobRequirements'),
      ...v,
    },
  ],
  nextSteps: ['Find an employer willing to start PERM', ...GC_STEPS],
});

// ---------- EB-5 ----------
export const EB5_CLS = defineClassification({
  id: 'EB5',
  name: 'EB-5 Immigrant Investor',
  shortName: 'EB-5',
  family: 'immigrant',
  goals: ['permanent_residence', 'business'],
  summary: 'Green Card through at-risk investment in a new commercial enterprise that creates 10+ U.S. jobs.',
  sponsor: 'Self-petition (I-526 direct / I-526E regional center).',
  duration: 'Conditional residence for 2 years, then I-829 to remove conditions.',
  sourceUrls: [EB5, EB5_POLICY, BULLETIN],
  visaBulletinCategory: 'EB5',
  criteria: [
    {
      id: 'EB5.investment_amount',
      description: 'Investment meets the minimum for the filing date (standard, or reduced for a qualifying TEA/infrastructure project)',
      type: 'objective',
      sourceUrls: [EB5_POLICY],
      expr: or(
        and(truthy('company.qualifyingTargetedAreaOrInfrastructure'), gteParam('company.committedInvestmentUSD', 'eb5_thresholds', 'reduced')),
        gteParam('company.committedInvestmentUSD', 'eb5_thresholds', 'standard'),
      ),
      reasons: {
        not_met: 'Committed investment is below the minimum for this project type and filing date.',
        unknown: 'Either the investment/project facts are missing, or the threshold for your filing date must be verified (amounts adjust on Jan 1, 2027).',
      },
      ...v,
    },
    {
      id: 'EB5.at_risk',
      description: 'Capital is genuinely at risk (not a guaranteed or refundable deposit)',
      type: 'objective',
      sourceUrls: [EB5_POLICY],
      expr: truthy('company.atRisk'),
      ...v,
    },
    {
      id: 'EB5.lawful_source',
      description: 'Lawful source of funds, traced',
      type: 'qualitative',
      sourceUrls: [EB5_POLICY],
      expr: truthy('company.lawfulSourceOfFunds'),
      requiresLegalReview: true,
      ...v,
    },
    {
      id: 'EB5.job_creation',
      description: 'At least 10 qualifying full-time jobs per investor',
      type: 'objective',
      sourceUrls: [EB5_POLICY],
      expr: gte('company.plannedQualifyingJobs', 10),
      ...v,
    },
  ],
  nextSteps: ['Engage securities and immigration counsel', 'Trace source of funds', ...GC_STEPS],
});

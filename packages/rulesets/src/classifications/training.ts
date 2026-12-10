import { and, anyOf, defineClassification, eq, gte, gteParam, gt, lte, or, truthy, VERIFIED } from '../dsl';

const J1_TRAINEE = 'https://j1visa.state.gov/programs/trainee/';
const CFR_62 = 'https://www.ecfr.gov/current/title-22/chapter-I/subchapter-G/part-62';
const OPT = 'https://www.uscis.gov/opt';
const STEM_OPT = 'https://www.uscis.gov/working-united-states/students-and-exchange-visitors/students-and-employment/stem-opt';
const STUDENT_EMP = 'https://www.uscis.gov/working-in-the-united-states/students-and-exchange-visitors/students-and-employment';
const I765 = 'https://www.uscis.gov/i-765';
const TEMP_DIR = 'https://www.uscis.gov/working-united-states/temporary-workers/temporary-nonimmigrant-workers';
const IER = 'https://www.uscis.gov/working-in-the-united-states/international-entrepreneur-parole';
const IER_POLICY = 'https://www.uscis.gov/policy-manual/volume-3-part-g-chapter-2';
const CFR_212_19 = 'https://www.ecfr.gov/current/title-8/section-212.19';

const v = { lastVerifiedAt: VERIFIED };

export const J1_TRAINEE_CLS = defineClassification({
  id: 'J1_TRAINEE',
  name: 'J-1 Exchange Visitor — Trainee',
  shortName: 'J-1 Trainee',
  family: 'nonimmigrant',
  goals: ['training', 'temporary_work'],
  summary: 'Structured training in your field through a State Department-designated sponsor. Not an ordinary work visa.',
  sponsor: 'DOS-designated J-1 sponsor (DS-2019) plus a host organization with a DS-7002 training plan.',
  duration: 'Up to 18 months (shorter in some fields). Check the two-year home residence rule (212(e)) separately.',
  sourceUrls: [J1_TRAINEE, CFR_62],
  criteria: [
    {
      id: 'J1T.credentials',
      description: 'Foreign postsecondary degree/certificate + 1 year related experience abroad, OR 5 years related experience abroad',
      type: 'objective',
      sourceUrls: [J1_TRAINEE],
      expr: or(
        and(truthy('derived.hasForeignPostsecondary'), gte('derived.outsideUSRelatedMonths12', 12)),
        gte('derived.outsideUSRelatedMonths60', 60),
      ),
      ...v,
    },
    {
      id: 'J1T.sponsor',
      description: 'Accepted by a DOS-designated sponsor',
      type: 'process',
      sourceUrls: [J1_TRAINEE],
      expr: truthy('program.sponsorDesignated'),
      obtainable: true,
      ...v,
    },
    {
      id: 'J1T.training_plan',
      description: 'Structured training plan (DS-7002) with a host; not ordinary staffing',
      type: 'process',
      sourceUrls: [J1_TRAINEE, CFR_62],
      expr: truthy('program.trainingPlan'),
      obtainable: true,
      ...v,
    },
  ],
  nextSteps: ['Find a designated sponsor and host organization', 'Check whether 212(e) would apply'],
});

export const F1_OPT = defineClassification({
  id: 'F1_OPT',
  name: 'F-1 Optional Practical Training (OPT)',
  shortName: 'F-1 OPT',
  family: 'work_authorization',
  goals: ['study', 'temporary_work'],
  summary: 'Up to 12 months of work directly related to your major, per education level, for F-1 students.',
  sponsor: 'No employer petition; DSO recommendation and USCIS EAD (I-765) required before work.',
  duration: 'Generally up to 12 months per eligible education level.',
  sourceUrls: [OPT, STUDENT_EMP],
  criteria: [
    {
      id: 'F1.status',
      description: 'Currently in F-1 status',
      type: 'objective',
      sourceUrls: [STUDENT_EMP],
      expr: anyOf('currentUSStatus', ['F-1']),
      ...v,
    },
    {
      id: 'F1.enrolled',
      description: 'Enrolled at an SEVP-certified school (or recently completed)',
      type: 'objective',
      sourceUrls: [STUDENT_EMP],
      expr: or(truthy('program.studentEnrolled'), truthy('program.schoolAuthorized')),
      ...v,
    },
    {
      id: 'F1.opt_remaining',
      description: 'OPT time remains at this level (12+ months full-time CPT removes post-completion OPT)',
      type: 'qualitative',
      sourceUrls: [STUDENT_EMP],
      reasons: { requires_review: 'Your DSO confirms remaining OPT time and prior CPT use.' },
      ...v,
    },
  ],
  nextSteps: ['Ask your DSO for an OPT recommendation', 'File I-765 within the allowed window', 'Do not start work before the EAD start date'],
});

export const F1_STEM_OPT = defineClassification({
  id: 'F1_STEM_OPT',
  name: 'F-1 STEM OPT Extension (24 months)',
  shortName: 'STEM OPT',
  family: 'work_authorization',
  goals: ['study', 'temporary_work'],
  summary: 'An extra 24 months of OPT for graduates of qualifying U.S. STEM degrees working for E-Verify employers.',
  sponsor: 'E-Verify employer with a Form I-983 training plan; USCIS EAD.',
  duration: '24 months.',
  sourceUrls: [STEM_OPT],
  criteria: [
    {
      id: 'STEM.f1_status',
      description: 'In F-1 status (on OPT)',
      type: 'objective',
      sourceUrls: [STEM_OPT],
      expr: anyOf('currentUSStatus', ['F-1']),
      ...v,
    },
    {
      id: 'STEM.us_stem_degree',
      description: 'Qualifying STEM degree from an accredited, SEVP-certified U.S. school',
      type: 'objective',
      sourceUrls: [STEM_OPT],
      expr: truthy('derived.hasUSStemDegree'),
      reasons: { not_met: 'STEM OPT requires a qualifying U.S. STEM degree. A foreign STEM degree or a STEM job is not enough.' },
      ...v,
    },
    {
      id: 'STEM.e_verify_employer',
      description: 'Employer is enrolled in E-Verify and signs Form I-983',
      type: 'process',
      sourceUrls: [STEM_OPT],
      expr: truthy('usOffer.eVerifyEmployer'),
      obtainable: true,
      ...v,
    },
  ],
  nextSteps: ['Confirm your degree CIP code is on the DHS STEM list', 'Complete Form I-983 with your employer'],
});

export const H4_EAD = defineClassification({
  id: 'H4_EAD',
  name: 'H-4 Spouse Employment Authorization (EAD)',
  shortName: 'H-4 EAD',
  family: 'work_authorization',
  goals: ['dependent_work'],
  summary: 'Certain H-4 spouses of H-1B workers may apply for work permission.',
  sponsor: 'No employer; spouse files I-765.',
  duration: 'Tied to H-4 status.',
  sourceUrls: [TEMP_DIR, I765],
  criteria: [
    {
      id: 'H4.relationship',
      description: 'Spouse of an H-1B principal',
      type: 'objective',
      sourceUrls: [TEMP_DIR],
      expr: and(eq('dependent.principalClassification', 'H-1B'), eq('dependent.relationship', 'spouse')),
      reasons: { not_met: 'H-4 EAD is only for spouses of H-1B workers (not H-4 children).' },
      ...v,
    },
    {
      id: 'H4.basis',
      description: 'H-1B spouse has an approved I-140, or AC21 extension beyond 6 years',
      type: 'objective',
      sourceUrls: [I765],
      expr: or(truthy('dependent.principalI140Approved'), truthy('dependent.principalAC21Extension')),
      reasons: { not_met: 'Your spouse needs an approved I-140 or a qualifying AC21 extension first.' },
      futureNote: 'This may become available once your spouse\'s I-140 is approved.',
      ...v,
    },
  ],
  nextSteps: ['Confirm I-140 approval notice', 'File I-765 with category (c)(26)'],
});

export const IER_PAROLE = defineClassification({
  id: 'IER',
  name: 'International Entrepreneur Parole (not a visa)',
  shortName: 'IER parole',
  family: 'parole',
  goals: ['business'],
  summary: 'Discretionary parole for founders of high-growth U.S. startups with significant qualified funding.',
  sponsor: 'Self-filed (I-941); up to 3 entrepreneurs per startup.',
  duration: 'Up to 30 months initially; one possible re-parole up to 30 more months (different criteria).',
  sourceUrls: [IER, IER_POLICY, CFR_212_19],
  criteria: [
    {
      id: 'IER.ownership',
      description: 'At least 10% ownership at initial adjudication',
      type: 'objective',
      sourceUrls: [CFR_212_19],
      expr: gte('startup.ownershipPercent', 10),
      ...v,
    },
    {
      id: 'IER.central_role',
      description: 'Central and active role in operations',
      type: 'objective',
      sourceUrls: [CFR_212_19],
      expr: truthy('startup.activeCentralRole'),
      ...v,
    },
    {
      id: 'IER.startup_age',
      description: 'Startup formed within the 5 years before application',
      type: 'objective',
      sourceUrls: [CFR_212_19],
      expr: lte('derived.startupAgeMonths', 60),
      ...v,
    },
    {
      id: 'IER.qualified_funding',
      description: 'Qualified investment ≥ threshold from qualified investors OR qualifying government grants ≥ threshold (within 18 months)',
      type: 'objective',
      sourceUrls: [IER, CFR_212_19],
      expr: or(
        gteParam('startup.qualifiedInvestmentUSD', 'ier_thresholds', 'investment'),
        gteParam('startup.qualifiedGovernmentFundingUSD', 'ier_thresholds', 'grants'),
      ),
      reasons: {
        not_met: 'Qualifying external funding is below the thresholds. Founder or family money does not count as qualified investment.',
      },
      ...v,
    },
    {
      id: 'IER.partial_funding_alternative',
      description: 'Partial qualifying funding plus reliable, compelling alternative evidence',
      type: 'qualitative',
      sourceUrls: [CFR_212_19],
      expr: or(gt('startup.qualifiedInvestmentUSD', 0), gt('startup.qualifiedGovernmentFundingUSD', 0)),
      requiresLegalReview: true,
      ...v,
    },
    {
      id: 'IER.growth_potential',
      description: 'Substantial potential for rapid growth and job creation',
      type: 'qualitative',
      sourceUrls: [IER_POLICY],
      requiresLegalReview: true,
      ...v,
    },
  ],
  logic: {
    all: [
      'IER.ownership',
      'IER.central_role',
      'IER.startup_age',
      { any: ['IER.qualified_funding', 'IER.partial_funding_alternative'] },
      'IER.growth_potential',
    ],
  },
  nextSteps: ['Document investor qualifications and funding dates', 'Prepare growth/job-creation evidence'],
});

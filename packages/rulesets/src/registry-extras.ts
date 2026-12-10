import type { AdvisoryRule, OutOfScopeClassification } from '@visapath/schema';
import { and, eq, truthy } from './dsl';

const TEMP_DIR = 'https://www.uscis.gov/working-united-states/temporary-workers/temporary-nonimmigrant-workers';
const DOS_ALL = 'https://travel.state.gov/content/travel/en/us-visas/visa-information-resources/all-visa-categories.html';
const BRIDGE = 'https://j1visa.state.gov/programs/';
const EB1 = 'https://www.uscis.gov/working-in-the-united-states/permanent-workers/employment-based-immigration-first-preference-eb-1';
const EB4 = 'https://www.uscis.gov/working-in-the-united-states/permanent-workers/employment-based-immigration-fourth-preference-eb-4';
const R1 = 'https://www.uscis.gov/working-in-the-united-states/temporary-workers/r-1-nonimmigrant-religious-workers';
const CW1 = 'https://www.uscis.gov/working-in-the-united-states/temporary-workers/cw-1-cnmi-only-transitional-worker';
const M1 = 'https://www.uscis.gov/policy-manual/volume-2-part-f-chapter-5';
const VISITOR = 'https://travel.state.gov/content/travel/en/us-visas/tourism-visit/visitor.html';
const PERM_WORKERS = 'https://www.uscis.gov/working-in-the-united-states/permanent-workers';

const NOT_YET = 'Not yet screened by this tool. This does not mean you are ineligible; see the official source or an attorney.';
const oos = (id: string, name: string, goals: string[], src: string): OutOfScopeClassification => ({
  id, name, goals, reason: NOT_YET, sourceUrls: [src],
});

/** Classifications in the KB that the MVP does not yet screen (KB §9: mark unsupported branches out of scope). */
export const outOfScope: OutOfScopeClassification[] = [
  oos('H1B1', 'H-1B1 (Chile/Singapore specialty occupation)', ['temporary_work'], TEMP_DIR),
  oos('H1B2_H1B3', 'H-1B2 DOD project / H-1B3 fashion model', ['temporary_work'], TEMP_DIR),
  oos('H2B', 'H-2B Temporary non-agricultural worker', ['temporary_work'], TEMP_DIR),
  oos('H3', 'H-3 Trainee / special education exchange', ['training'], TEMP_DIR),
  oos('O1B', 'O-1B Arts, motion picture or television', ['temporary_work'], TEMP_DIR),
  oos('O2', 'O-2 Essential support for O-1 artist/athlete', ['temporary_work'], TEMP_DIR),
  oos('P', 'P-1/P-2/P-3 Athletes, entertainers and support', ['temporary_work'], TEMP_DIR),
  oos('Q1', 'Q-1 International cultural exchange', ['training', 'temporary_work'], TEMP_DIR),
  oos('R1', 'R-1 Temporary religious worker', ['temporary_work'], R1),
  oos('CW1', 'CW-1 CNMI-only transitional worker', ['temporary_work'], CW1),
  oos('I_D_A_G_NATO', 'I (media), D (crew), A/G/NATO (official) classifications', ['temporary_work'], DOS_ALL),
  oos('E1_EMPLOYEE', 'E-1 Treaty trader employee', ['temporary_work'], TEMP_DIR),
  oos('J1_OTHER', 'Other J-1 categories (intern, scholar, teacher, physician, au pair…)', ['training', 'study'], BRIDGE),
  oos('M1', 'M-1 Vocational student practical training', ['study'], M1),
  oos('EB1B', 'EB-1B Outstanding professor or researcher', ['permanent_residence'], EB1),
  oos('EB4', 'EB-4 Special immigrants (religious workers and others)', ['permanent_residence'], EB4),
  oos('DEPENDENTS_OTHER', 'Other dependent work authorization (L-2, E spouse, J-2, …)', ['dependent_work'], TEMP_DIR),
];

/** Profile-level notices, independent of any one classification. */
export const advisories: AdvisoryRule[] = [
  {
    id: 'visitor_no_work_authorization',
    severity: 'warning',
    when: and(truthy('derived.isVisitorStatus'), truthy('wantsToWorkWhileInUS')),
    message:
      'B-1/B-2 and ESTA/Visa Waiver visits do not authorize U.S. employment or ordinary productive work. Owning a U.S. LLC, having an EIN or a client contract, or applying for another visa does not give work authorization. Please consider the authorized options below and speak with an attorney.',
    sourceUrls: [VISITOR],
  },
  {
    id: 'llc_not_work_authorization',
    severity: 'info',
    when: and(truthy('company.usEntity'), truthy('derived.isVisitorStatus')),
    message: 'A U.S. company you own is not itself permission to work in the U.S.; a separate status (for example E-2 or L-1) is needed.',
    sourceUrls: [VISITOR],
  },
  {
    id: 'approved_petition_not_green_card',
    severity: 'info',
    when: eq('immigrantPetition.status', 'approved'),
    message:
      'An approved I-140 or I-526 is not a Green Card or permission to work. A visa number, admissibility, and consular processing or adjustment of status are still required.',
    sourceUrls: [PERM_WORKERS],
  },
  {
    id: 'immigration_history_review',
    severity: 'info',
    when: truthy('potentialImmigrationIssue'),
    message:
      'You indicated a possible prior immigration issue. This does not automatically bar you, but an attorney should review it privately before you file.',
    sourceUrls: [DOS_ALL],
  },
];

/** Human labels for fact paths (English; i18n catalogs override). */
export const factLabels: Record<string, string> = {
  citizenships: 'Your citizenship(s)',
  currentUSStatus: 'Your current U.S. immigration status',
  intendedFilingDate: 'When you plan to apply',
  education: 'Your degrees (level, field, country, date awarded)',
  'education:details': 'Details of your degrees (equivalency, STEM field)',
  employment: 'Your work history (employer, country, dates, hours)',
  'employment:details': 'Work history details (hours, relevance, responsibilities, link to U.S. employer)',
  hasUSJobOffer: 'Whether you have a U.S. job offer',
  'usOffer.willingToPetition': 'Whether the U.S. employer will sponsor you',
  'usOffer.specialtyOccupation': 'Whether the job requires a specific bachelor\'s degree',
  'usOffer.permanent': 'Whether the job offer is permanent',
  'usOffer.requiresDegree': 'Whether the job requires a bachelor\'s degree',
  'usOffer.requiresAdvancedDegree': 'Whether the job requires a master\'s or higher',
  'usOffer.requiredExperienceMonths': 'Experience the job requires',
  'usOffer.capExempt': 'Whether the employer is H-1B cap-exempt (e.g. university)',
  'usOffer.tnProfessionCategory': 'Which USMCA profession the job matches',
  'usOffer.managerialOrExecutiveRole': 'Whether the U.S. role is managerial/executive',
  'usOffer.requiresSpecializedKnowledge': 'Whether the role needs company-specific knowledge',
  'usOffer.eVerifyEmployer': 'Whether the employer uses E-Verify',
  'usOffer.temporaryOrSeasonalAgricultural': 'Whether the job is seasonal farm work',
  'usOffer.laborCertificationObtained': 'Whether the employer has labor certification',
  'usOffer.meetsJobRequirements': 'Whether you meet the job requirements',
  'usOffer.occupation': 'The U.S. job title',
  'company.qualifyingRelationship': 'Whether the U.S. and foreign companies are related',
  'company.doingBusinessInUSAndAbroad': 'Whether the company operates in the U.S. and abroad',
  'company.newOffice': 'Whether the U.S. office is new (under 1 year)',
  'company.treatyOwnershipPercent': '% of the company owned by treaty-country nationals',
  'company.bilateralTradeVolume': 'Trade volume between the U.S. and your treaty country',
  'company.totalTradeVolume': 'Total international trade volume',
  'company.ongoingTrade': 'Whether trade is ongoing (not just a future contract)',
  'company.committedInvestmentUSD': 'Amount already invested/committed (USD)',
  'company.totalBusinessCostUSD': 'Total cost to set up the business (USD)',
  'company.atRisk': 'Whether the money is at risk in the business',
  'company.lawfulSourceOfFunds': 'Whether you can document a lawful source of funds',
  'company.ownershipPercent': 'Your ownership %',
  'company.operatingControl': 'Whether you control operations',
  'company.bonaFideEnterprise': 'Whether the business is real and operating',
  'company.nonMarginal': 'Whether the business will do more than support your family',
  'company.usOperatingHistoryMonths': 'How long the U.S. company has operated',
  'company.plannedQualifyingJobs': 'Planned full-time U.S. jobs',
  'company.qualifyingTargetedAreaOrInfrastructure': 'Whether the project is in a TEA or infrastructure project',
  achievements: 'Your awards, publications, judging, press, high salary, etc.',
  'proposedEndeavor.description': 'What you plan to do in the U.S. and why it matters nationally',
  'program.sponsorDesignated': 'Whether a J-1 sponsor accepted you',
  'program.trainingPlan': 'Whether a training plan exists',
  'program.studentEnrolled': 'Whether you are enrolled in school',
  'program.schoolAuthorized': 'Whether your school is SEVP-certified',
  'dependent.principalClassification': 'Your spouse/parent\'s visa type',
  'dependent.relationship': 'Your relationship to the main visa holder',
  'dependent.principalI140Approved': 'Whether your spouse has an approved I-140',
  'dependent.principalAC21Extension': 'Whether your spouse has an AC21 extension',
  'startup.ownershipPercent': 'Your startup ownership %',
  'startup.activeCentralRole': 'Whether you have a central role in the startup',
  'startup.formationDate': 'Startup formation date',
  'startup.qualifiedInvestmentUSD': 'Funding from qualified U.S. investors (USD)',
  'startup.qualifiedGovernmentFundingUSD': 'Government grants/awards (USD)',
};

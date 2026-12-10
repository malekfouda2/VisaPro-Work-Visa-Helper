import { Question, type QuestionDef } from '@visapath/schema';

const yn = (fact: string, label: string, prompt: string, help?: string, extra: Partial<QuestionDef> = {}): QuestionDef => ({
  fact, label, prompt, input: 'boolean', ...(help ? { help } : {}), ...extra,
});
const num = (fact: string, label: string, prompt: string, input: 'number' | 'money_usd' | 'percent', help?: string): QuestionDef => ({
  fact, label, prompt, input, ...(help ? { help } : {}),
});

/**
 * Question catalog — one question per profile fact the rules can ask about.
 * English source strings; i18n catalogs translate by `fact` key. Integrity test ensures full coverage.
 */
const defs: QuestionDef[] = [
  // ---- identity / status ----
  {
    fact: 'citizenships',
    label: 'Your citizenship(s)',
    prompt: 'Which countries are you a citizen of? Include every citizenship you hold.',
    help: 'Citizenship is different from where you live or were born. Some visas depend on citizenship.',
    input: 'country_multi',
  },
  {
    fact: 'currentUSStatus',
    label: 'Your current U.S. immigration status',
    prompt: 'If you are in the U.S. now, what is your current status?',
    input: 'select',
    options: [
      { value: 'none', label: 'I am not in the U.S.' },
      { value: 'F-1', label: 'F-1 student' },
      { value: 'J-1', label: 'J-1 exchange visitor' },
      { value: 'H-1B', label: 'H-1B' },
      { value: 'H-4', label: 'H-4 dependent' },
      { value: 'L-1', label: 'L-1' },
      { value: 'B-1', label: 'B-1 business visitor' },
      { value: 'B-2', label: 'B-2 tourist' },
      { value: 'ESTA', label: 'ESTA / Visa Waiver' },
      { value: 'other', label: 'Other' },
    ],
  },
  { fact: 'intendedFilingDate', label: 'When you plan to apply', prompt: 'About when do you plan to apply?', input: 'date', help: 'Some amounts and rules change on fixed dates.' },
  yn('wantsToWorkWhileInUS', 'Whether you want to work while in the U.S.', 'Do you want to work (including freelance or for your own company) while physically in the U.S.?'),
  yn('potentialImmigrationIssue', 'Possible past immigration issue', 'Have you ever had a visa refusal, overstay, arrest or other immigration problem?',
    'Optional. This never automatically disqualifies you. You can choose to share it only with an attorney.', { sensitive: true }),
  yn('possibleEntryRestriction', 'Possible travel/entry restriction', 'Have you been told a current U.S. travel or visa restriction may apply to you?', undefined, { sensitive: true }),

  // ---- background ----
  { fact: 'education', label: 'Your degrees', prompt: 'List your degrees: level, field, country and the date it was awarded.', input: 'education_list' },
  { fact: 'employment', label: 'Your work history', prompt: 'List your jobs: employer, country, start/end dates, hours per week and main duties.', input: 'employment_list',
    help: 'Exact dates matter. Some visas count only experience after your degree or with a related company.' },
  { fact: 'achievements', label: 'Your achievements', prompt: 'Add awards, publications, judging, press coverage, high salary, memberships or other recognition.', input: 'achievement_list',
    help: 'Pick the closest type for each item. Every item needs evidence you can show.' },

  // ---- U.S. job offer ----
  yn('hasUSJobOffer', 'Whether you have a U.S. job offer', 'Do you have a job offer from a U.S. employer?'),
  yn('usOffer.willingToPetition', 'Whether the employer will sponsor you', 'Has the employer agreed to sponsor (file the visa petition for) you?'),
  { fact: 'usOffer.occupation', label: 'The U.S. job title', prompt: 'What is the job title of the U.S. position?', input: 'text' },
  yn('usOffer.specialtyOccupation', 'Whether the job requires a specific degree', 'Does the job require at least a bachelor\'s degree in a specific field (for example, computer science)?'),
  yn('usOffer.capExempt', 'Whether the employer is H-1B cap-exempt', 'Is the employer a university, a related nonprofit, or a nonprofit/government research organization?'),
  yn('usOffer.permanent', 'Whether the job is permanent', 'Is the job offer permanent (no planned end date)?'),
  yn('usOffer.requiresDegree', 'Whether the job requires a bachelor\'s', 'Does the job normally require a bachelor\'s degree?'),
  yn('usOffer.requiresAdvancedDegree', 'Whether the job requires a master\'s or higher', 'Does the job require a master\'s degree (or a bachelor\'s plus 5 years of progressive experience)?'),
  num('usOffer.requiredExperienceMonths', 'Experience the job requires', 'How many months of experience does the job require?', 'number'),
  {
    fact: 'usOffer.tnProfessionCategory',
    label: 'Which USMCA profession the job matches',
    prompt: 'Which USMCA (TN) profession best matches the job\'s real duties?',
    help: 'Examples: Engineer, Computer Systems Analyst, Accountant, Scientific Technician. A job title alone does not decide this.',
    input: 'text',
  },
  yn('usOffer.managerialOrExecutiveRole', 'Whether the U.S. role is managerial/executive', 'Will you mainly manage people, a function or the organization (not mostly hands-on work)?'),
  yn('usOffer.requiresSpecializedKnowledge', 'Whether the role needs company-specific knowledge', 'Does the role need special knowledge of your company\'s products, processes or methods that others don\'t have?'),
  yn('usOffer.eVerifyEmployer', 'Whether the employer uses E-Verify', 'Is the employer enrolled in E-Verify?'),
  yn('usOffer.temporaryOrSeasonalAgricultural', 'Whether the job is seasonal farm work', 'Is the job temporary or seasonal agricultural work?'),
  yn('usOffer.laborCertificationObtained', 'Whether the employer has labor certification', 'Has the employer obtained the required Department of Labor certification?'),
  yn('usOffer.meetsJobRequirements', 'Whether you meet the job requirements', 'Do you meet all the requirements listed for the job?'),

  // ---- company / investment ----
  yn('company.usEntity', 'Whether you own a U.S. company', 'Do you own or control a U.S. company?'),
  yn('company.qualifyingRelationship', 'Whether the U.S. and foreign companies are related', 'Is the U.S. company a parent, branch, subsidiary or affiliate of your employer abroad?'),
  yn('company.doingBusinessInUSAndAbroad', 'Whether the company operates in the U.S. and abroad', 'Is the company actively doing business both in the U.S. and in at least one other country?'),
  yn('company.newOffice', 'Whether the U.S. office is new', 'Has the U.S. office been operating for less than one year?'),
  num('company.treatyOwnershipPercent', '% owned by treaty-country nationals', 'What percent of the company is owned by citizens of your treaty country?', 'percent'),
  num('company.bilateralTradeVolume', 'Trade between the U.S. and your treaty country', 'What is the value of the company\'s trade between the U.S. and your treaty country (past 12 months, USD)?', 'money_usd'),
  num('company.totalTradeVolume', 'Total international trade', 'What is the company\'s total international trade (past 12 months, USD)?', 'money_usd'),
  yn('company.ongoingTrade', 'Whether trade is ongoing', 'Is the trade already happening regularly (not just one planned contract)?'),
  num('company.committedInvestmentUSD', 'Amount already invested', 'How much have you already invested or irrevocably committed (USD)?', 'money_usd',
    'Only money actually spent or legally committed counts. Cash in your bank account does not.'),
  num('company.totalBusinessCostUSD', 'Total business setup cost', 'What is the total cost to buy or set up the business (USD)?', 'money_usd'),
  yn('company.atRisk', 'Whether the money is at risk', 'Could you lose the invested money if the business fails?'),
  yn('company.lawfulSourceOfFunds', 'Lawful source of funds', 'Can you document where the invested money came from (salary, sale, gift, loan)?', undefined, { sensitive: true }),
  num('company.ownershipPercent', 'Your ownership %', 'What percent of the company do you own?', 'percent'),
  yn('company.operatingControl', 'Whether you control operations', 'Do you control day-to-day operations?'),
  yn('company.bonaFideEnterprise', 'Whether the business is real and operating', 'Is the business real and operating (or ready to start operating)?'),
  yn('company.nonMarginal', 'Whether the business will do more than support your family', 'Will the business earn more than a living for you and your family (for example, hire workers)?'),
  num('company.usOperatingHistoryMonths', 'How long the U.S. company has operated', 'How many months has the U.S. company been doing business?', 'number'),
  num('company.plannedQualifyingJobs', 'Planned full-time U.S. jobs', 'How many full-time jobs (35+ hrs/week) for U.S. workers will the investment create?', 'number'),
  yn('company.qualifyingTargetedAreaOrInfrastructure', 'TEA or infrastructure project', 'Is the project in a designated rural or high-unemployment area, or a qualifying infrastructure project?'),

  // ---- startup (IER) ----
  { fact: 'startup.formationDate', label: 'Startup formation date', prompt: 'When was your U.S. startup formed?', input: 'date' },
  num('startup.ownershipPercent', 'Your startup ownership %', 'What percent of the startup do you own?', 'percent'),
  yn('startup.activeCentralRole', 'Central role in the startup', 'Do you have a central, active role in running the startup?'),
  num('startup.qualifiedInvestmentUSD', 'Funding from qualified U.S. investors', 'How much has the startup raised from qualified U.S. investors in the last 18 months (USD)?', 'money_usd',
    'Do not include your own or your family\'s money.'),
  num('startup.qualifiedGovernmentFundingUSD', 'Government grants', 'How much in U.S. federal, state or local government grants/awards has the startup received in the last 18 months (USD)?', 'money_usd'),

  // ---- NIW ----
  { fact: 'proposedEndeavor.description', label: 'Your proposed work in the U.S.', prompt: 'Describe the specific work you plan to do in the U.S. and who benefits from it.', input: 'text',
    help: 'Be specific about the impact, not just your industry.' },

  // ---- programs ----
  yn('program.sponsorDesignated', 'Accepted by a J-1 sponsor', 'Has a State Department-designated J-1 sponsor accepted you?'),
  yn('program.trainingPlan', 'Training plan', 'Do you have a structured training plan with a host organization?'),
  yn('program.studentEnrolled', 'Enrolled in school', 'Are you currently enrolled (or did you just finish) at a U.S. school?'),
  yn('program.schoolAuthorized', 'SEVP-certified school', 'Is your school SEVP-certified (it issued your I-20)?'),

  // ---- dependents ----
  {
    fact: 'dependent.principalClassification',
    label: 'The main visa holder\'s status',
    prompt: 'What visa status does your spouse or parent (the main visa holder) have?',
    input: 'select',
    options: ['H-1B', 'L-1A', 'L-1B', 'E-1', 'E-2', 'E-3', 'F-1', 'J-1', 'O-1', 'other'].map((v) => ({ value: v, label: v })),
  },
  {
    fact: 'dependent.relationship',
    label: 'Your relationship to the main visa holder',
    prompt: 'Are you their spouse or child?',
    input: 'select',
    options: [{ value: 'spouse', label: 'Spouse' }, { value: 'child', label: 'Child' }],
  },
  yn('dependent.principalI140Approved', 'Spouse\'s approved I-140', 'Does your spouse have an approved I-140 immigrant petition?'),
  yn('dependent.principalAC21Extension', 'Spouse\'s AC21 extension', 'Has your spouse\'s H-1B been extended beyond 6 years under AC21?'),

  // ---- petitions ----
  {
    fact: 'immigrantPetition.status',
    label: 'Immigrant petition status',
    prompt: 'Has an immigrant petition (I-140 or I-526) been filed for you? What is its status?',
    input: 'select',
    options: [{ value: 'pending', label: 'Pending' }, { value: 'approved', label: 'Approved' }, { value: 'denied', label: 'Denied' }],
  },
];

export const questions: Question[] = defs.map((d) => Question.parse(d));

export const questionsByFact: Record<string, Question> = Object.fromEntries(questions.map((q) => [q.fact, q]));

/** Labels for "missing information" lists — derived from the catalog to keep one source of truth. */
export const factLabels: Record<string, string> = {
  ...Object.fromEntries(questions.map((q) => [q.fact, q.label])),
  'education:details': 'Details of your degrees (equivalency, STEM field)',
  'employment:details': 'Work history details (hours, relevance, responsibilities, link to U.S. employer)',
  'achievements:details': 'Details of your achievements',
};

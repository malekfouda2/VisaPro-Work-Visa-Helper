import { z } from 'zod';

/**
 * Applicant profile — extends KB §1.3. Every field is nullable: unknown is not false.
 * Additions beyond the KB schema are marked `// ext`.
 */

export const TriState = z.boolean().nullable();
export type TriState = z.infer<typeof TriState>;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const country = z.string().regex(/^[A-Z]{2}$/, 'Expected ISO 3166-1 alpha-2');

export const Goal = z.enum([
  'temporary_work',
  'permanent_residence',
  'business',
  'training',
  'study',
  'dependent_work',
]);
export type Goal = z.infer<typeof Goal>;

export const EducationLevel = z.enum([
  'secondary',
  'vocational_certificate',
  'associate',
  'bachelor',
  'master',
  'doctorate',
  'professional_doctorate',
  'other',
]);
export type EducationLevel = z.infer<typeof EducationLevel>;

export const Education = z.object({
  level: EducationLevel,
  field: z.string().max(200),
  country: country,
  awardedOn: isoDate.nullable(),
  equivalentUSLevel: EducationLevel.nullable().default(null),
  stem: TriState.default(null), // ext: on DHS STEM list (for STEM OPT)
});
export type Education = z.infer<typeof Education>;

export const Capacity = z.enum(['executive', 'managerial', 'specialized_knowledge', 'other']);

export const Employment = z.object({
  occupation: z.string().max(200),
  employer: z.string().max(200),
  country: country,
  startedOn: isoDate,
  endedOn: isoDate.nullable(),
  hoursPerWeek: z.number().min(0).max(168).nullable(),
  duties: z.array(z.string().max(500)).max(50).default([]),
  progressiveResponsibility: TriState.default(null),
  relatedToTargetOccupation: TriState.default(null), // ext
  relatedToUSEmployer: TriState.default(null), // ext: parent/branch/subsidiary/affiliate of U.S. petitioner (L-1/EB-1C)
  capacity: Capacity.nullable().default(null), // ext
});
export type Employment = z.infer<typeof Employment>;

export const UsOffer = z.object({
  employer: z.string().max(200),
  occupation: z.string().max(200),
  duties: z.array(z.string().max(500)).max(50).default([]),
  permanent: TriState.default(null),
  fullTime: TriState.default(null),
  wageUSD: z.number().nonnegative().nullable().default(null),
  workLocation: z.string().max(200).nullable().default(null),
  requiresDegree: TriState.default(null),
  requiredDegreeField: z.string().max(200).nullable().default(null),
  willingToPetition: TriState.default(null),
  capExempt: TriState.default(null),
  // ext
  specialtyOccupation: TriState.default(null),
  requiresAdvancedDegree: TriState.default(null),
  requiredExperienceMonths: z.number().nonnegative().nullable().default(null),
  tnProfessionCategory: z.string().max(120).nullable().default(null),
  temporaryOrSeasonalAgricultural: TriState.default(null),
  laborCertificationObtained: TriState.default(null),
  managerialOrExecutiveRole: TriState.default(null),
  requiresSpecializedKnowledge: TriState.default(null),
  eVerifyEmployer: TriState.default(null),
  meetsJobRequirements: TriState.default(null),
});
export type UsOffer = z.infer<typeof UsOffer>;

export const Company = z.object({
  foreignEntity: TriState.default(null),
  usEntity: TriState.default(null),
  qualifyingRelationship: TriState.default(null),
  ownershipPercent: z.number().min(0).max(100).nullable().default(null),
  operatingControl: TriState.default(null),
  treatyOwnershipPercent: z.number().min(0).max(100).nullable().default(null),
  operatingHistoryMonths: z.number().nonnegative().nullable().default(null),
  usOperatingHistoryMonths: z.number().nonnegative().nullable().default(null),
  totalTradeVolume: z.number().nonnegative().nullable().default(null),
  bilateralTradeVolume: z.number().nonnegative().nullable().default(null),
  tradeCountry: country.nullable().default(null),
  committedInvestmentUSD: z.number().nonnegative().nullable().default(null),
  totalBusinessCostUSD: z.number().nonnegative().nullable().default(null),
  lawfulSourceOfFunds: TriState.default(null),
  atRisk: TriState.default(null),
  bonaFideEnterprise: TriState.default(null),
  nonMarginal: TriState.default(null),
  plannedQualifyingJobs: z.number().int().nonnegative().nullable().default(null),
  qualifyingTargetedAreaOrInfrastructure: TriState.default(null),
  // ext
  newOffice: TriState.default(null),
  ongoingTrade: TriState.default(null),
  doingBusinessInUSAndAbroad: TriState.default(null),
});
export type Company = z.infer<typeof Company>;

export const Startup = z.object({
  formationDate: isoDate.nullable().default(null),
  ownershipPercent: z.number().min(0).max(100).nullable().default(null),
  activeCentralRole: TriState.default(null),
  qualifiedInvestmentUSD: z.number().nonnegative().nullable().default(null),
  qualifiedGovernmentFundingUSD: z.number().nonnegative().nullable().default(null),
  fundingDatesVerified: TriState.default(null),
  growthEvidence: z.array(z.string().max(500)).max(50).default([]),
  founderOrFamilyFundsUSD: z.number().nonnegative().nullable().default(null), // ext: never counts as qualified
});
export type Startup = z.infer<typeof Startup>;

/** Evidence categories across O-1A / EB-1A / EB-1B / EB-2 exceptional ability. */
export const AchievementType = z.enum([
  'major_international_award',
  'award',
  'membership',
  'published_material',
  'judging',
  'original_contribution',
  'scholarly_authorship',
  'critical_role',
  'high_salary',
  'exhibition',
  'commercial_success_performing_arts',
  // EB-2 exceptional ability
  'academic_credential',
  'ten_years_experience_letters',
  'license_or_certification',
  'remuneration_exceptional',
  'professional_membership',
  'peer_recognition',
]);
export type AchievementType = z.infer<typeof AchievementType>;

export const Achievement = z.object({
  type: AchievementType,
  description: z.string().max(2000),
  evidenceRefs: z.array(z.string().max(200)).max(50).default([]),
  independentVerification: TriState.default(null),
});

export const ProposedEndeavor = z.object({
  description: z.string().max(5000),
  nationalImportanceEvidence: z.array(z.string().max(500)).default([]),
  executionEvidence: z.array(z.string().max(500)).default([]),
  waiverBenefitEvidence: z.array(z.string().max(500)).default([]),
});

export const Program = z.object({
  type: z.string().max(80),
  sponsorDesignated: TriState.default(null),
  hostConfirmed: TriState.default(null),
  trainingPlan: TriState.default(null),
  studentEnrolled: TriState.default(null),
  graduationDate: isoDate.nullable().default(null),
  schoolAuthorized: TriState.default(null),
});

export const Dependent = z.object({
  principalClassification: z.string().max(40),
  relationship: z.enum(['spouse', 'child']).nullable(),
  childUnder21: TriState.default(null),
  childUnmarried: TriState.default(null),
  principalI140Approved: TriState.default(null),
  principalAC21Extension: TriState.default(null),
});

/** ext: a filed or approved immigrant petition (T19). */
export const ImmigrantPetition = z.object({
  classificationId: z.string().max(40),
  status: z.enum(['pending', 'approved', 'denied']).nullable(),
  priorityDate: isoDate.nullable().default(null),
  visaNumberAvailable: TriState.default(null),
});

export const ApplicantProfile = z.object({
  citizenships: z.array(country).max(10).nullable().default(null),
  countryOfBirth: country.nullable().default(null),
  countryOfResidence: country.nullable().default(null),
  currentLocation: z.enum(['US', 'outside_US']).nullable().default(null),
  currentUSStatus: z.string().max(40).nullable().default(null),
  currentWorkAuthorization: z.string().max(80).nullable().default(null),
  intendedFilingDate: isoDate.nullable().default(null),
  goal: z.array(Goal).default([]),
  education: z.array(Education).max(20).nullable().default(null),
  employment: z.array(Employment).max(50).nullable().default(null),
  hasUSJobOffer: TriState.default(null), // ext: explicit "no offer" (false) vs not answered (null)
  usOffer: UsOffer.nullable().default(null),
  company: Company.nullable().default(null),
  startup: Startup.nullable().default(null),
  achievements: z.array(Achievement).max(100).nullable().default(null),
  proposedEndeavor: ProposedEndeavor.nullable().default(null),
  program: Program.nullable().default(null),
  dependent: Dependent.nullable().default(null),
  immigrantPetition: ImmigrantPetition.nullable().default(null), // ext
  potentialImmigrationIssue: TriState.default(null),
  possibleEntryRestriction: TriState.default(null), // ext (T24)
  wantsToWorkWhileInUS: TriState.default(null), // ext (T23)
});
export type ApplicantProfile = z.infer<typeof ApplicantProfile>;
export type ApplicantProfileInput = z.input<typeof ApplicantProfile>;

export function parseProfile(input: unknown): ApplicantProfile {
  return ApplicantProfile.parse(input);
}

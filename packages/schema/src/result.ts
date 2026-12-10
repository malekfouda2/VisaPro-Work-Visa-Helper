import { z } from 'zod';

/** KB §1.2 — mutually exclusive classification screening states. */
export const ClassificationStatus = z.enum([
  'potential_match',
  'conditional_match',
  'insufficient_information',
  'not_currently_qualified',
  'legal_review_required',
  'out_of_scope',
]);
export type ClassificationStatus = z.infer<typeof ClassificationStatus>;

/** KB §7.2 — criterion result enum. */
export const CriterionResult = z.enum(['met', 'not_met', 'unknown', 'requires_review', 'not_applicable']);
export type CriterionResult = z.infer<typeof CriterionResult>;

export const EvidenceStatus = z.enum(['self_reported', 'document_provided', 'externally_verified', 'missing']);
export type EvidenceStatus = z.infer<typeof EvidenceStatus>;

export const PetitionReadiness = z.enum(['not_assessed', 'petition_pending', 'petition_approved', 'petition_denied']);
export const VisaNumberAvailability = z.enum(['not_applicable', 'verification_required', 'available_reported', 'unavailable']);
export const RestrictionState = z.enum(['verification_required', 'legal_review_required']);
export const WorkAuthorizationState = z.enum(['not_established']);
export const DataVerification = z.enum(['current', 'verification_required']);

export const CriterionEvaluation = z.object({
  ruleId: z.string(),
  description: z.string(),
  type: z.string(),
  result: CriterionResult,
  reason: z.string(),
  sources: z.array(z.string()),
  evidenceStatus: EvidenceStatus,
  missingFacts: z.array(z.string()),
  evidence: z.array(z.string()),
  verificationRequired: z.boolean(),
  obtainable: z.boolean(),
  futureNote: z.string().optional(),
});
export type CriterionEvaluation = z.infer<typeof CriterionEvaluation>;

export const ClassificationEvaluation = z.object({
  classificationId: z.string(),
  classificationName: z.string(),
  shortName: z.string(),
  family: z.string(),
  status: ClassificationStatus,
  goalMatch: z.boolean(),
  petitionReadiness: PetitionReadiness,
  visaNumberAvailability: VisaNumberAvailability,
  issuanceOrEntryRestrictions: RestrictionState,
  admissibility: z.enum(['not_flagged', 'legal_review_required']),
  workAuthorization: WorkAuthorizationState,
  dataVerification: DataVerification,
  rulesetVersion: z.string(),
  evaluatedAt: z.string(),
  asOfDate: z.string(),
  sponsor: z.string(),
  duration: z.string(),
  summary: z.string(),
  criteria: z.array(CriterionEvaluation),
  missingInformation: z.array(z.string()),
  nextSteps: z.array(z.string()),
  futureNotes: z.array(z.string()),
  sources: z.array(z.string()),
  disclaimer: z.string(),
});
export type ClassificationEvaluation = z.infer<typeof ClassificationEvaluation>;

export const Advisory = z.object({
  id: z.string(),
  severity: z.enum(['info', 'warning']),
  message: z.string(),
  sources: z.array(z.string()),
});
export type Advisory = z.infer<typeof Advisory>;

export const NextQuestion = z.object({
  fact: z.string(),
  unblocks: z.array(z.string()),
  score: z.number(),
});
export type NextQuestion = z.infer<typeof NextQuestion>;

export const ScreeningReport = z.object({
  rulesetVersion: z.string(),
  rulesetHash: z.string().nullable(),
  evaluatedAt: z.string(),
  asOfDate: z.string(),
  results: z.array(ClassificationEvaluation),
  outOfScope: z.array(z.object({ id: z.string(), name: z.string(), reason: z.string(), sourceUrls: z.array(z.string()) })),
  advisories: z.array(Advisory),
  nextQuestions: z.array(NextQuestion),
  /** Distinct unknown facts for the pathways in focus; nextQuestions is the top few of these. */
  openQuestions: z.number().int().nonnegative(),
  disclaimer: z.string(),
});
export type ScreeningReport = z.infer<typeof ScreeningReport>;

export const DISCLAIMER =
  'Preliminary informational screening only. This is not legal advice and is not a determination of visa eligibility, issuance, admission or work authorization. Consult a qualified U.S. immigration attorney.';

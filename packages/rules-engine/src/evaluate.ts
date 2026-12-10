import {
  ApplicantProfile,
  DISCLAIMER,
  type AdvisoryRule,
  type Advisory,
  type Classification,
  type ClassificationEvaluation,
  type ClassificationStatus,
  type Criterion,
  type CriterionEvaluation,
  type CriterionResult,
  type Dataset,
  type Logic,
  type OutOfScopeClassification,
  type ScreeningReport,
} from '@visapath/schema';
import { derive } from './derive';
import { evalExpr, type EvalContext } from './expr';
import { countOpenQuestions, planNextQuestions } from './planner';
import { andOutcome, orOutcome, type Outcome } from './tri';

export interface Registry {
  version: string;
  /** Content hash of rules + datasets (audit). */
  hash?: string;
  classifications: Classification[];
  outOfScope: OutOfScopeClassification[];
  datasets: Dataset[];
  advisories: AdvisoryRule[];
  factLabels: Record<string, string>;
}

export interface EvaluateOptions {
  /** Defaults to today (UTC). Injected for determinism in tests and audits. */
  evaluatedAt?: string;
  /** Restrict to these classification ids. */
  only?: string[];
}

const STATUS_RANK: Record<ClassificationStatus, number> = {
  potential_match: 0,
  conditional_match: 1,
  legal_review_required: 2,
  insufficient_information: 3,
  not_currently_qualified: 4,
  out_of_scope: 5,
};

const DEFAULT_REASON: Record<CriterionResult, string> = {
  met: 'Reported facts satisfy this criterion (not verified).',
  not_met: 'Reported facts do not satisfy this criterion.',
  unknown: 'More information is needed to assess this criterion.',
  requires_review: 'This is a qualitative legal standard that needs evidence review by an attorney.',
  not_applicable: 'Not applicable to the reported facts.',
};

export function buildContext(profile: ApplicantProfile, registry: Registry, evaluatedAt: string): EvalContext {
  const asOf = profile.intendedFilingDate && profile.intendedFilingDate > evaluatedAt ? profile.intendedFilingDate : evaluatedAt;
  const derived = derive(profile, asOf);
  return {
    facts: { ...profile, derived },
    derived,
    datasets: Object.fromEntries(registry.datasets.map((d) => [d.id, d])),
    asOf,
    evaluatedAt,
  };
}

export function evaluateCriterion(c: Criterion, ctx: EvalContext): CriterionEvaluation {
  const base = {
    ruleId: c.id,
    description: c.description,
    type: c.type,
    sources: c.sourceUrls,
    evidence: c.evidence,
    obtainable: c.obtainable,
    ...(c.futureNote ? { futureNote: c.futureNote } : {}),
  };
  const finish = (result: CriterionResult, missing: Set<string>, verification: boolean, reason?: string): CriterionEvaluation => ({
    ...base,
    result,
    reason: reason ?? c.reasons[result as keyof typeof c.reasons] ?? DEFAULT_REASON[result],
    missingFacts: result === 'unknown' ? [...missing].sort() : [],
    evidenceStatus: result === 'unknown' && missing.size ? 'missing' : 'self_reported',
    verificationRequired: verification,
  });

  if (c.effectiveFrom && ctx.asOf < c.effectiveFrom) return finish('not_applicable', new Set(), false, 'Rule not yet in effect on the assessment date.');
  if (c.effectiveUntil && ctx.asOf > c.effectiveUntil)
    return finish('unknown', new Set(), true, 'Rule snapshot expired for the assessment date; verify the current rule.');

  if (c.applicableIf) {
    const a = evalExpr(c.applicableIf, ctx);
    if (a.value === false) return finish('not_applicable', new Set(), false);
    if (a.value === null) return finish('unknown', a.missing, a.verification.size > 0);
  }

  if (!c.expr) {
    return finish(c.type === 'qualitative' ? 'requires_review' : 'unknown', new Set(), false);
  }

  const r = evalExpr(c.expr, ctx);
  const verification = r.verification.size > 0;
  if (c.type === 'qualitative') {
    if (r.value === false) return finish('not_met', r.missing, verification);
    if (r.value === null) return finish('unknown', r.missing, verification);
    return finish('requires_review', r.missing, verification);
  }
  if (r.value === null) return finish('unknown', r.missing, verification);
  return finish(r.value ? 'met' : 'not_met', r.missing, verification);
}

function toOutcome(r: CriterionResult): Outcome {
  switch (r) {
    case 'met':
    case 'not_applicable':
      return 'met';
    case 'not_met':
      return 'not_met';
    case 'unknown':
      return 'unknown';
    case 'requires_review':
      return 'review';
  }
}

export function combine(logic: Logic, outcomes: Record<string, Outcome>): Outcome {
  if (typeof logic === 'string') {
    const o = outcomes[logic];
    if (!o) throw new Error(`Logic references unknown criterion "${logic}"`);
    return o;
  }
  if ('all' in logic) return andOutcome(logic.all.map((l) => combine(l, outcomes)));
  return orOutcome(logic.any.map((l) => combine(l, outcomes)));
}

export function deriveStatus(cls: Classification, criteria: CriterionEvaluation[]): ClassificationStatus {
  const logic: Logic = cls.logic ?? { all: cls.criteria.map((c) => c.id) };
  const outcomes = Object.fromEntries(criteria.map((c) => [c.ruleId, toOutcome(c.result)]));
  const overall = combine(logic, outcomes);
  switch (overall) {
    case 'met':
      return 'potential_match';
    case 'review':
      return 'legal_review_required';
    case 'unknown':
      return 'insufficient_information';
    case 'not_met': {
      // Would it pass if the applicant obtained the missing obtainable prerequisites (sponsor, job offer)?
      const relaxed = Object.fromEntries(
        criteria.map((c) => [c.ruleId, c.obtainable && c.result === 'not_met' ? ('met' as Outcome) : toOutcome(c.result)]),
      );
      return combine(logic, relaxed) === 'not_met' ? 'not_currently_qualified' : 'conditional_match';
    }
  }
}

function goalMatches(profile: ApplicantProfile, cls: Classification): boolean {
  return profile.goal.length === 0 || cls.goals.some((g) => (profile.goal as string[]).includes(g));
}

export function evaluateClassification(
  profile: ApplicantProfile,
  cls: Classification,
  registry: Registry,
  ctx: EvalContext,
): ClassificationEvaluation {
  const criteria = cls.criteria.map((c) => evaluateCriterion(c, ctx));
  const status = deriveStatus(cls, criteria);

  const petition = profile.immigrantPetition;
  const ownPetition =
    petition && (petition.classificationId === cls.id || (cls.visaBulletinCategory && petition.classificationId === cls.visaBulletinCategory))
      ? petition
      : null;

  const petitionReadiness = !ownPetition?.status
    ? 'not_assessed'
    : ownPetition.status === 'approved'
      ? 'petition_approved'
      : ownPetition.status === 'pending'
        ? 'petition_pending'
        : 'petition_denied';

  const visaNumberAvailability =
    cls.family !== 'immigrant'
      ? 'not_applicable'
      : ownPetition?.visaNumberAvailable === false
        ? 'unavailable'
        : ownPetition?.visaNumberAvailable === true
          ? 'available_reported'
          : 'verification_required';

  const missing = new Set(criteria.flatMap((c) => c.missingFacts));
  const label = (f: string) => registry.factLabels[f] ?? registry.factLabels[f.replace(/:details$/, '')] ?? f;

  return {
    classificationId: cls.id,
    classificationName: cls.name,
    shortName: cls.shortName,
    family: cls.family,
    status,
    goalMatch: goalMatches(profile, cls),
    petitionReadiness,
    visaNumberAvailability,
    // Restrictions are a separate layer and never change the classification status (T24).
    issuanceOrEntryRestrictions: profile.possibleEntryRestriction === true ? 'legal_review_required' : 'verification_required',
    admissibility: profile.potentialImmigrationIssue === true ? 'legal_review_required' : 'not_flagged',
    // A screening result never establishes work authorization (KB §1, T19).
    workAuthorization: 'not_established',
    dataVerification: criteria.some((c) => c.verificationRequired) ? 'verification_required' : 'current',
    rulesetVersion: registry.version,
    evaluatedAt: ctx.evaluatedAt,
    asOfDate: ctx.asOf,
    sponsor: cls.sponsor,
    duration: cls.duration,
    summary: cls.summary,
    criteria,
    missingInformation: [...missing].map(label),
    nextSteps: cls.nextSteps,
    futureNotes: criteria.filter((c) => c.result === 'not_met' && c.futureNote).map((c) => c.futureNote as string),
    sources: cls.sourceUrls,
    disclaimer: DISCLAIMER,
  };
}

function evaluateAdvisories(rules: AdvisoryRule[], ctx: EvalContext): Advisory[] {
  return rules
    .filter((a) => evalExpr(a.when, ctx).value === true)
    .map((a) => ({ id: a.id, severity: a.severity, message: a.message, sources: a.sourceUrls }));
}

/** Screens the applicant against every in-scope classification. Pure and deterministic. */
export function evaluateAll(profileInput: unknown, registry: Registry, opts: EvaluateOptions = {}): ScreeningReport {
  const profile = ApplicantProfile.parse(profileInput);
  const evaluatedAt = opts.evaluatedAt ?? new Date().toISOString().slice(0, 10);
  const ctx = buildContext(profile, registry, evaluatedAt);

  const selected = opts.only ? registry.classifications.filter((c) => opts.only!.includes(c.id)) : registry.classifications;
  const results = selected
    .map((cls) => evaluateClassification(profile, cls, registry, ctx))
    .sort((a, b) => Number(b.goalMatch) - Number(a.goalMatch) || STATUS_RANK[a.status] - STATUS_RANK[b.status]);

  return {
    rulesetVersion: registry.version,
    rulesetHash: registry.hash ?? null,
    evaluatedAt,
    asOfDate: ctx.asOf,
    results,
    outOfScope: registry.outOfScope
      .filter((o) => profile.goal.length === 0 || o.goals.some((g) => (profile.goal as string[]).includes(g)))
      .map(({ id, name, reason, sourceUrls }) => ({ id, name, reason, sourceUrls })),
    advisories: evaluateAdvisories(registry.advisories, ctx),
    nextQuestions: planNextQuestions(results),
    openQuestions: countOpenQuestions(results),
    disclaimer: DISCLAIMER,
  };
}

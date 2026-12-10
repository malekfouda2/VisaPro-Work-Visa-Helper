import { questions } from '@visapath/rulesets';
import { ApplicantProfile, isAnswered, setFact, getFact, type ApplicantProfileInput } from '@visapath/schema';
import { z } from 'zod/v4';

/**
 * The AI may only propose values for these profile paths — exactly the facts the question catalog asks about.
 * It can never write `derived.*`, criterion results, statuses, provenance or anything outside the catalog.
 */
export const PROPOSABLE_FACTS: readonly string[] = questions.map((q) => q.fact);

export const FactProposal = z.object({
  path: z.enum(PROPOSABLE_FACTS as [string, ...string[]]),
  /** JSON-encoded value (validated against the profile schema after generation). */
  valueJson: z.string(),
  /** Short verbatim quote from the source that supports the value. */
  quote: z.string(),
});
export type FactProposal = z.infer<typeof FactProposal>;

export interface AcceptedFact {
  path: string;
  value: unknown;
  quote: string;
  provenance: 'self_reported' | 'document_provided';
}

export interface RejectedFact {
  path: string;
  reason: 'not_allowed' | 'invalid_json' | 'schema_mismatch';
}

const MAX_QUOTE = 240;

/**
 * Validates proposals one by one against the full profile schema and merges the valid ones into a draft.
 * Nothing here is persisted: the applicant reviews and confirms proposals before the profile is saved.
 */
export function applyProposals(
  draft: ApplicantProfileInput,
  proposals: FactProposal[],
  provenance: AcceptedFact['provenance'],
): { merged: ApplicantProfileInput; accepted: AcceptedFact[]; rejected: RejectedFact[] } {
  let merged = structuredClone(draft) as Record<string, unknown>;
  const accepted: AcceptedFact[] = [];
  const rejected: RejectedFact[] = [];

  for (const p of proposals) {
    if (!PROPOSABLE_FACTS.includes(p.path)) {
      rejected.push({ path: p.path, reason: 'not_allowed' });
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(p.valueJson);
    } catch {
      rejected.push({ path: p.path, reason: 'invalid_json' });
      continue;
    }
    const candidate = setFact(merged, p.path, value);
    if (!ApplicantProfile.safeParse(candidate).success) {
      rejected.push({ path: p.path, reason: 'schema_mismatch' });
      continue;
    }
    merged = candidate;
    accepted.push({ path: p.path, value, quote: p.quote.slice(0, MAX_QUOTE), provenance });
  }
  return { merged: merged as ApplicantProfileInput, accepted, rejected };
}

/** Which catalog facts already have a value — sent to the model instead of the values themselves (minimization). */
export function knownFacts(profile: ApplicantProfileInput): string[] {
  return PROPOSABLE_FACTS.filter((f) => isAnswered(getFact(profile, f)));
}

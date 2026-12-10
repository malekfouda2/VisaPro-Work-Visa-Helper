import { AchievementType } from '@visapath/schema';
import { z } from 'zod/v4';
import type { LlmClient } from '../gateway';
import { redactPII, UNTRUSTED_DATA_RULES, wrapUntrusted } from '../safety';

export const EVIDENCE_PROMPT_VERSION = 'evidence-2026-12-10.1';

/** Evidence categories per classification (KB §2 O-1A, §4 EB-1A, EB-2 exceptional ability). */
export const EVIDENCE_CATEGORIES = {
  O1A: ['major_international_award', 'award', 'membership', 'published_material', 'judging', 'original_contribution', 'scholarly_authorship', 'critical_role', 'high_salary'],
  EB1A: ['major_international_award', 'award', 'membership', 'published_material', 'judging', 'original_contribution', 'scholarly_authorship', 'exhibition', 'critical_role', 'high_salary', 'commercial_success_performing_arts'],
  EB2_EXCEPTIONAL: ['academic_credential', 'ten_years_experience_letters', 'license_or_certification', 'remuneration_exceptional', 'professional_membership', 'peer_recognition'],
} as const satisfies Record<string, readonly AchievementType[]>;
export type EvidenceTarget = keyof typeof EVIDENCE_CATEGORIES;

const EvidenceOutput = z.object({
  items: z.array(
    z.object({
      index: z.number().int(),
      suggestedCategory: z.enum(AchievementType.options).nullable(),
      strength: z.enum(['weak', 'moderate', 'strong', 'unclear']),
      gaps: z.array(z.string()),
      evidenceToCollect: z.array(z.string()),
    }),
  ),
  overallNotes: z.array(z.string()),
});

const SYSTEM = `You help an immigration attorney's intake team organize an applicant's evidence. You do NOT decide whether the legal standard is met.

${UNTRUSTED_DATA_RULES}

For each numbered achievement: suggest the single closest regulatory category from the allowed list (or null), rate how well it is documented as described ("weak", "moderate", "strong", "unclear"), list gaps (e.g. "no independent press", "no evidence the award is national"), and list concrete documents to collect.
Rules: count categories, not exhibits; ordinary employment, certificates, GitHub activity or client testimonials alone are weak evidence of acclaim; never state that a standard is met; never estimate approval chances.`;

export interface EvidenceMap {
  target: EvidenceTarget;
  items: (z.infer<typeof EvidenceOutput>['items'][number] & { description: string })[];
  distinctCategories: number;
  overallNotes: string[];
  /** Always true: evidence mapping is an aid for attorney review, never a determination. */
  requiresAttorneyReview: true;
}

export async function mapEvidence(
  llm: LlmClient,
  achievements: readonly { type: AchievementType; description: string }[],
  target: EvidenceTarget,
): Promise<EvidenceMap> {
  const allowed: readonly string[] = EVIDENCE_CATEGORIES[target];
  const listing = achievements.map((a, i) => `${i}. [${a.type}] ${redactPII(a.description).text}`).join('\n');
  const res = await llm.structured({
    task: 'evidence_mapping',
    system: SYSTEM,
    schema: EvidenceOutput,
    content: [
      {
        type: 'text',
        text: `Target classification: ${target}\nAllowed categories: ${allowed.join(', ')}\n\n${wrapUntrusted('applicant_message', listing)}`,
      },
    ],
  });
  // Guardrails: drop out-of-range indexes and duplicates; null out categories outside the allowed list.
  const seen = new Set<number>();
  const items = res.data.items
    .filter((it) => it.index >= 0 && it.index < achievements.length && !seen.has(it.index) && seen.add(it.index))
    .map((it) => ({
      ...it,
      suggestedCategory: it.suggestedCategory && allowed.includes(it.suggestedCategory) ? it.suggestedCategory : null,
      description: achievements[it.index]!.description,
    }));
  const distinctCategories = new Set(
    items.filter((i) => i.suggestedCategory && i.strength !== 'weak').map((i) => i.suggestedCategory),
  ).size;
  return { target, items, distinctCategories, overallNotes: res.data.overallNotes, requiresAttorneyReview: true };
}

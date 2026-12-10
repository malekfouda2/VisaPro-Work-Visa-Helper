import type { ClassificationEvaluation, ClassificationStatus, ScreeningReport } from '@visapath/schema';
import { z } from 'zod/v4';
import { AiError, type LlmClient } from '../gateway';

export const EXPLANATION_PROMPT_VERSION = 'explanation-2026-12-10.1';

export const Explanation = z.object({
  overview: z.string(),
  pathways: z.array(
    z.object({
      classificationId: z.string(),
      headline: z.string(),
      explanation: z.string(),
      whatYouNeed: z.array(z.string()),
      citedSources: z.array(z.string()),
    }),
  ),
});
export type Explanation = z.infer<typeof Explanation>;

export interface ExplanationResult {
  explanation: Explanation;
  source: 'ai' | 'template';
  /** Guardrail findings that caused a fallback (for monitoring; never shown to users). */
  violations: string[];
}

const STATUS_WORDS: Record<ClassificationStatus, string> = {
  potential_match: 'Possible fit based on what you told us',
  conditional_match: 'Possible if a missing requirement is met',
  insufficient_information: 'We need more information',
  not_currently_qualified: 'Not a fit on the current facts',
  legal_review_required: 'Needs an attorney\'s review',
  out_of_scope: 'Not screened by this tool yet',
};

const SYSTEM = `You explain the output of a deterministic U.S. visa screening engine to applicants in plain language (about grade 8 reading level).

Hard rules:
- The engine's statuses and criterion results are final. Never change, soften, upgrade or contradict them, and never add pathways or criteria.
- Never say or imply that someone qualifies, is eligible, will be approved, or has a percentage/odds/likelihood of success. Never use the words "guarantee", "guaranteed", "odds", "chance", "probability" or "likelihood".
- This is preliminary screening, not legal advice. Mention attorney review where the engine marks legal review.
- Use only information in the engine output. Cite sources only from the URLs listed for that pathway.
- Write in the requested language. Keep each explanation under 120 words. Be warm and direct; no jargon without a short explanation.
- For "whatYouNeed", turn missing information and unmet criteria into short actionable items.`;

/** Compact, PII-free view of the report: statuses, criterion outcomes and reasons only. */
function compact(report: ScreeningReport, ids: string[]) {
  return {
    pathways: report.results
      .filter((r) => ids.includes(r.classificationId))
      .map((r) => ({
        classificationId: r.classificationId,
        name: r.classificationName,
        status: r.status,
        sponsor: r.sponsor,
        duration: r.duration,
        criteria: r.criteria.map((c) => ({ description: c.description, result: c.result, reason: c.reason })),
        missingInformation: r.missingInformation,
        futureNotes: r.futureNotes,
        workAuthorization: r.workAuthorization,
        sources: r.sources,
      })),
    advisories: report.advisories.map((a) => a.message),
  };
}

/** Which pathways to explain: goal-aligned first, skipping out-of-scope; capped to keep answers focused. */
export function selectPathways(report: ScreeningReport, limit = 8): string[] {
  return report.results
    .filter((r) => r.status !== 'out_of_scope')
    .slice(0, limit)
    .map((r) => r.classificationId);
}

const BANNED: { re: RegExp; label: string }[] = [
  { re: /\bguarantee(d|s)?\b/i, label: 'guarantee' },
  { re: /\b(odds|chances?|probability|likelihood|likely to be approved)\b/i, label: 'odds' },
  { re: /\d+(\.\d+)?\s?%/, label: 'percentage' },
  { re: /\byou (?:do |definitely )?qualify\b/i, label: 'you_qualify' },
  { re: /\byou(?: are|'re| will be) (?:eligible|approved|qualified)\b/i, label: 'you_are_eligible' },
  { re: /\b(?:will|would) (?:definitely |certainly )?be approved\b/i, label: 'will_be_approved' },
];

/** Post-generation checker: the explanation must stay faithful to the engine output. */
export function checkExplanation(exp: Explanation, report: ScreeningReport, ids: string[]): string[] {
  const v: string[] = [];
  const byId = new Map<string, ClassificationEvaluation>(report.results.map((r) => [r.classificationId, r]));
  const seen = new Set<string>();
  for (const p of exp.pathways) {
    const r = byId.get(p.classificationId);
    if (!r || !ids.includes(p.classificationId)) {
      v.push(`unknown_pathway:${p.classificationId}`);
      continue;
    }
    if (seen.has(p.classificationId)) v.push(`duplicate_pathway:${p.classificationId}`);
    seen.add(p.classificationId);
    for (const url of p.citedSources) {
      const allowed = new Set([...r.sources, ...r.criteria.flatMap((c) => c.sources)]);
      if (!allowed.has(url)) v.push(`foreign_source:${p.classificationId}`);
    }
    const text = [p.headline, p.explanation, ...p.whatYouNeed].join(' ');
    for (const b of BANNED) if (b.re.test(text)) v.push(`banned:${b.label}:${p.classificationId}`);
    if (p.explanation.length > 1500) v.push(`too_long:${p.classificationId}`);
  }
  for (const b of BANNED) if (b.re.test(exp.overview)) v.push(`banned:${b.label}:overview`);
  for (const id of ids) if (!seen.has(id)) v.push(`missing_pathway:${id}`);
  return v;
}

/** Deterministic fallback — always available, no third party involved. English; UI i18n translates fixed strings. */
export function templateExplanation(report: ScreeningReport, ids = selectPathways(report)): Explanation {
  const byId = new Map(report.results.map((r) => [r.classificationId, r]));
  return {
    overview:
      'Here is a preliminary screening of U.S. work pathways based on what you told us. It is not legal advice and not a decision on any application.',
    pathways: ids.map((id) => {
      const r = byId.get(id)!;
      const unmet = r.criteria.filter((c) => c.result === 'not_met').map((c) => c.reason);
      const review = r.criteria.filter((c) => c.result === 'requires_review').map((c) => c.description);
      const parts = [r.summary];
      if (unmet.length) parts.push(`Not met right now: ${unmet.join(' ')}`);
      if (review.length) parts.push(`Needs attorney review: ${review.join('; ')}.`);
      parts.push(`Sponsor: ${r.sponsor}`);
      return {
        classificationId: id,
        headline: `${r.shortName}: ${STATUS_WORDS[r.status]}`,
        explanation: parts.join(' '),
        whatYouNeed: [...r.missingInformation, ...r.futureNotes].slice(0, 8),
        citedSources: r.sources.slice(0, 2),
      };
    }),
  };
}

/**
 * AI explanation with guardrails. One retry with the violations as feedback; then the template.
 * Never throws for AI problems — the applicant always gets an explanation.
 */
export async function explainReport(
  llm: LlmClient | null,
  report: ScreeningReport,
  locale: string,
): Promise<ExplanationResult> {
  const ids = selectPathways(report);
  if (!llm) return { explanation: templateExplanation(report, ids), source: 'template', violations: [] };

  let feedback = '';
  const violations: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await llm.structured({
        task: 'result_explanation',
        system: SYSTEM,
        schema: Explanation,
        content: [
          {
            type: 'text',
            text: [
              `Language: ${locale}`,
              `Explain exactly these pathways, in this order: ${ids.join(', ')}`,
              `Engine output (JSON):\n${JSON.stringify(compact(report, ids))}`,
              feedback,
            ]
              .filter(Boolean)
              .join('\n\n'),
          },
        ],
      });
      const found = checkExplanation(res.data, report, ids);
      if (found.length === 0) return { explanation: res.data, source: 'ai', violations };
      violations.push(...found);
      feedback = `Your previous answer broke these rules: ${found.join(', ')}. Fix them.`;
    } catch (err) {
      if (!(err instanceof AiError)) throw err;
      violations.push(`ai_error:${err.code}`);
      break;
    }
  }
  return { explanation: templateExplanation(report, ids), source: 'template', violations };
}

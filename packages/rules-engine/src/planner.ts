import type { ClassificationEvaluation, NextQuestion } from '@visapath/schema';

/**
 * Deterministic "ask the highest-value question next" (KB §7.3.3).
 * A fact scores higher the more pathways it unblocks; goal-aligned pathways weigh double.
 * The LLM only phrases the question — it never chooses which facts matter.
 */
export function planNextQuestions(results: ClassificationEvaluation[], limit = 5): NextQuestion[] {
  const byFact = new Map<string, { unblocks: Set<string>; score: number }>();
  for (const r of results) {
    if (r.status !== 'insufficient_information' && r.status !== 'conditional_match') continue;
    const weight = r.goalMatch ? 2 : 1;
    for (const c of r.criteria) {
      if (c.result !== 'unknown') continue;
      for (const f of c.missingFacts) {
        const entry = byFact.get(f) ?? { unblocks: new Set<string>(), score: 0 };
        if (!entry.unblocks.has(r.classificationId)) {
          entry.unblocks.add(r.classificationId);
          entry.score += weight;
        }
        byFact.set(f, entry);
      }
    }
  }
  return [...byFact.entries()]
    .map(([fact, e]) => ({ fact, unblocks: [...e.unblocks].sort(), score: e.score }))
    .sort((a, b) => b.score - a.score || a.fact.localeCompare(b.fact))
    .slice(0, limit);
}

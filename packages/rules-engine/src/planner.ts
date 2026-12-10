import type { ClassificationEvaluation, NextQuestion } from '@visapath/schema';

/**
 * Deterministic "ask the highest-value question next" (KB §7.3.3).
 * A fact scores higher the more pathways it unblocks. When any pathway matching the person's goals is
 * still open, only those pathways are considered, so nobody is asked about routes they didn't choose.
 * The LLM only phrases the question — it never chooses which facts matter.
 */
function openFacts(results: ClassificationEvaluation[]) {
  const open = results.filter((r) => r.status === 'insufficient_information' || r.status === 'conditional_match');
  // Ask about the pathways the person said they want first; other pathways only once those are settled.
  const focus = open.some((r) => r.goalMatch) ? open.filter((r) => r.goalMatch) : open;
  const byFact = new Map<string, { unblocks: Set<string>; score: number }>();
  for (const r of focus) {
    for (const c of r.criteria) {
      if (c.result !== 'unknown') continue;
      for (const f of c.missingFacts) {
        const entry = byFact.get(f) ?? { unblocks: new Set<string>(), score: 0 };
        if (!entry.unblocks.has(r.classificationId)) {
          entry.unblocks.add(r.classificationId);
          entry.score += 1;
        }
        byFact.set(f, entry);
      }
    }
  }
  return byFact;
}

export function planNextQuestions(results: ClassificationEvaluation[], limit = 5): NextQuestion[] {
  return [...openFacts(results).entries()]
    .map(([fact, e]) => ({ fact, unblocks: [...e.unblocks].sort(), score: e.score }))
    .sort((a, b) => b.score - a.score || a.fact.localeCompare(b.fact))
    .slice(0, limit);
}

/** How many distinct facts are still unknown for the pathways in focus (drives "questions left"). */
export function countOpenQuestions(results: ClassificationEvaluation[]): number {
  return openFacts(results).size;
}

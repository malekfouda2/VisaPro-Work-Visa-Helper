import { evaluateAll } from '@visapath/rules-engine';
import { describe, expect, it } from 'vitest';
import { registry } from '../src';

const screen = (goal: string[]) => evaluateAll({ goal } as never, registry, { evaluatedAt: '2026-12-10' });

describe('question planner', () => {
  it('asks only about pathways matching the chosen goal while any is open', () => {
    const r = screen(['temporary_work']);
    const goalIds = new Set(r.results.filter((x) => x.goalMatch).map((x) => x.classificationId));
    expect(r.nextQuestions.length).toBeGreaterThan(0);
    for (const q of r.nextQuestions) for (const id of q.unblocks) expect(goalIds.has(id), `${q.fact} unblocks ${id}`).toBe(true);
  });

  it('reports the full number of open questions, not just the top few', () => {
    const r = screen(['temporary_work']);
    expect(r.openQuestions).toBeGreaterThanOrEqual(r.nextQuestions.length);
    expect(r.openQuestions).toBeGreaterThan(5);
  });

  it('with no goal every pathway is in focus, so there are at least as many open questions', () => {
    expect(screen([]).openQuestions).toBeGreaterThanOrEqual(screen(['temporary_work']).openQuestions);
  });
});

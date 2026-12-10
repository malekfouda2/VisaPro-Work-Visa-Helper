import type { Goal } from '@visapath/schema';

/** Landing choices are written in the applicant's words; several map onto the same engine goal. */
export const GOAL_CHOICES = [
  { key: 'employer', goals: ['temporary_work'] },
  { key: 'transfer', goals: ['temporary_work'] },
  { key: 'business', goals: ['business'] },
  { key: 'greenCard', goals: ['permanent_residence'] },
  { key: 'study', goals: ['study'] },
  { key: 'training', goals: ['training'] },
  { key: 'spouse', goals: ['dependent_work'] },
  { key: 'unsure', goals: [] },
] as const satisfies readonly { key: string; goals: readonly Goal[] }[];

export type GoalChoice = (typeof GOAL_CHOICES)[number]['key'];

export function goalsFor(choices: readonly string[]): Goal[] {
  const out = new Set<Goal>();
  for (const c of GOAL_CHOICES) if (choices.includes(c.key)) c.goals.forEach((g) => out.add(g));
  return [...out];
}

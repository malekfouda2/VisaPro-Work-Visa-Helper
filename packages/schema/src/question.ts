import { z } from 'zod';

/**
 * A deterministic intake question bound to one profile fact path.
 * The guided form renders these directly; the AI may only rephrase `prompt` (never change `fact` or `input`).
 */
export const QuestionInput = z.enum([
  'boolean',
  'number',
  'money_usd',
  'percent',
  'date',
  'text',
  'select',
  'country_multi',
  'education_list',
  'employment_list',
  'achievement_list',
]);
export type QuestionInput = z.infer<typeof QuestionInput>;

export const Question = z.object({
  fact: z.string(),
  /** Short label used in "what's missing" lists. */
  label: z.string(),
  /** Plain-language question (target ~grade 8 reading level). */
  prompt: z.string(),
  help: z.string().optional(),
  input: QuestionInput,
  options: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  /** Mark sensitive questions so the UI can offer "share with attorney only". */
  sensitive: z.boolean().default(false),
  /** Allow "I don't know" — always true; unknown is a valid answer. */
  allowUnknown: z.literal(true).default(true),
});
export type Question = z.infer<typeof Question>;
export type QuestionDef = z.input<typeof Question>;

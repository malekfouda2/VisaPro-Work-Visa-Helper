import type { Question } from '@visapath/schema';
import { z } from 'zod/v4';
import { AiError, type LlmClient } from '../gateway';

export const PHRASING_PROMPT_VERSION = 'phrasing-2026-12-10.1';

const Phrased = z.object({
  prompt: z.string(),
  help: z.string().nullable(),
  options: z.array(z.object({ value: z.string(), label: z.string() })).nullable(),
});

const SYSTEM = `You translate questions for a U.S. visa screening form into the requested language.
Keep the exact meaning. Do not add, remove or soften requirements. Keep technical terms (visa names, form numbers like I-140, "E-Verify", country codes) unchanged.
Use plain, friendly language at about grade 8 reading level. Translate option labels only; never change option values.`;

export interface PhrasedQuestion extends Question {
  phrasedBy: 'catalog' | 'ai';
}

/**
 * English uses the reviewed catalog text verbatim (deterministic, free). Other languages are translated by the model,
 * then checked: same option values, no URLs added, sane length. Any failure falls back to the English catalog text.
 */
export async function phraseQuestion(llm: LlmClient | null, question: Question, locale: string): Promise<PhrasedQuestion> {
  const fallback: PhrasedQuestion = { ...question, phrasedBy: 'catalog' };
  if (!llm || locale === 'en' || locale.startsWith('en-')) return fallback;
  try {
    const res = await llm.structured({
      task: 'question_phrasing',
      system: SYSTEM,
      schema: Phrased,
      content: [
        {
          type: 'text',
          text: `Language: ${locale}\nQuestion JSON:\n${JSON.stringify({ prompt: question.prompt, help: question.help ?? null, options: question.options ?? null })}`,
        },
      ],
    });
    const out = res.data;
    const sameOptions =
      JSON.stringify((question.options ?? []).map((o) => o.value)) === JSON.stringify((out.options ?? []).map((o) => o.value));
    const addedUrl = /https?:\/\//i.test(out.prompt + (out.help ?? '')) && !/https?:\/\//i.test(question.prompt + (question.help ?? ''));
    const tooLong = out.prompt.length > question.prompt.length * 4 + 40;
    if (!sameOptions || addedUrl || tooLong || out.prompt.trim() === '') return fallback;
    return {
      ...question,
      prompt: out.prompt,
      ...(out.help ? { help: out.help } : {}),
      ...(question.options && out.options ? { options: out.options } : {}),
      phrasedBy: 'ai',
    };
  } catch (err) {
    if (err instanceof AiError) return fallback;
    throw err;
  }
}

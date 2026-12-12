/**
 * DEMO MODE ONLY. A scripted stand-in for Claude so the chat and upload screens can be tried without
 * credentials or cost. It uses simple keyword rules, not AI, and says so in every reply. The API refuses
 * AI_PROVIDER=demo in production.
 */
import type { z } from 'zod/v4';
import { AiError, type AiTask, type LlmClient, type StructuredRequest, type StructuredResult } from './gateway';

const DEMO_NOTE = '(Demo mode: this reply is scripted, not real AI.)';

const COUNTRIES: [RegExp, string][] = [
  [/\begypt(ian)?\b/i, 'EG'], [/\bindia(n)?\b/i, 'IN'], [/\bcanad(a|ian)\b/i, 'CA'], [/\bmexic(o|an)\b/i, 'MX'],
  [/\baustralia(n)?\b/i, 'AU'], [/\bchile(an)?\b/i, 'CL'], [/\bsingapore(an)?\b/i, 'SG'], [/\b(british|uk|united kingdom)\b/i, 'GB'],
  [/\bgerman(y)?\b/i, 'DE'], [/\bchin(a|ese)\b/i, 'CN'], [/\bbrazil(ian)?\b/i, 'BR'], [/\bnigeria(n)?\b/i, 'NG'],
  [/\bpakistan(i)?\b/i, 'PK'], [/\b(filipino|philippines)\b/i, 'PH'], [/\bfran(ce|ch)\b/i, 'FR'], [/\bjapan(ese)?\b/i, 'JP'],
  [/\bkorea(n)?\b/i, 'KR'], [/\bjordan(ian)?\b/i, 'JO'], [/\bsaudi\b/i, 'SA'], [/\bspa(in|nish)\b/i, 'ES'],
];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function countryIn(text: string): string | null {
  for (const [re, code] of COUNTRIES) if (re.test(text)) return code;
  return null;
}

function snippet(text: string, re: RegExp): string {
  const m = re.exec(text);
  if (!m) return '';
  // Widen to whole words, stopping at sentence punctuation.
  let start = Math.max(0, m.index - 20);
  let end = Math.min(text.length, m.index + m[0].length + 30);
  while (start > 0 && /\S/.test(text[start - 1]!)) start--;
  while (end < text.length && /[^\s,.;]/.test(text[end]!)) end++;
  return text.slice(start, end).trim();
}

/** "June 2019" / "06/2019" → 2019-06-01; a bare year is left out (as the real prompt requires). */
function monthYear(text: string): string | null {
  const named = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(19|20)(\d{2})\b/i.exec(text);
  if (named) return `${named[2]}${named[3]}-${String(MONTHS.indexOf(named[1]!.toLowerCase().slice(0, 3)) + 1).padStart(2, '0')}-01`;
  const num = /\b(0?[1-9]|1[0-2])\/((19|20)\d{2})\b/.exec(text);
  if (num) return `${num[2]}-${num[1]!.padStart(2, '0')}-01`;
  return null;
}

function messageText(req: StructuredRequest<z.ZodType>): string {
  const all = req.content.map((b) => ('text' in b && typeof b.text === 'string' ? b.text : '')).join('\n');
  const m = /<applicant_message>\n([\s\S]*?)\n<\/applicant_message>/.exec(all);
  return m ? m[1]! : '';
}

function intake(req: StructuredRequest<z.ZodType>) {
  const text = messageText(req);
  const facts: { path: string; valueJson: string; quote: string }[] = [];
  const ask: string[] = [];

  const citizen = /\b(i'?m|i am|citizen of|from|nationality)\b[^.]{0,30}/i.exec(text);
  const cc = citizen ? countryIn(citizen[0]) : null;
  if (cc) facts.push({ path: 'citizenships', valueJson: JSON.stringify([cc]), quote: citizen![0].split(',')[0]!.trim() });

  if (/\b(no|don'?t have (an?|any)|without an?)\s+(job )?offer\b/i.test(text)) {
    facts.push({ path: 'hasUSJobOffer', valueJson: 'false', quote: snippet(text, /offer/i) });
  } else if (/\b(job offer|offer from|offered)\b/i.test(text)) {
    facts.push({ path: 'hasUSJobOffer', valueJson: 'true', quote: snippet(text, /offer/i) });
  }

  const degree = /\b(ph\.?d|doctorate|master'?s?|msc|m\.s\.|mba|ms|bachelor'?s?|bsc|b\.s\.|ba|bs)\b(?:\s+(?:degree\s+)?in\s+([a-z ]{2,40}?))?(?=[,.;]|\s+(?:from|in|at|and|\d)|$)/i.exec(text);
  if (degree) {
    const d = degree[1]!.toLowerCase();
    const level = /ph|doct/.test(d) ? 'doctorate' : /^(master|msc|m\.s|mba|ms)/.test(d) ? 'master' : 'bachelor';
    const field = (degree[2] ?? (/\bcs\b|computer/i.test(text) ? 'Computer Science' : '')).trim();
    const after = text.slice(degree.index);
    const eduCountry = [...after.matchAll(/\bin ([A-Z][a-z]+)/g)].map((m) => countryIn(m[0])).find(Boolean) ?? null;
    if (!eduCountry) ask.push('Which country did you earn your degree in?');
    else {
      facts.push({
        path: 'education',
        valueJson: JSON.stringify([{ level, field: field || 'Not stated', country: eduCountry, awardedOn: monthYear(after), stem: null }]),
        quote: snippet(text, new RegExp(degree[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')),
      });
      if (!monthYear(after)) ask.push('What month and year did you receive your degree?');
    }
  }

  const years = /\b(\d{1,2})\+?\s+years?\b/i.exec(text);
  if (years) ask.push(`You mentioned ${years[1]} years of experience. When did your current or first relevant job start (month and year), and who is the employer?`);

  const question = ask[0] ?? (facts.length === 0 ? 'Tell me a little about yourself: your citizenship, your highest degree, your work experience, and whether you have a U.S. job offer.' : null);
  return { facts, clarifyingQuestion: `${question ?? 'Thanks, please check the facts I picked up.'} ${DEMO_NOTE}` };
}

function documentExtraction() {
  // The file is not read in demo mode: return clearly labelled sample facts.
  return {
    facts: [
      { path: 'education', valueJson: JSON.stringify([{ level: 'master', field: 'Computer Science', country: 'EG', awardedOn: '2019-06-01', stem: true }]), quote: 'Sample: M.Sc. Computer Science, June 2019' },
      {
        path: 'employment',
        valueJson: JSON.stringify([{ occupation: 'Backend developer', employer: 'Sample Co.', country: 'EG', startedOn: '2019-09-01', endedOn: null, hoursPerWeek: 40, duties: ['Builds APIs'], progressiveResponsibility: null, relatedToTargetOccupation: true, relatedToUSEmployer: null, capacity: null }]),
        quote: 'Sample: Backend developer, Sample Co., Sept 2019 to present',
      },
    ],
    clarifyingQuestion: `Demo mode does not read your file. These are sample facts so you can see the review step. ${DEMO_NOTE}`,
  };
}

export class DemoLlmClient implements LlmClient {
  async structured<S extends z.ZodType>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>> {
    const handlers: Partial<Record<AiTask, () => unknown>> = {
      intake_extraction: () => intake(req),
      document_extraction: documentExtraction,
    };
    const handler = handlers[req.task];
    // Other tasks fall back to their built-in templates, exactly as when AI is unavailable.
    if (!handler) throw new AiError('unavailable', `demo mode has no script for ${req.task}`);
    await new Promise((r) => setTimeout(r, 600)); // feel like a network call
    const parsed = req.schema.safeParse(handler());
    if (!parsed.success) throw new AiError('invalid_output', 'demo output failed schema');
    return { data: parsed.data, model: 'demo', usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 }, latencyMs: 600, fellBack: false };
  }
}

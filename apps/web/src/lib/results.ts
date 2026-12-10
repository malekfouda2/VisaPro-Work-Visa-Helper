import type { ClassificationEvaluation, ClassificationStatus, CriterionResult } from '@visapath/schema';

/** Display order: what the applicant can act on first. */
export const GROUP_ORDER: ClassificationStatus[] = [
  'potential_match',
  'conditional_match',
  'legal_review_required',
  'insufficient_information',
  'not_currently_qualified',
];

export function groupResults(results: ClassificationEvaluation[]) {
  return GROUP_ORDER.map((status) => ({ status, items: results.filter((r) => r.status === status) })).filter((g) => g.items.length > 0);
}

/** Stamp ink per status (CSS custom property names from globals.css). */
export const STATUS_TONE: Record<ClassificationStatus, string> = {
  potential_match: 'met',
  conditional_match: 'cond',
  legal_review_required: 'review',
  insufficient_information: 'unknown',
  not_currently_qualified: 'unmet',
  out_of_scope: 'muted',
};

export const CRITERION_TONE: Record<CriterionResult, string> = {
  met: 'met',
  not_met: 'unmet',
  unknown: 'unknown',
  requires_review: 'review',
  not_applicable: 'muted',
};

/** Full cards for pathways worth acting on; the rest start compact. */
export const FULL_CARD: ReadonlySet<ClassificationStatus> = new Set(['potential_match', 'conditional_match', 'legal_review_required']);

/** Only the first few stamps animate in, so cards far down the page never wait on a long stagger. */
export const STAMP_ANIMATED = 6;

/** "uscis.gov/h-1b-specialty-occupations": distinct, readable labels for official links. */
export function sourceLabel(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    const last = u.pathname.split('/').filter(Boolean).pop() ?? '';
    const tail = decodeURIComponent(last).replace(/\.(html?|pdf)$/i, '');
    if (!tail) return host;
    return `${host}/${tail.length > 36 ? `${tail.slice(0, 35)}…` : tail}`;
  } catch {
    return url;
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

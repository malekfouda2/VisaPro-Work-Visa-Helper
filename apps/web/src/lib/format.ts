import type { Messages } from '@visapath/i18n';
import type { Question } from '@visapath/schema';
import { countryName } from './countries';

/** Human-readable answer for the "what we have so far" panel and the attorney preview. */
export function formatAnswer(q: Pick<Question, 'input' | 'options'>, value: unknown, locale: string, m: Messages): string {
  if (value === null || value === undefined || value === '') return m.common.dontKnow;
  switch (q.input) {
    case 'boolean':
      return value ? m.common.yes : m.common.no;
    case 'money_usd':
      return typeof value === 'number' ? new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value) : String(value);
    case 'percent':
      return typeof value === 'number' ? new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(value / 100) : String(value);
    case 'number':
      return typeof value === 'number' ? new Intl.NumberFormat(locale).format(value) : String(value);
    case 'date':
      return formatDate(String(value), locale);
    case 'country_multi':
      return Array.isArray(value) ? value.map((c) => countryName(String(c), locale)).join(', ') : String(value);
    case 'select':
      return q.options?.find((o) => o.value === value)?.label ?? String(value);
    case 'education_list':
      return Array.isArray(value)
        ? value.map((e: { level?: string; field?: string }) => [e.level ? (m.lists.educationLevels as Record<string, string>)[e.level] : '', e.field].filter(Boolean).join(', ')).join('; ')
        : '';
    case 'employment_list':
      return Array.isArray(value) ? value.map((e: { occupation?: string; employer?: string }) => [e.occupation, e.employer].filter(Boolean).join(', ')).join('; ') : '';
    case 'achievement_list':
      return Array.isArray(value)
        ? value.map((a: { type?: string }) => (a.type ? (m.lists.achievementTypes as Record<string, string>)[a.type] ?? a.type : '')).filter(Boolean).join('; ')
        : '';
    default:
      return String(value);
  }
}

export function formatDate(iso: string, locale: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(d);
}

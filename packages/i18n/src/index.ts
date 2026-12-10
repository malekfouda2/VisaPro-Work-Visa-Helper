import { ar } from './ar';
import { en, type Messages } from './en';
import { es } from './es';
import { fr } from './fr';
import { hi } from './hi';
import { pt } from './pt';
import { zh } from './zh';

export type { Messages };

/** Locales the UI ships. Must match the API's SUPPORTED_LOCALES. Non-English catalogs need native-speaker review before launch. */
export const LOCALES = ['en', 'es', 'ar', 'hi', 'zh', 'pt', 'fr'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  es: 'Español',
  ar: 'العربية',
  hi: 'हिन्दी',
  zh: '中文',
  pt: 'Português',
  fr: 'Français',
};

const RTL = new Set<Locale>(['ar']);
export const dirOf = (l: Locale): 'rtl' | 'ltr' => (RTL.has(l) ? 'rtl' : 'ltr');

export function isLocale(v: string | undefined | null): v is Locale {
  return !!v && (LOCALES as readonly string[]).includes(v);
}

const CATALOGS: Record<Locale, Messages> = { en, es, ar, hi, zh, pt, fr };
export function messagesFor(l: Locale): Messages {
  return CATALOGS[l];
}

/** "{n} answers" → "3 answers". Unknown placeholders stay visible so missing values are noticed in review. */
export function fmt(template: string, vars: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** Picks the best supported locale from an Accept-Language header. */
export function negotiate(header: string | null | undefined): Locale {
  if (!header) return DEFAULT_LOCALE;
  const ranked = header
    .split(',')
    .map((part) => {
      const [tag, ...params] = part.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      return { tag: (tag ?? '').toLowerCase(), q: q ? Number(q.slice(2)) || 0 : 1 };
    })
    .filter((x) => x.tag)
    .sort((a, b) => b.q - a.q);
  for (const { tag } of ranked) {
    const base = tag.split('-')[0];
    if (isLocale(base)) return base;
  }
  return DEFAULT_LOCALE;
}

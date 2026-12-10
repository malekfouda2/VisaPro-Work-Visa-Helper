'use client';

import { dirOf, type Locale, type Messages } from '@visapath/i18n';
import { createContext, useContext, type ReactNode } from 'react';

interface I18n {
  locale: Locale;
  m: Messages;
  dir: 'ltr' | 'rtl';
  /** Builds a link inside the current locale: href('/intake') → '/ar/intake'. */
  href: (path: string) => string;
}

const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ locale, messages, children }: { locale: Locale; messages: Messages; children: ReactNode }) {
  const value: I18n = { locale, m: messages, dir: dirOf(locale), href: (p) => `/${locale}${p === '/' ? '' : p}` };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error('useI18n outside I18nProvider');
  return v;
}

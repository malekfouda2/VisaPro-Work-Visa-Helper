'use client';

import { LOCALE_NAMES, LOCALES, type Locale } from '@visapath/i18n';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useI18n } from './i18n';

/** Public review copies (free hosting) show a standing notice; set at build time. */
const REVIEW_MODE = process.env.NEXT_PUBLIC_REVIEW_MODE === 'true';

export function SiteHeader() {
  const { m, href, locale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();

  function switchTo(next: Locale) {
    const rest = pathname.split('/').slice(2).join('/');
    const qs = search.toString();
    router.push(`/${next}${rest ? `/${rest}` : ''}${qs ? `?${qs}` : ''}`);
  }

  return (
    <header className="no-print border-b border-rule">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:start-3 focus:top-3 focus:z-10 focus:bg-sheet focus:px-3 focus:py-2">
        {m.nav.skip}
      </a>
      {REVIEW_MODE ? (
        <p role="note" className="bg-ink px-5 py-2 text-center text-sheet text-[0.92rem] font-semibold">
          {m.review.banner}
        </p>
      ) : null}
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3">
        <Link href={href('/')} className="text-ink no-underline text-[1.15rem] font-extrabold tracking-[-0.01em]">
          {m.nav.home}
        </Link>
        <nav className="flex items-center gap-5">
          <Link href={href('/data')} className="text-ink-2 hover:text-ink min-h-11 inline-flex items-center">
            {m.nav.yourData}
          </Link>
          <label className="inline-flex items-center gap-2 text-ink-2">
            <span className="sr-only">{m.nav.language}</span>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="12" cy="12" r="9" />
              <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
            </svg>
            <select
              value={locale}
              onChange={(e) => switchTo(e.target.value as Locale)}
              className="min-h-11 rounded-md border border-rule bg-transparent px-2 text-ink"
            >
              {LOCALES.map((l) => (
                <option key={l} value={l} lang={l}>
                  {LOCALE_NAMES[l]}
                </option>
              ))}
            </select>
          </label>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  const { m } = useI18n();
  return (
    <footer className="border-t border-rule mt-20">
      <div className="mx-auto max-w-6xl px-5 py-8">
        <p className="max-w-[72ch] text-ink-2 text-[0.92rem]">{m.disclaimer.long}</p>
      </div>
    </footer>
  );
}

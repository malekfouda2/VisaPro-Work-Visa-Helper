import '@fontsource-variable/public-sans';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import '../globals.css';
import { dirOf, isLocale, LOCALES, messagesFor } from '@visapath/i18n';
import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { I18nProvider } from '@/components/i18n';
import { SiteFooter, SiteHeader } from '@/components/SiteChrome';

/** Every page is rendered per request so it carries the CSP nonce set in middleware. */
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const m = messagesFor(locale);
  return {
    title: m.meta.title,
    description: m.meta.description,
    robots: process.env.NEXT_PUBLIC_REVIEW_MODE === 'true' ? { index: false, follow: false } : { index: true, follow: true },
    alternates: { languages: Object.fromEntries(LOCALES.map((l) => [l, `/${l}`])) },
  };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#edf1ed' };

export default async function LocaleLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <html lang={locale} dir={dirOf(locale)}>
      <body>
        <I18nProvider locale={locale} messages={messagesFor(locale)}>
          <Suspense>
            <SiteHeader />
          </Suspense>
          <main id="main" className="mx-auto max-w-6xl px-5 pt-10 sm:pt-14">
            {children}
          </main>
          <SiteFooter />
        </I18nProvider>
      </body>
    </html>
  );
}

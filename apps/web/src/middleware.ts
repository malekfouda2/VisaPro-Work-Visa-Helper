import { isLocale, negotiate } from '@visapath/i18n';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * 1. Every page lives under a locale prefix (/ar/...). Bare paths redirect to the best match for Accept-Language.
 * 2. A per-request nonce Content-Security-Policy: only this app's scripts run; no third-party origins at all.
 */
export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const first = pathname.split('/')[1];
  if (!isLocale(first)) {
    const locale = negotiate(req.headers.get('accept-language'));
    const url = req.nextUrl.clone();
    url.pathname = `/${locale}${pathname === '/' ? '' : pathname}`;
    url.search = search;
    return NextResponse.redirect(url);
  }

  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV !== 'production';
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');

  const headers = new Headers(req.headers);
  headers.set('x-nonce', nonce);
  headers.set('content-security-policy', csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('content-security-policy', csp);
  return res;
}

export const config = {
  // Not for API proxying, Next internals or static files.
  matcher: ['/((?!api/|_next/|favicon.ico|robots.txt|.*\\..*).*)'],
};

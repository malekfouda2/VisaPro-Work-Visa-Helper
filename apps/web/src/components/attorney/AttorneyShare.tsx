'use client';

import { fmt } from '@visapath/i18n';
import { getFact, isAnswered, type ApplicantProfile, type Question, type ScreeningReport } from '@visapath/schema';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import { formatAnswer } from '@/lib/format';
import { groupResults } from '@/lib/results';
import { useI18n } from '../i18n';
import { StatusStamp } from '../results/StatusStamp';
import { Button, LinkButton } from '../ui/Button';
import { Notice } from '../ui/Notice';

/** Shows exactly what the attorney will receive, then records a separate attorney_share consent. */
export function AttorneyShare() {
  const { m, locale, href } = useI18n();
  const evaluationId = useSearchParams().get('evaluation');
  const [profile, setProfile] = useState<ApplicantProfile | null>(null);
  const [catalog, setCatalog] = useState<Question[]>([]);
  const [report, setReport] = useState<ScreeningReport | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'session' | 'error'>('loading');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        if (!evaluationId) return setState('missing');
        const [p, qs, ev] = await Promise.all([api.getProfile(), api.questions(), api.evaluation(evaluationId)]);
        if (!p) return setState('missing');
        setProfile(p);
        setCatalog(qs.questions);
        setReport(ev.report);
        setState('ready');
      } catch (e) {
        setState(e instanceof ApiError && e.code === 'session' ? 'session' : e instanceof ApiError && e.code === 'not_found' ? 'missing' : 'error');
      }
    })();
  }, [evaluationId]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!agreed) return setError(m.consent.required);
    setBusy(true);
    setError(null);
    try {
      await api.consent('attorney_share', true);
      const h = await api.handoff();
      setSent(h.id);
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'rate_limited' ? m.errors.rateLimited : m.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  if (state === 'loading') return <p role="status" className="text-ink-2">{m.common.loading}</p>;
  if (state === 'session') return <Notice>{m.errors.session} <Link href={href('/')}>{m.landing.start}</Link></Notice>;
  if (state === 'missing') return <Notice>{m.attorney.needResults} <Link href={href('/intake')}>{m.results.answerMore}</Link></Notice>;
  if (state === 'error' || !profile || !report) return <Notice tone="error">{m.errors.generic}</Notice>;

  if (sent)
    return (
      <div className="max-w-2xl">
        <Notice tone="success">
          <p className="font-semibold">{m.attorney.sent}</p>
          <p className="mt-1">{fmt(m.attorney.reference, { ref: sent.slice(0, 8).toUpperCase() })}</p>
        </Notice>
        <p className="mt-4 text-ink-2">{m.attorney.sentNote}</p>
        <div className="mt-6 flex gap-3">
          <LinkButton href={href(`/results/${evaluationId}`)} variant="secondary">
            {m.results.title}
          </LinkButton>
          <LinkButton href={href('/data')} variant="quiet">
            {m.nav.yourData}
          </LinkButton>
        </div>
      </div>
    );

  const answered = catalog.filter((q) => isAnswered(getFact(profile, q.fact)));
  return (
    <form onSubmit={submit} noValidate className="max-w-3xl">
      <h1 className="text-[2rem] font-extrabold tracking-[-0.015em] leading-tight">{m.attorney.title}</h1>
      <p className="mt-3 text-ink-2 max-w-[60ch]">{m.attorney.lead}</p>

      <section aria-labelledby="share-what" className="mt-8 rounded-[var(--radius-sheet)] border border-rule bg-sheet p-5 sm:p-6">
        <h2 id="share-what" className="text-[1.2rem] font-bold">{m.attorney.shares}</h2>

        <h3 className="mt-5 font-semibold">{m.attorney.answers}</h3>
        <dl className="mt-2 grid gap-x-6 sm:grid-cols-2">
          {answered.map((q) => (
            <div key={q.fact} className="border-t border-rule py-2">
              <dt className="text-ink-2 text-[0.88rem]">{q.label}</dt>
              <dd className="font-medium break-words">{formatAnswer(q, getFact(profile, q.fact), locale, m)}</dd>
            </div>
          ))}
        </dl>

        <h3 className="mt-6 font-semibold">{m.attorney.results}</h3>
        <ul className="mt-2 flex flex-col gap-2">
          {groupResults(report.results).flatMap((g) =>
            g.items.map((r) => (
              <li key={r.classificationId} className="flex flex-wrap items-center justify-between gap-3 border-t border-rule py-2">
                <span className="font-medium">{r.shortName}</span>
                <StatusStamp status={r.status} />
              </li>
            )),
          )}
        </ul>
      </section>

      <label className="mt-6 flex cursor-pointer gap-3.5 rounded-[var(--radius-sheet)] border border-ink/60 bg-sheet px-4 py-4">
        <input type="checkbox" checked={agreed} onChange={(e) => (setAgreed(e.target.checked), setError(null))} className="mt-1 size-5 shrink-0 accent-ink" />
        <span className="font-semibold leading-snug">{m.attorney.consent}</span>
      </label>

      {error ? (
        <Notice tone="error" className="mt-4">
          {error}
        </Notice>
      ) : null}

      <Button type="submit" className="mt-6" disabled={busy} aria-busy={busy}>
        {m.attorney.submit}
      </Button>
    </form>
  );
}

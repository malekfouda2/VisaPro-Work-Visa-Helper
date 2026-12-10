'use client';

import { fmt } from '@visapath/i18n';
import type { ScreeningReport } from '@visapath/schema';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiError, type Explanation } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { FULL_CARD, groupResults, GROUP_ORDER, hostOf } from '@/lib/results';
import { useI18n } from '../i18n';
import { Button, LinkButton } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { PathwayCard } from './PathwayCard';

export function ResultsScreen({ id }: { id: string }) {
  const { m, locale, href } = useI18n();
  const [report, setReport] = useState<ScreeningReport | null>(null);
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'session'>('loading');

  useEffect(() => {
    let live = true;
    api
      .evaluation(id)
      .then((ev) => {
        if (!live) return;
        setReport(ev.report);
        setState('ready');
        // The explanation can take a few seconds with AI; results show first and the text fills in.
        api.explain(id, locale).then((x) => live && setExplanation(x)).catch(() => {});
      })
      .catch((e) => live && setState(e instanceof ApiError && e.code === 'session' ? 'session' : 'error'));
    return () => {
      live = false;
    };
  }, [id, locale]);

  if (state === 'loading') return <p role="status" className="text-ink-2">{m.results.loading}</p>;
  if (state === 'session') return <Notice>{m.errors.session} <Link href={href('/')}>{m.landing.start}</Link></Notice>;
  if (state === 'error' || !report) return <Notice tone="error">{m.results.error} <button type="button" className="underline" onClick={() => location.reload()}>{m.common.retry}</button></Notice>;

  // Pathways matching the goals chosen on the first screen lead; the rest wait in a collapsed section.
  const groups = groupResults(report.results.filter((r) => r.goalMatch));
  const others = report.results
    .filter((r) => !r.goalMatch)
    .sort((a, b) => GROUP_ORDER.indexOf(a.status) - GROUP_ORDER.indexOf(b.status));
  const explainedById = new Map((explanation?.explanation.pathways ?? []).map((p) => [p.classificationId, p]));
  const aiText = explanation?.source === 'ai';
  let cardIndex = 0;

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-14">
      <div className="min-w-0">
        <h1 className="text-display font-extrabold tracking-[-0.02em]">{m.results.title}</h1>
        <p className="mt-3 text-ink-2">{fmt(m.results.asOf, { date: formatDate(report.asOfDate, locale) })}</p>

        <Notice tone="warning" className="mt-6 max-w-[70ch]">
          {m.disclaimer.long}
        </Notice>

        {explanation ? (
          <div className="mt-6 max-w-[68ch]">
            <p className="text-[1.12rem] leading-relaxed" lang={aiText ? undefined : 'en'}>
              {explanation.explanation.overview}
            </p>
            {aiText ? <p className="mt-2 text-ink-2 text-[0.88rem]">{m.results.overviewAi}</p> : null}
          </div>
        ) : null}
        {locale !== 'en' ? <p className="mt-3 text-ink-2 text-[0.9rem]">{m.results.englishDetails}</p> : null}

        {report.advisories.length > 0 ? (
          <section aria-labelledby="notices" className="mt-8">
            <h2 id="notices" className="font-bold text-[1.1rem]">{m.results.notices}</h2>
            <ul className="mt-3 flex flex-col gap-2">
              {report.advisories.map((a) => (
                <li key={a.id}>
                  <Notice tone={a.severity === 'warning' ? 'warning' : 'info'}>
                    <span lang="en">{a.message}</span>
                  </Notice>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {groups.map((g) => (
          <section key={g.status} aria-labelledby={`g-${g.status}`} className="mt-12">
            <div className="border-b-2 border-ink pb-2">
              <h2 id={`g-${g.status}`} className="text-[1.5rem] font-extrabold tracking-[-0.01em]">
                {m.results.groups[g.status].title}
                <span className="ms-3 text-ink-2 text-[1rem] font-semibold">{fmt(m.results.count, { n: g.items.length })}</span>
              </h2>
              <p className="mt-1 text-ink-2">{m.results.groups[g.status].desc}</p>
            </div>
            <div className="mt-5 flex flex-col gap-5">
              {g.items.map((r) => (
                <PathwayCard
                  key={r.classificationId}
                  r={r}
                  explained={aiText ? explainedById.get(r.classificationId) : undefined}
                  index={cardIndex++}
                  compact={!FULL_CARD.has(r.status)}
                />
              ))}
            </div>
          </section>
        ))}

        {others.length > 0 ? (
          <section aria-labelledby="g-other" className="mt-12">
            <details>
              <summary className="cursor-pointer min-h-11">
                <h2 id="g-other" className="inline text-[1.2rem] font-bold">
                  {m.results.otherPathways.title} <span className="text-ink-2 text-[0.95rem] font-semibold">({others.length})</span>
                </h2>
              </summary>
              <p className="mt-2 text-ink-2">{m.results.otherPathways.desc}</p>
              <div className="mt-4 flex flex-col gap-3">
                {others.map((r) => (
                  <PathwayCard key={r.classificationId} r={r} explained={aiText ? explainedById.get(r.classificationId) : undefined} index={99} compact />
                ))}
              </div>
            </details>
          </section>
        ) : null}

        {report.outOfScope.length > 0 ? (
          <section aria-labelledby="g-oos" className="mt-12">
            <details>
              <summary className="cursor-pointer min-h-11">
                <h2 id="g-oos" className="inline text-[1.2rem] font-bold">
                  {m.results.groups.out_of_scope.title} <span className="text-ink-2 text-[0.95rem] font-semibold">({report.outOfScope.length})</span>
                </h2>
              </summary>
              <p className="mt-2 text-ink-2">{m.results.groups.out_of_scope.desc}</p>
              <ul className="mt-3 flex flex-col gap-2" lang="en">
                {report.outOfScope.map((o) => (
                  <li key={o.id} className="text-[0.95rem]">
                    <span className="font-semibold">{o.name}</span>
                    {o.sourceUrls[0] ? (
                      <>
                        {' — '}
                        <a href={o.sourceUrls[0]} target="_blank" rel="noopener noreferrer">
                          {hostOf(o.sourceUrls[0])}
                        </a>
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
            </details>
          </section>
        ) : null}
      </div>

      <aside className="no-print lg:sticky lg:top-6 lg:self-start flex flex-col gap-3">
        <LinkButton href={href(`/attorney?evaluation=${id}`)}>{m.results.attorney}</LinkButton>
        <Button variant="secondary" onClick={() => window.print()}>
          {m.results.print}
        </Button>
        <LinkButton href={href('/intake')} variant="secondary">
          {m.results.answerMore}
        </LinkButton>
      </aside>
    </div>
  );
}

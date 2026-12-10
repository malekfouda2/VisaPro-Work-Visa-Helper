'use client';

import type { ClassificationEvaluation } from '@visapath/schema';
import type { Explanation } from '@/lib/api';
import { CRITERION_TONE, sourceLabel, STAMP_ANIMATED } from '@/lib/results';
import { useI18n } from '../i18n';
import { StatusStamp } from './StatusStamp';

const MARK: Record<string, string> = { met: '✓', unmet: '✕', unknown: '?', review: '§', muted: '–' };

export function PathwayCard({
  r,
  explained,
  index,
  compact = false,
}: {
  r: ClassificationEvaluation;
  explained?: Explanation['explanation']['pathways'][number];
  index: number;
  /** Compact: only the header (name, kind, stamp) shows; everything else is behind "Show details". */
  compact?: boolean;
}) {
  const { m } = useI18n();
  const checklistId = `chk-${r.classificationId}`;
  const missing = explained?.whatYouNeed.length ? explained.whatYouNeed : r.missingInformation;
  const body = (
    <>
      <p className="mt-4 max-w-[68ch]" lang={explained ? undefined : 'en'}>
        {explained?.explanation ?? r.summary}
      </p>

      <dl className="mt-5 grid gap-x-8 gap-y-3 sm:grid-cols-2 text-[0.95rem]">
        <div>
          <dt className="text-ink-2">{m.results.sponsor}</dt>
          <dd lang="en">{r.sponsor}</dd>
        </div>
        <div>
          <dt className="text-ink-2">{m.results.duration}</dt>
          <dd lang="en">{r.duration}</dd>
        </div>
      </dl>

      {missing.length > 0 ? (
        <div className="mt-5">
          <h4 className="font-semibold">{m.results.missing}</h4>
          <ul className="mt-1.5 list-disc ps-5 marker:text-ink-2 flex flex-col gap-1" lang={explained?.whatYouNeed.length ? undefined : 'en'}>
            {missing.slice(0, 8).map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <details className="mt-5 group">
        <summary className="cursor-pointer min-h-11 inline-flex items-center font-semibold text-cond underline underline-offset-4" aria-controls={checklistId}>
          {m.results.criteria.show}
        </summary>
        <div id={checklistId} className="mt-2">
          <h4 className="sr-only">{m.results.criteria.title}</h4>
          <ul className="flex flex-col divide-y divide-rule border-y border-rule">
            {r.criteria
              .filter((c) => c.result !== 'not_applicable')
              .map((c) => {
                const tone = CRITERION_TONE[c.result];
                return (
                  <li key={c.ruleId} className="flex gap-3 py-3">
                    <span className="mark mt-0.5 w-5 shrink-0 text-center font-bold" data-tone={tone} aria-hidden="true">
                      {MARK[tone]}
                    </span>
                    <div className="min-w-0">
                      <p className="font-medium leading-snug" lang="en">
                        {c.description}
                      </p>
                      <p className="mt-0.5 text-[0.92rem]">
                        <span className="mark font-semibold" data-tone={tone}>
                          {m.results.criteria[c.result]}
                        </span>
                        <span className="text-ink-2" lang="en">
                          {' '}
                          — {c.reason}
                        </span>
                      </p>
                    </div>
                  </li>
                );
              })}
          </ul>
        </div>
      </details>

      {r.sources.length > 0 ? (
        <div className="mt-4 text-[0.92rem]">
          <span className="text-ink-2">{m.results.sources}: </span>
          {r.sources.map((s, i) => (
            <span key={s}>
              {i > 0 ? ', ' : null}
              <a href={s} target="_blank" rel="noopener noreferrer">
                {sourceLabel(s)}
              </a>
            </span>
          ))}
        </div>
      ) : null}
    </>
  );
  return (
    <article aria-labelledby={`t-${r.classificationId}`} className={`rounded-[var(--radius-sheet)] border border-rule bg-sheet break-inside-avoid ${compact ? "px-5 py-4" : "p-5 sm:p-6"}`}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h3 id={`t-${r.classificationId}`} className="text-[1.35rem] font-extrabold tracking-[-0.01em] leading-tight">
            {r.shortName}
          </h3>
          <p className="mt-1 text-ink-2 text-[0.95rem] leading-snug" lang="en">
            {r.classificationName}
          </p>
          <p className="mt-0.5 text-ink-2 text-[0.88rem] font-semibold">{r.family === 'immigrant' ? m.results.longTerm : m.results.temporary}</p>
        </div>
        <StatusStamp status={r.status} index={index} land={index < STAMP_ANIMATED} />
      </header>

      {compact ? (
        <details className="mt-3">
          <summary className="cursor-pointer min-h-11 inline-flex items-center font-semibold text-cond underline underline-offset-4">{m.results.details}</summary>
          {body}
        </details>
      ) : (
        body
      )}
    </article>
  );
}

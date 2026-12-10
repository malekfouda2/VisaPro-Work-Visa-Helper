'use client';

import { getFact, isAnswered, type ApplicantProfileInput, type Question } from '@visapath/schema';
import { formatAnswer } from '@/lib/format';
import { useI18n } from '../i18n';

export function FactsPanel({ profile, questions, onChange }: { profile: ApplicantProfileInput; questions: Question[]; onChange: (fact: string) => void }) {
  const { m, locale } = useI18n();
  const answered = questions.filter((q) => isAnswered(getFact(profile, q.fact)));
  return (
    <section aria-labelledby="facts-title" className="rounded-[var(--radius-sheet)] border border-rule bg-sheet p-5">
      <h2 id="facts-title" className="font-bold text-[1.05rem]">
        {m.intake.facts.title}
      </h2>
      {answered.length === 0 ? (
        <p className="mt-2 text-ink-2 text-[0.95rem]">{m.intake.facts.empty}</p>
      ) : (
        <dl className="mt-3 flex flex-col divide-y divide-rule">
          {answered.map((q) => (
            <div key={q.fact} className="flex items-start justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <dt className="text-ink-2 text-[0.86rem] leading-snug">{q.label}</dt>
                <dd className="font-medium leading-snug break-words">{formatAnswer(q, getFact(profile, q.fact), locale, m)}</dd>
              </div>
              <button type="button" onClick={() => onChange(q.fact)} className="shrink-0 min-h-9 text-cond underline underline-offset-4 text-[0.92rem]">
                {m.common.change}
                <span className="sr-only">: {q.label}</span>
              </button>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

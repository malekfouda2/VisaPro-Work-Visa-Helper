'use client';

import { fmt } from '@visapath/i18n';
import type { Question } from '@visapath/schema';
import { useState } from 'react';
import type { Proposal } from '@/lib/api';
import { formatAnswer } from '@/lib/format';
import { useI18n } from '../i18n';
import { Button } from '../ui/Button';

/** AI proposals are never saved directly: the applicant keeps or unticks each one, then confirms. */
export function ProposalReview({
  proposals,
  questions,
  busy,
  onConfirm,
}: {
  proposals: Proposal[];
  questions: Record<string, Question>;
  busy: boolean;
  onConfirm: (kept: Proposal[]) => void;
}) {
  const { m, locale } = useI18n();
  const [kept, setKept] = useState<boolean[]>(() => proposals.map(() => true));
  return (
    <fieldset className="rounded-[var(--radius-sheet)] border border-ink/70 bg-sheet p-4">
      <legend className="px-1 font-semibold">{m.chat.proposals}</legend>
      <ul className="flex flex-col divide-y divide-rule">
        {proposals.map((p, i) => {
          const q = questions[p.path];
          return (
            <li key={`${p.path}-${i}`}>
              <label className="flex cursor-pointer gap-3 py-3">
                <input type="checkbox" className="mt-1 size-5 shrink-0 accent-ink" checked={kept[i]} onChange={(e) => setKept(kept.map((k, j) => (j === i ? e.target.checked : k)))} />
                <span className="flex min-w-0 flex-col">
                  <span className="text-ink-2 text-[0.88rem]">{q?.label ?? p.path}</span>
                  <span className="font-semibold break-words">{q ? formatAnswer(q, p.value, locale, m) : JSON.stringify(p.value)}</span>
                  {p.quote ? (
                    <span className="mt-0.5 text-ink-2 text-[0.9rem] italic break-words">
                      {fmt(p.provenance === 'document_provided' ? m.chat.fromDocument : m.chat.quote, { quote: p.quote })}
                    </span>
                  ) : null}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <Button className="mt-3" disabled={busy || !kept.some(Boolean)} onClick={() => onConfirm(proposals.filter((_, i) => kept[i]))}>
        {m.chat.confirm}
      </Button>
    </fieldset>
  );
}

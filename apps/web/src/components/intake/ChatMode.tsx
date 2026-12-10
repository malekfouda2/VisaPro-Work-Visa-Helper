'use client';

import { fmt } from '@visapath/i18n';
import type { Question } from '@visapath/schema';
import { useState, type FormEvent } from 'react';
import { api, ApiError, type Proposal, type ProposalResponse } from '@/lib/api';
import { useI18n } from '../i18n';
import { Button } from '../ui/Button';
import { Field, inputClass } from '../ui/Field';
import { Notice } from '../ui/Notice';
import { ProposalReview } from './ProposalReview';

interface Turn {
  message: string;
  response: ProposalResponse | null;
  added: number | null;
}

export function ChatMode({ questions, onConfirm, onAiUnavailable }: { questions: Record<string, Question>; onConfirm: (p: Proposal[]) => Promise<void>; onAiUnavailable: () => void }) {
  const { m, locale } = useI18n();
  const [text, setText] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(e: FormEvent) {
    e.preventDefault();
    const message = text.trim();
    if (!message) return;
    setBusy(true);
    setError(null);
    try {
      const response = await api.intake(message, locale);
      setTurns((t) => [...t, { message, response, added: null }]);
      setText('');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ai_unavailable') onAiUnavailable();
      setError(err instanceof ApiError && err.code === 'rate_limited' ? m.errors.rateLimited : err instanceof ApiError && err.code === 'ai_unavailable' ? m.intake.aiUnavailable : m.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  async function confirm(i: number, kept: Proposal[]) {
    setBusy(true);
    try {
      await onConfirm(kept);
      setTurns((t) => t.map((turn, j) => (j === i ? { ...turn, added: kept.length } : turn)));
    } catch {
      setError(m.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {turns.map((turn, i) => (
        <div key={i} className="flex flex-col gap-3">
          <p className="self-end max-w-[85%] rounded-[var(--radius-sheet)] bg-ink/[0.06] px-4 py-3 whitespace-pre-wrap">{turn.message}</p>
          {turn.response && turn.response.proposals.length === 0 ? <p className="text-ink-2">{m.chat.nothing}</p> : null}
          {turn.response && turn.response.proposals.length > 0 && turn.added === null ? (
            <ProposalReview proposals={turn.response.proposals} questions={questions} busy={busy} onConfirm={(kept) => confirm(i, kept)} />
          ) : null}
          {turn.added !== null ? <Notice tone="success">{fmt(m.chat.added, { n: turn.added })}</Notice> : null}
          {turn.response?.clarifyingQuestion ? (
            <p>
              <span className="font-semibold">{m.chat.clarify}</span> {turn.response.clarifyingQuestion}
            </p>
          ) : null}
        </div>
      ))}

      <form onSubmit={send} className="flex flex-col gap-3">
        <Field label={m.chat.label} help={m.chat.help}>
          {({ id, describedBy }) => (
            <textarea id={id} aria-describedby={describedBy} rows={5} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} className={`${inputClass} py-2`} />
          )}
        </Field>
        <p className="text-ink-2 text-[0.9rem]">{m.chat.privacy}</p>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div className="flex items-center gap-4">
          <Button type="submit" disabled={busy || !text.trim()} aria-busy={busy}>
            {m.chat.send}
          </Button>
          {busy ? (
            <span role="status" className="text-ink-2">
              {m.chat.reading}
            </span>
          ) : null}
        </div>
      </form>
    </div>
  );
}

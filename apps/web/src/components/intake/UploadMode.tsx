'use client';

import type { Question } from '@visapath/schema';
import { fmt } from '@visapath/i18n';
import { useState, type FormEvent } from 'react';
import { api, ApiError, type Proposal, type ProposalResponse } from '@/lib/api';
import { useI18n } from '../i18n';
import { Button } from '../ui/Button';
import { Field, inputClass } from '../ui/Field';
import { Notice } from '../ui/Notice';
import { ProposalReview } from './ProposalReview';

const MAX_BYTES = 10 * 1024 * 1024;
const TYPES = ['application/pdf', 'image/png', 'image/jpeg'];
const KINDS = ['cv', 'degree', 'offer_letter', 'pay_record', 'other'] as const;

export function UploadMode({ questions, onConfirm, onAiUnavailable }: { questions: Record<string, Question>; onConfirm: (p: Proposal[]) => Promise<void>; onAiUnavailable: () => void }) {
  const { m } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<(typeof KINDS)[number]>('cv');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ProposalResponse | null>(null);
  const [added, setAdded] = useState<number | null>(null);

  function pick(f: File | null) {
    setResult(null);
    setAdded(null);
    setError(null);
    if (f && !TYPES.includes(f.type)) return setError(m.upload.wrongType), setFile(null);
    if (f && f.size > MAX_BYTES) return setError(m.upload.tooBig), setFile(null);
    setFile(f);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await api.upload(file, kind));
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'server';
      if (code === 'ai_unavailable') onAiUnavailable();
      setError(
        {
          document_rejected: m.upload.rejected,
          document_type: m.upload.wrongType,
          document_too_large: m.upload.tooBig,
          scan_unavailable: m.upload.scanDown,
          ai_unavailable: m.intake.aiUnavailable,
          rate_limited: m.errors.rateLimited,
        }[code as string] ?? m.errors.generic,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={submit} className="flex flex-col gap-5 max-w-xl">
        <Field label={m.upload.file} help={m.upload.fileHelp}>
          {({ id, describedBy }) => (
            <input
              id={id}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
              aria-describedby={describedBy}
              onChange={(e) => pick(e.target.files?.[0] ?? null)}
              className="block w-full text-[0.95rem] file:me-3 file:min-h-11 file:rounded-md file:border file:border-rule-strong file:bg-sheet file:px-4 file:font-semibold file:text-ink"
            />
          )}
        </Field>
        <Field label={m.upload.kind}>
          {({ id }) => (
            <select id={id} value={kind} onChange={(e) => setKind(e.target.value as (typeof KINDS)[number])} className={inputClass}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {m.upload.kinds[k]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <p className="text-ink-2 text-[0.92rem]">{m.upload.notKept}</p>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div className="flex items-center gap-4">
          <Button type="submit" disabled={busy || !file} aria-busy={busy}>
            {m.upload.submit}
          </Button>
          {busy ? (
            <span role="status" className="text-ink-2">
              {m.upload.reading}
            </span>
          ) : null}
        </div>
      </form>

      {result && result.proposals.length === 0 ? <p className="text-ink-2">{m.chat.nothing}</p> : null}
      {result && result.proposals.length > 0 && added === null ? (
        <ProposalReview
          proposals={result.proposals}
          questions={questions}
          busy={busy}
          onConfirm={async (kept) => {
            setBusy(true);
            try {
              await onConfirm(kept);
              setAdded(kept.length);
            } catch {
              setError(m.errors.generic);
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : null}
      {added !== null ? <Notice tone="success">{fmt(m.chat.added, { n: added })}</Notice> : null}
      {result?.clarifyingQuestion ? (
        <p>
          <span className="font-semibold">{m.chat.clarify}</span> {result.clarifyingQuestion}
        </p>
      ) : null}
    </div>
  );
}

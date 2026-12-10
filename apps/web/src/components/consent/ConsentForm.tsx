'use client';

import { setFact } from '@visapath/schema';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError } from '@/lib/api';
import { goalsFor } from '@/lib/goals';
import { useI18n } from '../i18n';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';

function Choice({ checked, onChange, disabled, label, help, required }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string; help: ReactNode; required?: boolean }) {
  return (
    <label className={`flex gap-3.5 rounded-[var(--radius-sheet)] border border-rule bg-sheet px-4 py-4 ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        required={required}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 size-5 shrink-0 accent-ink"
      />
      <span className="flex flex-col gap-1">
        <span className="font-semibold leading-snug">{label}</span>
        <span className="text-ink-2 text-[0.94rem] leading-relaxed">{help}</span>
      </span>
    </label>
  );
}

export function ConsentForm() {
  const { m, href, locale } = useI18n();
  const router = useRouter();
  const goals = (useSearchParams().get('goals') ?? '').split(',').filter(Boolean);
  const [data, setData] = useState(false);
  const [ai, setAi] = useState(false);
  const [docs, setDocs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!data) {
      setError(m.consent.required);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      try {
        await api.currentSession();
      } catch (err) {
        if (!(err instanceof ApiError && err.code === 'session')) throw err;
        await api.createSession(locale);
      }
      await api.consent('data_processing', true);
      await api.consent('ai_processing', ai);
      await api.consent('document_processing', ai && docs);
      const existing = (await api.getProfile()) ?? {};
      await api.saveProfile(setFact(existing, 'goal', goalsFor(goals)));
      router.push(href('/intake'));
    } catch (err) {
      setBusy(false);
      setError(err instanceof ApiError && err.code === 'rate_limited' ? m.errors.rateLimited : m.consent.error);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="max-w-2xl">
      <h1 className="text-[2rem] font-extrabold tracking-[-0.015em] leading-tight">{m.consent.title}</h1>
      <p className="mt-3 text-ink-2 max-w-[60ch]">{m.consent.lead}</p>

      <div className="mt-8 flex flex-col gap-3">
        <Choice checked={data} onChange={(v) => (setData(v), setError(null))} label={m.consent.data.label} help={m.consent.data.help} required />
        <Choice
          checked={ai}
          onChange={(v) => {
            setAi(v);
            if (!v) setDocs(false);
          }}
          label={`${m.consent.ai.label} (${m.common.optional})`}
          help={m.consent.ai.help}
        />
        <Choice checked={docs} onChange={setDocs} disabled={!ai} label={`${m.consent.docs.label} (${m.common.optional})`} help={m.consent.docs.help} />
      </div>

      {error ? (
        <Notice tone="error" className="mt-5">
          {error}
        </Notice>
      ) : null}

      <div className="mt-8 flex flex-wrap items-center gap-4">
        <Button type="submit" disabled={busy} aria-busy={busy}>
          {busy ? m.common.loading : m.consent.submit}
        </Button>
      </div>
    </form>
  );
}

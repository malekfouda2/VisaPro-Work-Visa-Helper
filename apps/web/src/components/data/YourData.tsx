'use client';

import { fmt } from '@visapath/i18n';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useI18n } from '../i18n';
import { Button, LinkButton } from '../ui/Button';
import { inputClass } from '../ui/Field';
import { Notice } from '../ui/Notice';

export function YourData() {
  const { m, href, locale } = useI18n();
  const [state, setState] = useState<'loading' | 'ready' | 'none' | 'deleted' | 'error'>('loading');
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmId = useId();
  const word = m.data.deleteWord;

  useEffect(() => {
    api
      .currentSession()
      .then((s) => {
        setExpiresAt(s.expiresAt);
        setState('ready');
      })
      .catch((e) => setState(e instanceof ApiError && e.code === 'session' ? 'none' : 'error'));
  }, []);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const data = await api.exportData();
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `visapath-data-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'rate_limited' ? m.errors.rateLimited : m.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  async function destroy(e: FormEvent) {
    e.preventDefault();
    if (confirm.trim() !== word) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteSession();
      setState('deleted');
    } catch {
      setError(m.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-2xl">
      <h1 className="text-[2rem] font-extrabold tracking-[-0.015em] leading-tight">{m.data.title}</h1>
      <p className="mt-3 text-ink-2 max-w-[60ch]">{m.data.lead}</p>

      {state === 'loading' ? <p role="status" className="mt-6 text-ink-2">{m.common.loading}</p> : null}
      {state === 'none' ? (
        <div className="mt-6">
          <Notice>{m.data.none}</Notice>
          <LinkButton href={href('/')} className="mt-5">
            {m.landing.start}
          </LinkButton>
        </div>
      ) : null}
      {state === 'deleted' ? (
        <div className="mt-6">
          <Notice tone="success">{m.data.deleted}</Notice>
          <LinkButton href={href('/')} variant="secondary" className="mt-5">
            {m.nav.home}
          </LinkButton>
        </div>
      ) : null}
      {state === 'error' ? <Notice tone="error" className="mt-6">{m.errors.generic}</Notice> : null}

      {state === 'ready' ? (
        <>
          {expiresAt ? <p className="mt-2 text-ink-2 text-[0.95rem]">{fmt(m.data.expires, { date: formatDate(expiresAt.slice(0, 10), locale) })}</p> : null}

          <section aria-labelledby="export-h" className="mt-8 border-t border-rule pt-6">
            <h2 id="export-h" className="text-[1.2rem] font-bold">{m.data.export}</h2>
            <p className="mt-1 text-ink-2">{m.data.exportHelp}</p>
            <Button variant="secondary" className="mt-4" disabled={busy} onClick={download}>
              {m.data.export}
            </Button>
          </section>

          <section aria-labelledby="delete-h" className="mt-10 border-t border-rule pt-6">
            <h2 id="delete-h" className="text-[1.2rem] font-bold">{m.data.delete}</h2>
            <p className="mt-1 text-ink-2">{m.data.deleteHelp}</p>
            <form onSubmit={destroy} className="mt-4 flex flex-col gap-3 max-w-sm">
              <label htmlFor={confirmId} className="font-semibold">
                {fmt(m.data.deleteConfirm, { word })}
              </label>
              <input id={confirmId} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" spellCheck={false} className={inputClass} />
              <Button type="submit" variant="danger" disabled={busy || confirm.trim() !== word}>
                {m.data.delete}
              </Button>
            </form>
          </section>

          {error ? (
            <Notice tone="error" className="mt-6">
              {error}
            </Notice>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

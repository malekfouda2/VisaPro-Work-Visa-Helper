'use client';

import { fmt } from '@visapath/i18n';
import { getFact, setFact, type ApplicantProfileInput, type Question } from '@visapath/schema';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, type Consent, type ConsentKind, type Proposal } from '@/lib/api';
import { useI18n } from '../i18n';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { ChatMode } from './ChatMode';
import { FactsPanel } from './FactsPanel';
import { QuestionField } from './QuestionField';
import { UploadMode } from './UploadMode';

type Mode = 'form' | 'chat' | 'upload';
/** Review copies have no malware scanner, so the API refuses uploads and the tab is hidden. */
const MODES: readonly Mode[] = process.env.NEXT_PUBLIC_REVIEW_MODE === 'true' ? ['form', 'chat'] : ['form', 'chat', 'upload'];

export function IntakeScreen() {
  const { m, href, locale } = useI18n();
  const router = useRouter();
  const [state, setState] = useState<'loading' | 'ready' | 'no_session' | 'error'>('loading');
  const [profile, setProfile] = useState<ApplicantProfileInput>({});
  const [catalog, setCatalog] = useState<Question[]>([]);
  const [next, setNext] = useState<string[]>([]);
  const [openCount, setOpenCount] = useState(0);
  const [consents, setConsents] = useState<Partial<Record<ConsentKind, boolean>>>({});
  const [mode, setMode] = useState<Mode>('form');
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [translated, setTranslated] = useState<Record<string, Question>>({});
  const [aiDown, setAiDown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedTick, setSavedTick] = useState(0);
  const questionRef = useRef<HTMLDivElement>(null);

  const byFact = useMemo(() => Object.fromEntries(catalog.map((q) => [q.fact, q])), [catalog]);

  const plan = useCallback(async (p: ApplicantProfileInput) => {
    const report = await api.preview(p);
    setNext(report.nextQuestions.map((q) => q.fact));
    setOpenCount(report.openQuestions);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await api.currentSession();
      } catch (e) {
        setState(e instanceof ApiError && e.code === 'session' ? 'no_session' : 'error');
        return;
      }
      try {
        const [p, qs, cs] = await Promise.all([api.getProfile(), api.questions(), api.consents()]);
        const draft = p ?? {};
        setProfile(draft);
        setCatalog(qs.questions);
        setConsents(Object.fromEntries((cs as Consent[]).map((c) => [c.kind, c.granted])));
        await plan(draft);
        setState('ready');
      } catch {
        setState('error');
      }
    })();
  }, [plan]);

  const pending = next.filter((f) => !skipped.has(f) && byFact[f]);
  const currentFact = editing ?? pending[0] ?? null;
  const baseQuestion = currentFact ? byFact[currentFact] : undefined;
  const question = baseQuestion && translated[baseQuestion.fact] ? translated[baseQuestion.fact]! : baseQuestion;

  // Non-English: fetch the translated question (cached server-side; English catalog text until it arrives).
  useEffect(() => {
    if (!baseQuestion || locale === 'en' || translated[baseQuestion.fact]) return;
    let live = true;
    api
      .question(baseQuestion.fact, locale)
      .then((q) => live && setTranslated((t) => ({ ...t, [q.fact]: q })))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [baseQuestion, locale, translated]);

  async function persist(nextProfile: ApplicantProfileInput) {
    setBusy(true);
    setError(null);
    try {
      await api.saveProfile(nextProfile);
      setProfile(nextProfile);
      await plan(nextProfile);
      setSavedTick((n) => n + 1);
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'rate_limited' ? m.errors.rateLimited : e instanceof ApiError && e.code === 'session' ? m.errors.session : m.errors.generic);
      throw e;
    } finally {
      setBusy(false);
    }
  }

  async function answer(value: unknown) {
    if (!currentFact) return;
    try {
      await persist(setFact(profile, currentFact, value));
      setEditing(null);
      setSkipped((s) => {
        const n = new Set(s);
        n.delete(currentFact);
        return n;
      });
      questionRef.current?.focus();
    } catch {
      /* error shown */
    }
  }

  function skip() {
    if (!currentFact) return;
    setSkipped((s) => new Set(s).add(currentFact));
    setEditing(null);
    questionRef.current?.focus();
  }

  async function confirmProposals(kept: Proposal[]) {
    let p = profile;
    for (const k of kept) p = setFact(p, k.path, k.value);
    await persist(p);
  }

  async function enable(kind: 'ai_processing' | 'document_processing') {
    setBusy(true);
    try {
      if (kind === 'document_processing' && !consents.ai_processing) await api.consent('ai_processing', true);
      await api.consent(kind, true);
      setConsents((c) => ({ ...c, ai_processing: true, [kind]: true }));
    } catch {
      setError(m.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  async function seeResults() {
    setBusy(true);
    setError(null);
    try {
      const ev = await api.evaluate();
      router.push(href(`/results/${ev.id}`));
    } catch {
      setBusy(false);
      setError(m.errors.generic);
    }
  }

  function change(fact: string) {
    setMode('form');
    setEditing(fact);
    requestAnimationFrame(() => questionRef.current?.focus());
  }

  if (state === 'loading') return <p role="status" className="text-ink-2">{m.common.loading}</p>;
  if (state === 'no_session')
    return (
      <Notice tone="info">
        {m.errors.session}{' '}
        <Link href={href('/')}>{m.landing.start}</Link>
      </Notice>
    );
  if (state === 'error')
    return (
      <Notice tone="error">
        {m.errors.generic} <button type="button" className="underline" onClick={() => location.reload()}>{m.common.retry}</button>
      </Notice>
    );

  const needsAi = mode !== 'form' && !consents.ai_processing;
  const needsDocs = mode === 'upload' && consents.ai_processing && !consents.document_processing;

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-14">
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <h1 className="text-[2rem] font-extrabold tracking-[-0.015em] leading-tight">{m.intake.title}</h1>
          <p className="text-ink-2" aria-live="polite">
            {pending.length > 0 ? fmt(m.intake.remaining, { n: Math.max(pending.length, openCount - skipped.size) }) : null}
            {savedTick > 0 ? <span className="sr-only"> {m.intake.saved}</span> : null}
          </p>
        </div>

        <div role="group" aria-label={m.intake.modes.label} className="mt-6 inline-flex flex-wrap rounded-lg border border-rule bg-sheet p-1">
          {MODES.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={mode === k}
              onClick={() => setMode(k)}
              className={`min-h-10 rounded-md px-4 font-semibold transition-colors ${mode === k ? 'bg-ink text-sheet' : 'text-ink-2 hover:text-ink'}`}
            >
              {m.intake.modes[k]}
            </button>
          ))}
        </div>

        <div className="mt-8">
          {mode === 'form' ? (
            <div ref={questionRef} tabIndex={-1} className="outline-none">
              {question ? (
                <QuestionField question={question} value={getFact(profile, question.fact) ?? null} busy={busy} onAnswer={answer} onSkip={skip} />
              ) : (
                <p className="text-[1.15rem]">{m.intake.done}</p>
              )}
            </div>
          ) : aiDown ? (
            <Notice tone="info">{m.intake.aiUnavailable}</Notice>
          ) : needsAi ? (
            <Notice tone="info">
              <p>{m.intake.aiOff}</p>
              <p className="mt-1 text-ink-2 text-[0.92rem]">{m.consent.ai.help}</p>
              <Button variant="secondary" className="mt-3" disabled={busy} onClick={() => enable('ai_processing')}>
                {m.intake.enableAi}
              </Button>
            </Notice>
          ) : needsDocs ? (
            <Notice tone="info">
              <p>{m.intake.docsOff}</p>
              <p className="mt-1 text-ink-2 text-[0.92rem]">{m.consent.docs.help}</p>
              <Button variant="secondary" className="mt-3" disabled={busy} onClick={() => enable('document_processing')}>
                {m.intake.enableDocs}
              </Button>
            </Notice>
          ) : mode === 'chat' ? (
            <ChatMode questions={byFact} onConfirm={confirmProposals} onAiUnavailable={() => setAiDown(true)} />
          ) : (
            <UploadMode questions={byFact} onConfirm={confirmProposals} onAiUnavailable={() => setAiDown(true)} />
          )}
        </div>

        {error ? (
          <Notice tone="error" className="mt-6">
            {error}
          </Notice>
        ) : null}

        <div className="mt-12 border-t border-rule pt-6">
          <Button variant={pending.length === 0 ? 'primary' : 'secondary'} disabled={busy} onClick={seeResults}>
            {m.intake.seeResults}
          </Button>
        </div>
      </div>

      <aside className="lg:sticky lg:top-6 lg:self-start">
        <FactsPanel profile={profile} questions={catalog} onChange={change} />
      </aside>
    </div>
  );
}

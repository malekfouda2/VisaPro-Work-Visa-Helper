'use client';

import type { Question } from '@visapath/schema';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { useI18n } from '../i18n';
import { Button } from '../ui/Button';
import { parseNumber } from '@/lib/parse';
import { inputClass } from '../ui/Field';
import { CountryPicker } from './CountryPicker';
import { AchievementList, completeRows, EducationList, EmploymentList } from './ListEditors';

type Row = Record<string, unknown>;

/**
 * One question at a time. Every question can be answered "I don't know", which leaves the fact unknown
 * (never false) and moves on.
 */
export function QuestionField({
  question,
  value,
  busy,
  onAnswer,
  onSkip,
}: {
  question: Question;
  value: unknown;
  busy: boolean;
  onAnswer: (value: unknown) => void;
  onSkip: () => void;
}) {
  const { m } = useI18n();
  const labelId = useId();
  const inputId = useId();
  const helpId = useId();
  const errId = useId();
  const [text, setText] = useState('');
  const [list, setList] = useState<Row[]>([]);
  const [countries, setCountries] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Reset local state whenever the question (or its stored value) changes.
  useEffect(() => {
    setError(null);
    setText(value === null || value === undefined ? '' : Array.isArray(value) ? '' : String(value));
    setList(Array.isArray(value) && question.input.endsWith('_list') ? (value as Row[]) : []);
    setCountries(Array.isArray(value) && question.input === 'country_multi' ? (value as string[]) : []);
  }, [question.fact, question.input, value]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const i = question.input;
    if (i === 'number' || i === 'money_usd' || i === 'percent') {
      const n = parseNumber(text);
      if (n === null || n < 0 || (i === 'percent' && n > 100)) return setError(m.errors.invalid);
      return onAnswer(n);
    }
    if (i === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return setError(m.errors.invalid);
      return onAnswer(text);
    }
    if (i === 'text' || i === 'select') {
      if (!text.trim()) return setError(m.errors.invalid);
      return onAnswer(text.trim());
    }
    if (i === 'country_multi') {
      if (countries.length === 0) return setError(m.errors.invalid);
      return onAnswer(countries);
    }
    if (i === 'education_list' || i === 'employment_list' || i === 'achievement_list') {
      const rows = completeRows(i, list);
      if (rows.length === 0) return setError(m.errors.invalid);
      return onAnswer(rows);
    }
  }

  const describedBy = [question.help ? helpId : '', error ? errId : ''].filter(Boolean).join(' ') || undefined;
  const heading = (
    <>
      <h2 id={labelId} className="text-[1.5rem] font-bold leading-snug tracking-[-0.01em] max-w-[34ch]">
        {question.input === 'boolean' || question.input === 'select' || question.input.endsWith('_list') || question.input === 'country_multi' ? (
          question.prompt
        ) : (
          <label htmlFor={inputId}>{question.prompt}</label>
        )}
      </h2>
      {question.help ? (
        <p id={helpId} className="mt-2 text-ink-2 max-w-[62ch]">
          {question.help}
        </p>
      ) : null}
    </>
  );
  const dontKnow = (
    <Button variant="quiet" onClick={onSkip} disabled={busy}>
      {m.common.dontKnow}
    </Button>
  );

  if (question.input === 'boolean') {
    return (
      <div role="group" aria-labelledby={labelId}>
        {heading}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button variant={value === true ? 'primary' : 'secondary'} className="min-w-28" disabled={busy} onClick={() => onAnswer(true)}>
            {m.common.yes}
          </Button>
          <Button variant={value === false ? 'primary' : 'secondary'} className="min-w-28" disabled={busy} onClick={() => onAnswer(false)}>
            {m.common.no}
          </Button>
          {dontKnow}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate aria-labelledby={labelId}>
      {heading}
      <div className="mt-6">
        {question.input === 'select' ? (
          <div role="radiogroup" aria-labelledby={labelId} aria-describedby={describedBy} className="flex flex-col gap-2 max-w-xl">
            {(question.options ?? []).map((o) => (
              <label key={o.value} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-md border bg-sheet px-4 ${text === o.value ? 'border-ink' : 'border-rule'}`}>
                <input type="radio" name={question.fact} value={o.value} checked={text === o.value} onChange={() => (setText(o.value), setError(null))} className="size-4.5 accent-ink" />
                {o.label}
              </label>
            ))}
          </div>
        ) : question.input === 'country_multi' ? (
          <div className="max-w-xl">
            <CountryPicker value={countries} onChange={(v) => (setCountries(v), setError(null))} labelledBy={labelId} />
          </div>
        ) : question.input === 'education_list' ? (
          <EducationList rows={list} setRows={setList} />
        ) : question.input === 'employment_list' ? (
          <EmploymentList rows={list} setRows={setList} />
        ) : question.input === 'achievement_list' ? (
          <AchievementList rows={list} setRows={setList} />
        ) : question.input === 'date' ? (
          <input id={inputId} type="date" value={text} onChange={(e) => (setText(e.target.value), setError(null))} aria-describedby={describedBy} aria-invalid={!!error} className={`${inputClass} max-w-xs`} />
        ) : question.input === 'text' ? (
          <textarea id={inputId} rows={3} maxLength={2000} value={text} onChange={(e) => (setText(e.target.value), setError(null))} aria-describedby={describedBy} aria-invalid={!!error} className={`${inputClass} max-w-xl py-2`} />
        ) : (
          <div className="flex max-w-xs items-center gap-2">
            {question.input === 'money_usd' ? <span aria-hidden="true" className="text-ink-2 font-semibold">$</span> : null}
            <input
              id={inputId}
              inputMode="decimal"
              autoComplete="off"
              value={text}
              onChange={(e) => (setText(e.target.value), setError(null))}
              aria-describedby={describedBy}
              aria-invalid={!!error}
              className={inputClass}
            />
            {question.input === 'percent' ? <span aria-hidden="true" className="text-ink-2 font-semibold">%</span> : null}
            {question.input === 'money_usd' ? <span className="sr-only">{m.fields.amountUsd}</span> : null}
          </div>
        )}
      </div>
      {error ? (
        <p id={errId} role="alert" className="mt-3 text-unmet font-medium">
          {error}
        </p>
      ) : null}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy}>
          {m.common.save}
        </Button>
        {dontKnow}
      </div>
    </form>
  );
}

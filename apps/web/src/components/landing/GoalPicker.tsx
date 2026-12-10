'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { GOAL_CHOICES, type GoalChoice } from '@/lib/goals';
import { useI18n } from '../i18n';
import { Button } from '../ui/Button';

export function GoalPicker() {
  const { m, href } = useI18n();
  const router = useRouter();
  const [chosen, setChosen] = useState<GoalChoice[]>([]);
  const [error, setError] = useState(false);

  function toggle(key: GoalChoice) {
    setError(false);
    setChosen((prev) => {
      if (prev.includes(key)) return prev.filter((k) => k !== key);
      // "Not sure yet" and a concrete goal are mutually exclusive.
      if (key === 'unsure') return ['unsure'];
      return [...prev.filter((k) => k !== 'unsure'), key];
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (chosen.length === 0) {
      setError(true);
      return;
    }
    router.push(href(`/start?goals=${chosen.join(',')}`));
  }

  return (
    <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_17rem] lg:gap-16">
      <form onSubmit={submit} noValidate>
        <h1 className="text-display font-extrabold tracking-[-0.02em] max-w-[16ch]">{m.landing.title}</h1>
        <p className="mt-5 max-w-[60ch] text-ink-2 text-[1.12rem]">{m.landing.lead}</p>

        <fieldset className="mt-10" aria-describedby={error ? 'goal-error' : undefined}>
          <legend className="sr-only">{m.landing.goalsLabel}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {GOAL_CHOICES.map(({ key }) => {
              const g = m.landing.goals[key];
              const on = chosen.includes(key);
              return (
                <label
                  key={key}
                  className={`group relative flex cursor-pointer gap-3 rounded-[var(--radius-sheet)] border bg-sheet px-4 py-3.5 transition-colors ${
                    on ? 'border-ink shadow-[inset_0_0_0_1px_var(--color-ink)]' : 'border-rule hover:border-rule-strong'
                  } has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus has-[:focus-visible]:outline-offset-2`}
                >
                  <input type="checkbox" className="peer sr-only" checked={on} onChange={() => toggle(key)} />
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded border ${on ? 'border-ink bg-ink text-sheet' : 'border-rule-strong bg-sheet'}`}
                  >
                    {on ? (
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.2">
                        <path d="M2 6.2 4.8 9 10 3" />
                      </svg>
                    ) : null}
                  </span>
                  <span className="flex flex-col">
                    <span className="font-semibold leading-snug">{g.label}</span>
                    <span className="text-ink-2 text-[0.93rem] leading-snug mt-0.5">{g.hint}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        {error ? (
          <p id="goal-error" role="alert" className="mt-4 text-unmet font-medium">
            {m.landing.pickOne}
          </p>
        ) : null}

        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
          <Button type="submit" className="px-7">
            {m.landing.start}
          </Button>
          <span className="text-ink-2 text-[0.95rem]">{m.disclaimer.short}</span>
        </div>
      </form>

      <aside className="lg:pt-3">
        <ul className="flex flex-col gap-5 border-s-2 border-rule ps-5">
          {m.landing.points.map((p) => (
            <li key={p} className="text-ink-2 text-[0.98rem] leading-relaxed">
              {p}
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

'use client';

import { AchievementType, EducationLevel } from '@visapath/schema';
import { fmt } from '@visapath/i18n';
import type { ReactNode } from 'react';
import { useI18n } from '../i18n';
import { Button } from '../ui/Button';
import { Field, inputClass } from '../ui/Field';
import { CountrySelect } from './CountryPicker';

type Row = Record<string, unknown>;

function TriSelect({ id, value, onChange, describedBy }: { id: string; value: unknown; onChange: (v: boolean | null) => void; describedBy?: string }) {
  const { m } = useI18n();
  return (
    <select
      id={id}
      aria-describedby={describedBy}
      className={inputClass}
      value={value === true ? 'yes' : value === false ? 'no' : ''}
      onChange={(e) => onChange(e.target.value === 'yes' ? true : e.target.value === 'no' ? false : null)}
    >
      <option value="">{m.common.dontKnow}</option>
      <option value="yes">{m.common.yes}</option>
      <option value="no">{m.common.no}</option>
    </select>
  );
}

function ListShell<T extends Row>({
  rows,
  setRows,
  blank,
  itemLabel,
  addLabel,
  render,
}: {
  rows: T[];
  setRows: (r: T[]) => void;
  blank: T;
  itemLabel: string;
  addLabel: string;
  render: (row: T, set: (patch: Partial<T>) => void) => ReactNode;
}) {
  const { m } = useI18n();
  return (
    <div className="flex flex-col gap-4">
      {rows.map((row, i) => (
        <fieldset key={i} className="rounded-[var(--radius-sheet)] border border-rule bg-sheet p-4">
          <legend className="px-1 font-semibold">{fmt(itemLabel, { n: i + 1 })}</legend>
          <div className="grid gap-4 sm:grid-cols-2">{render(row, (patch) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r))))}</div>
          <Button variant="quiet" className="mt-3" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
            {m.common.remove}
          </Button>
        </fieldset>
      ))}
      <div>
        <Button variant="secondary" onClick={() => setRows([...rows, { ...blank }])}>
          + {addLabel}
        </Button>
      </div>
    </div>
  );
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const orNull = (v: string) => (v.trim() === '' ? null : v);

export function EducationList({ rows, setRows }: { rows: Row[]; setRows: (r: Row[]) => void }) {
  const { m } = useI18n();
  const t = m.lists.education;
  return (
    <ListShell
      rows={rows}
      setRows={setRows}
      blank={{ level: 'bachelor', field: '', country: '', awardedOn: null, stem: null }}
      itemLabel={t.item}
      addLabel={t.add}
      render={(r, set) => (
        <>
          <Field label={t.level}>
            {({ id }) => (
              <select id={id} className={inputClass} value={str(r.level)} onChange={(e) => set({ level: e.target.value })}>
                {EducationLevel.options.map((l) => (
                  <option key={l} value={l}>
                    {m.lists.educationLevels[l]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={t.field}>{({ id }) => <input id={id} className={inputClass} value={str(r.field)} maxLength={200} onChange={(e) => set({ field: e.target.value })} />}</Field>
          <Field label={t.country}>{({ id }) => <CountrySelect id={id} value={str(r.country)} onChange={(v) => set({ country: v })} />}</Field>
          <Field label={t.awardedOn} help={t.awardedOnHelp}>
            {({ id, describedBy }) => <input id={id} type="date" aria-describedby={describedBy} className={inputClass} value={str(r.awardedOn)} onChange={(e) => set({ awardedOn: orNull(e.target.value) })} />}
          </Field>
          <div className="sm:col-span-2">
            <Field label={t.stem}>{({ id }) => <TriSelect id={id} value={r.stem} onChange={(v) => set({ stem: v })} />}</Field>
          </div>
        </>
      )}
    />
  );
}

export function EmploymentList({ rows, setRows }: { rows: Row[]; setRows: (r: Row[]) => void }) {
  const { m } = useI18n();
  const t = m.lists.employment;
  return (
    <ListShell
      rows={rows}
      setRows={setRows}
      blank={{ occupation: '', employer: '', country: '', startedOn: '', endedOn: null, hoursPerWeek: null, duties: [], relatedToTargetOccupation: null, progressiveResponsibility: null }}
      itemLabel={t.item}
      addLabel={t.add}
      render={(r, set) => (
        <>
          <Field label={t.occupation}>{({ id }) => <input id={id} className={inputClass} value={str(r.occupation)} maxLength={200} onChange={(e) => set({ occupation: e.target.value })} />}</Field>
          <Field label={t.employer}>{({ id }) => <input id={id} className={inputClass} value={str(r.employer)} maxLength={200} onChange={(e) => set({ employer: e.target.value })} />}</Field>
          <Field label={t.country}>{({ id }) => <CountrySelect id={id} value={str(r.country)} onChange={(v) => set({ country: v })} />}</Field>
          <Field label={t.hoursPerWeek}>
            {({ id }) => (
              <input
                id={id}
                className={inputClass}
                inputMode="numeric"
                value={r.hoursPerWeek == null ? '' : String(r.hoursPerWeek)}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  set({ hoursPerWeek: e.target.value.trim() === '' || Number.isNaN(n) ? null : Math.max(0, Math.min(168, n)) });
                }}
              />
            )}
          </Field>
          <Field label={t.startedOn}>{({ id }) => <input id={id} type="date" className={inputClass} value={str(r.startedOn)} onChange={(e) => set({ startedOn: e.target.value })} />}</Field>
          <Field label={t.endedOn} help={t.endedOnHelp}>
            {({ id, describedBy }) => <input id={id} type="date" aria-describedby={describedBy} className={inputClass} value={str(r.endedOn)} onChange={(e) => set({ endedOn: orNull(e.target.value) })} />}
          </Field>
          <div className="sm:col-span-2 grid gap-4 sm:grid-cols-2">
            <Field label={t.related}>{({ id }) => <TriSelect id={id} value={r.relatedToTargetOccupation} onChange={(v) => set({ relatedToTargetOccupation: v })} />}</Field>
            <Field label={t.progressive}>{({ id }) => <TriSelect id={id} value={r.progressiveResponsibility} onChange={(v) => set({ progressiveResponsibility: v })} />}</Field>
          </div>
        </>
      )}
    />
  );
}

export function AchievementList({ rows, setRows }: { rows: Row[]; setRows: (r: Row[]) => void }) {
  const { m } = useI18n();
  const t = m.lists.achievement;
  return (
    <ListShell
      rows={rows}
      setRows={setRows}
      blank={{ type: 'award', description: '' }}
      itemLabel={t.item}
      addLabel={t.add}
      render={(r, set) => (
        <>
          <div className="sm:col-span-2">
            <Field label={t.type}>
              {({ id }) => (
                <select id={id} className={inputClass} value={str(r.type)} onChange={(e) => set({ type: e.target.value })}>
                  {AchievementType.options.map((a) => (
                    <option key={a} value={a}>
                      {m.lists.achievementTypes[a]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label={t.description}>
              {({ id }) => <textarea id={id} rows={3} maxLength={2000} className={`${inputClass} py-2`} value={str(r.description)} onChange={(e) => set({ description: e.target.value })} />}
            </Field>
          </div>
        </>
      )}
    />
  );
}

/** Rows that can be saved: required fields present. Incomplete rows are dropped rather than failing validation. */
export function completeRows(kind: 'education_list' | 'employment_list' | 'achievement_list', rows: Row[]): Row[] {
  if (kind === 'education_list') return rows.filter((r) => str(r.level) && /^[A-Z]{2}$/.test(str(r.country))).map((r) => ({ ...r, field: str(r.field) }));
  if (kind === 'employment_list')
    return rows.filter((r) => /^[A-Z]{2}$/.test(str(r.country)) && /^\d{4}-\d{2}-\d{2}$/.test(str(r.startedOn))).map((r) => ({ ...r, occupation: str(r.occupation), employer: str(r.employer) }));
  return rows.filter((r) => str(r.type) && str(r.description).trim());
}

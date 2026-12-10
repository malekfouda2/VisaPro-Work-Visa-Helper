'use client';

import { useId, useMemo, useState } from 'react';
import { countryName, countryOptions } from '@/lib/countries';
import { useI18n } from '../i18n';
import { inputClass } from '../ui/Field';

/** Multi-select with search. Selected countries show as removable chips above the list. */
export function CountryPicker({ value, onChange, labelledBy }: { value: string[]; onChange: (v: string[]) => void; labelledBy?: string }) {
  const { m, locale } = useI18n();
  const [query, setQuery] = useState('');
  const searchId = useId();
  const all = useMemo(() => countryOptions(locale), [locale]);
  const q = query.trim().toLocaleLowerCase(locale);
  const shown = q ? all.filter((c) => c.name.toLocaleLowerCase(locale).includes(q) || c.code.toLowerCase() === q) : all;

  return (
    <div className="flex flex-col gap-3">
      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label={m.fields.countries}>
          {value.map((code) => (
            <li key={code}>
              <button
                type="button"
                onClick={() => onChange(value.filter((c) => c !== code))}
                className="inline-flex min-h-9 items-center gap-2 rounded-full border border-ink bg-sheet px-3 text-[0.95rem]"
              >
                {countryName(code, locale)}
                <span aria-hidden="true">×</span>
                <span className="sr-only">{m.common.remove}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <label htmlFor={searchId} className="sr-only">
        {m.fields.searchCountries}
      </label>
      <input id={searchId} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={m.fields.searchCountries} className={inputClass} autoComplete="off" />
      <div role="group" aria-labelledby={labelledBy} className="max-h-64 overflow-y-auto rounded-md border border-rule bg-sheet">
        {shown.length === 0 ? <p className="px-3 py-2 text-ink-2">{m.fields.noCountries}</p> : null}
        {shown.map((c) => (
          <label key={c.code} className="flex min-h-11 cursor-pointer items-center gap-3 px-3 hover:bg-paper">
            <input
              type="checkbox"
              className="size-4.5 accent-ink"
              checked={value.includes(c.code)}
              onChange={(e) => onChange(e.target.checked ? [...value, c.code] : value.filter((x) => x !== c.code))}
            />
            <span>{c.name}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

export function CountrySelect({ id, value, onChange, describedBy }: { id: string; value: string; onChange: (v: string) => void; describedBy?: string }) {
  const { m, locale } = useI18n();
  const all = useMemo(() => countryOptions(locale), [locale]);
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={describedBy} className={inputClass}>
      <option value="">{m.fields.chooseOne}</option>
      {all.map((c) => (
        <option key={c.code} value={c.code}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

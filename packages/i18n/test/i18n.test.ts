import { describe, expect, it } from 'vitest';
import { dirOf, fmt, LOCALES, messagesFor, negotiate } from '../src';

function leaves(o: unknown, prefix = ''): [string, string][] {
  if (typeof o === 'string') return [[prefix, o]];
  if (Array.isArray(o)) return o.flatMap((v, i) => leaves(v, `${prefix}[${i}]`));
  return Object.entries(o as object).flatMap(([k, v]) => leaves(v, prefix ? `${prefix}.${k}` : k));
}

describe('catalogs', () => {
  const en = new Map(leaves(messagesFor('en')));
  for (const l of LOCALES) {
    it(`${l}: same keys and placeholders as English, nothing empty`, () => {
      const m = new Map(leaves(messagesFor(l)));
      expect([...m.keys()].sort()).toEqual([...en.keys()].sort());
      for (const [k, v] of m) {
        expect(v.trim(), k).not.toBe('');
        const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
        expect(ph(v), k).toEqual(ph(en.get(k)!));
      }
    });
  }
});

describe('helpers', () => {
  it('negotiates Accept-Language', () => {
    expect(negotiate('ar-EG,ar;q=0.9,en;q=0.8')).toBe('ar');
    expect(negotiate('de-DE,de;q=0.9,fr;q=0.5')).toBe('fr');
    expect(negotiate('de')).toBe('en');
    expect(negotiate(null)).toBe('en');
  });
  it('formats placeholders and keeps unknown ones visible', () => {
    expect(fmt('Added {n} answers.', { n: 3 })).toBe('Added 3 answers.');
    expect(fmt('{a} {b}', { a: 1 })).toBe('1 {b}');
  });
  it('marks Arabic as right-to-left', () => {
    expect(dirOf('ar')).toBe('rtl');
    expect(dirOf('en')).toBe('ltr');
  });
});

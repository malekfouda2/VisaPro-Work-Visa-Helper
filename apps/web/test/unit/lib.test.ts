import { messagesFor } from '@visapath/i18n';
import type { ClassificationEvaluation, Question } from '@visapath/schema';
import { describe, expect, it } from 'vitest';
import { COUNTRY_CODES, countryName, countryOptions } from '@/lib/countries';
import { formatAnswer, formatDate } from '@/lib/format';
import { goalsFor } from '@/lib/goals';
import { parseNumber } from '@/lib/parse';
import { GROUP_ORDER, groupResults, hostOf, sourceLabel } from '@/lib/results';

const en = messagesFor('en');
const q = (input: Question['input'], options?: Question['options']) => ({ input, options }) as Pick<Question, 'input' | 'options'>;

describe('parseNumber', () => {
  it('accepts plain and grouped numbers', () => {
    expect(parseNumber('85000')).toBe(85000);
    expect(parseNumber(' 85,000 ')).toBe(85000);
    expect(parseNumber('1 050 000')).toBe(1050000);
    expect(parseNumber("1'000.50")).toBe(1000.5);
  });
  it('rejects ambiguous or invalid input instead of guessing', () => {
    for (const bad of ['', 'abc', '12k', '-5', '1.2.3', '85.000,50', '$85000', '1e6']) expect(parseNumber(bad)).toBeNull();
  });
});

describe('goalsFor', () => {
  it('maps landing choices to engine goals without duplicates', () => {
    expect(goalsFor(['employer', 'transfer'])).toEqual(['temporary_work']);
    expect(goalsFor(['business', 'greenCard']).sort()).toEqual(['business', 'permanent_residence']);
  });
  it('"not sure" means no goal filter', () => {
    expect(goalsFor(['unsure'])).toEqual([]);
    expect(goalsFor(['bogus'])).toEqual([]);
  });
});

describe('formatAnswer', () => {
  it('formats booleans, money, percent and unknowns', () => {
    expect(formatAnswer(q('boolean'), true, 'en', en)).toBe(en.common.yes);
    expect(formatAnswer(q('boolean'), false, 'en', en)).toBe(en.common.no);
    expect(formatAnswer(q('boolean'), null, 'en', en)).toBe(en.common.dontKnow);
    expect(formatAnswer(q('money_usd'), 800000, 'en', en)).toBe('$800,000');
    expect(formatAnswer(q('percent'), 51, 'en', en)).toBe('51%');
  });
  it('localizes country names and select labels', () => {
    expect(formatAnswer(q('country_multi'), ['DE', 'EG'], 'en', en)).toBe('Germany, Egypt');
    expect(formatAnswer(q('country_multi'), ['EG'], 'ar', messagesFor('ar'))).toBe('مصر');
    expect(formatAnswer(q('select', [{ value: 'a', label: 'Option A' }]), 'a', 'en', en)).toBe('Option A');
  });
  it('summarises lists', () => {
    const edu = [{ level: 'master', field: 'Computer science' }];
    expect(formatAnswer(q('education_list'), edu, 'en', en)).toContain('Computer science');
    expect(formatAnswer(q('achievement_list'), [{ type: 'award' }], 'en', en)).toBe(en.lists.achievementTypes.award);
  });
  it('formats dates in UTC so they never shift a day', () => {
    expect(formatDate('2027-01-01', 'en')).toBe('January 1, 2027');
    expect(formatDate('not-a-date', 'en')).toBe('not-a-date');
  });
});

describe('countries', () => {
  it('has unique ISO codes and a localized sorted list', () => {
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length);
    expect(COUNTRY_CODES.every((c) => /^[A-Z]{2}$/.test(c))).toBe(true);
    const list = countryOptions('en');
    expect(list[0]!.name <= list[1]!.name).toBe(true);
    expect(countryName('JP', 'fr')).toBe('Japon');
  });
});

describe('results helpers', () => {
  it('groups by status in display order and drops empty groups', () => {
    const mk = (id: string, status: ClassificationEvaluation['status']) => ({ classificationId: id, status }) as ClassificationEvaluation;
    const groups = groupResults([mk('A', 'not_currently_qualified'), mk('B', 'potential_match'), mk('C', 'potential_match')]);
    expect(groups.map((g) => g.status)).toEqual(['potential_match', 'not_currently_qualified']);
    expect(groups[0]!.items.map((i) => i.classificationId)).toEqual(['B', 'C']);
    expect(GROUP_ORDER).not.toContain('out_of_scope');
  });
  it('shows source hosts without www', () => {
    expect(hostOf('https://www.uscis.gov/working-in-the-united-states')).toBe('uscis.gov');
    expect(hostOf('nonsense')).toBe('nonsense');
  });
  it('labels sources so two links on one site stay distinguishable', () => {
    expect(sourceLabel('https://www.uscis.gov/working-in-the-united-states/h-1b-specialty-occupations')).toBe('uscis.gov/h-1b-specialty-occupations');
    expect(sourceLabel('https://www.ecfr.gov/')).toBe('ecfr.gov');
    expect(sourceLabel('https://travel.state.gov/content/visas/en/fees/treaty.html')).toBe('travel.state.gov/treaty');
    expect(sourceLabel(`https://x.gov/${'a'.repeat(50)}`)).toHaveLength('x.gov/'.length + 36);
  });
});

import { Classification, type ClassificationInput, type Cmp, type Expr, type Logic } from '@visapath/schema';

/** Tiny builders for the declarative rule AST. Output is plain JSON data. */
export const truthy = (fact: string): Expr => ({ op: 'truthy', fact });
export const cmp = (fact: string, c: Cmp, value: number | string | boolean): Expr => ({ op: 'cmp', fact, cmp: c, value });
export const gte = (fact: string, value: number) => cmp(fact, 'gte', value);
export const gt = (fact: string, value: number) => cmp(fact, 'gt', value);
export const lte = (fact: string, value: number) => cmp(fact, 'lte', value);
export const eq = (fact: string, value: string | number | boolean) => cmp(fact, 'eq', value);
export const present = (fact: string) => cmp(fact, 'neq', '');
export const and = (...args: Expr[]): Expr => ({ op: 'and', args });
export const or = (...args: Expr[]): Expr => ({ op: 'or', args });
export const not = (arg: Expr): Expr => ({ op: 'not', arg });
export const anyOf = (fact: string, values: string[]): Expr => ({ op: 'anyOf', fact, values });
export const lookupAny = (fact: string, dataset: string, field: string): Expr => ({ op: 'lookupAny', fact, dataset, field });
export const gteParam = (fact: string, dataset: string, param: string): Expr => ({ op: 'cmpParam', fact, cmp: 'gte', dataset, param });

export const VERIFIED = '2026-12-10';

/** Validates at module load — a malformed rule fails fast in CI, never at runtime for a user. */
export function defineClassification(input: ClassificationInput): Classification {
  const parsed = Classification.parse(input);
  const ids = new Set<string>();
  for (const c of parsed.criteria) {
    if (ids.has(c.id)) throw new Error(`${parsed.id}: duplicate criterion ${c.id}`);
    ids.add(c.id);
  }
  const walk = (l: Logic): void => {
    if (typeof l === 'string') {
      if (!ids.has(l)) throw new Error(`${parsed.id}: logic references unknown criterion ${l}`);
    } else ('all' in l ? l.all : l.any).forEach(walk);
  };
  if (parsed.logic) walk(parsed.logic);
  return parsed;
}

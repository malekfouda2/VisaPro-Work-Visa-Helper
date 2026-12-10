import type { Dataset, Expr } from '@visapath/schema';
import { addDays } from './dates';
import { DERIVED_INPUTS, type Derived } from './derive';
import { and3, not3, or3, type Tri } from './tri';

export interface EvalContext {
  facts: Record<string, unknown>; // profile + { derived }
  derived: Derived;
  datasets: Record<string, Dataset>;
  asOf: string;
  evaluatedAt: string;
}

export interface ExprResult {
  value: Tri;
  /** Profile fact paths that were unknown and affected the outcome. */
  missing: Set<string>;
  /** Dataset ids needing live verification (stale, unlisted entry, no period for date). */
  verification: Set<string>;
}

export function getFact(facts: Record<string, unknown>, path: string): unknown {
  let cur: unknown = facts;
  for (const key of path.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return null;
    cur = (cur as Record<string, unknown>)[key];
  }
  // Blank strings are "not answered" — unknown, never a definite (failing) value.
  if (typeof cur === 'string' && cur.trim() === '') return null;
  return cur === undefined ? null : cur;
}

export function isDatasetStale(ds: Dataset, evaluatedAt: string): boolean {
  return addDays(ds.lastVerifiedAt, ds.ttlDays) < evaluatedAt;
}

function recordMissing(ctx: EvalContext, path: string, missing: Set<string>) {
  if (path.startsWith('derived.')) {
    const key = path.slice('derived.'.length);
    const inputs = DERIVED_INPUTS[key] ?? [];
    const unknownInputs = inputs.filter((p) => {
      const v = getFact(ctx.facts, p);
      return v === null || (Array.isArray(v) && v.length === 0);
    });
    // All inputs present but value still unknown → the uncertainty is inside the records (e.g. unclear duties).
    (unknownInputs.length ? unknownInputs : inputs.length ? inputs.map((i) => `${i}:details`) : [path]).forEach((p) =>
      missing.add(p),
    );
  } else {
    missing.add(path);
  }
}

function compare(a: unknown, cmp: string, b: unknown): Tri {
  if (a === null || a === undefined) return null;
  switch (cmp) {
    case 'eq': return a === b;
    case 'neq': return a !== b;
  }
  if (typeof a !== 'number' || typeof b !== 'number') return null;
  switch (cmp) {
    case 'gt': return a > b;
    case 'gte': return a >= b;
    case 'lt': return a < b;
    case 'lte': return a <= b;
  }
  return null;
}

export function evalExpr(expr: Expr, ctx: EvalContext): ExprResult {
  const missing = new Set<string>();
  const verification = new Set<string>();

  const go = (e: Expr): Tri => {
    switch (e.op) {
      case 'const':
        return e.value;
      case 'and': {
        // Evaluate all args so every missing fact is reported, then combine.
        const vals = e.args.map(go);
        const out = and3(vals);
        return out;
      }
      case 'or':
        return or3(e.args.map(go));
      case 'not':
        return not3(go(e.arg));
      case 'truthy': {
        const v = getFact(ctx.facts, e.fact);
        if (v === null) {
          recordMissing(ctx, e.fact, missing);
          return null;
        }
        return v === true;
      }
      case 'cmp': {
        const v = getFact(ctx.facts, e.fact);
        if (v === null) recordMissing(ctx, e.fact, missing);
        return compare(v, e.cmp, e.value);
      }
      case 'cmpParam': {
        const v = getFact(ctx.facts, e.fact);
        if (v === null) recordMissing(ctx, e.fact, missing);
        const ds = ctx.datasets[e.dataset];
        if (!ds) {
          verification.add(e.dataset);
          return null;
        }
        if (isDatasetStale(ds, ctx.evaluatedAt)) verification.add(ds.id);
        const period = ds.periods?.find((p) => p.from <= ctx.asOf && (p.until === null || ctx.asOf <= p.until));
        const param = period?.values[e.param];
        if (param === undefined) {
          verification.add(ds.id); // e.g. EB-5 filing after scheduled adjustment (T15)
          return null;
        }
        return compare(v, e.cmp, param);
      }
      case 'anyOf': {
        const v = getFact(ctx.facts, e.fact);
        if (v === null || (Array.isArray(v) && v.length === 0)) {
          recordMissing(ctx, e.fact, missing);
          return null;
        }
        const items = Array.isArray(v) ? v : [v];
        return items.some((i) => typeof i === 'string' && e.values.includes(i));
      }
      case 'lookupAny': {
        const v = getFact(ctx.facts, e.fact);
        if (v === null || (Array.isArray(v) && v.length === 0)) {
          recordMissing(ctx, e.fact, missing);
          return null;
        }
        const ds = ctx.datasets[e.dataset];
        if (!ds?.entries) {
          verification.add(e.dataset);
          return null;
        }
        if (isDatasetStale(ds, ctx.evaluatedAt)) verification.add(ds.id);
        const items = (Array.isArray(v) ? v : [v]) as string[];
        // Dual nationals: each citizenship assessed separately; one qualifying is enough (T20).
        const vals: Tri[] = items.map((code) => {
          const entry = ds.entries![code];
          const val = entry?.[e.field];
          if (val === undefined || val === null) {
            verification.add(ds.id); // unlisted or conditional → check official source, never reject (KB §2)
            return null;
          }
          return val;
        });
        return or3(vals);
      }
    }
  };

  const value = go(expr);
  return { value, missing, verification };
}

/** All fact paths referenced by an expression (static analysis; used for integrity checks and question coverage). */
export function collectFacts(expr: Expr, out: Set<string> = new Set()): Set<string> {
  switch (expr.op) {
    case 'and':
    case 'or':
      expr.args.forEach((a) => collectFacts(a, out));
      break;
    case 'not':
      collectFacts(expr.arg, out);
      break;
    case 'const':
      break;
    default:
      out.add(expr.fact);
  }
  return out;
}

/** Expands `derived.*` facts to the profile inputs they depend on. */
export function profileInputsOf(fact: string): string[] {
  return fact.startsWith('derived.') ? (DERIVED_INPUTS[fact.slice('derived.'.length)] ?? []) : [fact];
}

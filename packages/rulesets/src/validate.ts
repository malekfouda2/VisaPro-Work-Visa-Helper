/**
 * Ruleset content as stored in the database (rules studio) and its structural validation.
 * A draft is publishable only if it parses, validates with no errors, and passes the release-gate suite.
 */
import { collectFacts, DERIVED_INPUTS, profileInputsOf, type Registry } from '@visapath/rules-engine';
import { AdvisoryRule, Classification, Dataset, OutOfScopeClassification, type Expr, type Logic } from '@visapath/schema';
import { z } from 'zod';
import { contentHash } from './hash';
import { factLabels, questionsByFact } from './questions';

export const RulesetContent = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/, 'use semantic versioning, e.g. 1.2.0'),
  classifications: z.array(Classification).min(1),
  outOfScope: z.array(OutOfScopeClassification),
  datasets: z.array(Dataset),
  advisories: z.array(AdvisoryRule),
});
export type RulesetContent = z.infer<typeof RulesetContent>;

export interface ValidationIssue {
  severity: 'error' | 'warning';
  path: string;
  message: string;
}

export function contentOf(r: Registry): RulesetContent {
  return { version: r.version, classifications: r.classifications, outOfScope: r.outOfScope, datasets: r.datasets, advisories: r.advisories };
}

export function hashContent(c: RulesetContent): string {
  return contentHash({ version: c.version, classifications: c.classifications, outOfScope: c.outOfScope, datasets: c.datasets, advisories: c.advisories });
}

function logicIds(l: Logic, out: string[] = []): string[] {
  if (typeof l === 'string') out.push(l);
  else if ('all' in l) l.all.forEach((x) => logicIds(x, out));
  else l.any.forEach((x) => logicIds(x, out));
  return out;
}

function datasetRefs(e: Expr, out: { dataset: string; param?: string; field?: string }[] = []) {
  switch (e.op) {
    case 'and':
    case 'or':
      e.args.forEach((a) => datasetRefs(a, out));
      break;
    case 'not':
      datasetRefs(e.arg, out);
      break;
    case 'cmpParam':
      out.push({ dataset: e.dataset, param: e.param });
      break;
    case 'lookupAny':
      out.push({ dataset: e.dataset, field: e.field });
      break;
    default:
  }
  return out;
}

const isDate = (s: string | null) => s === null || /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Cross-reference checks Zod can't express. Errors block publishing; warnings are shown to reviewers. */
export function validateContent(c: RulesetContent): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const err = (path: string, message: string) => issues.push({ severity: 'error', path, message });
  const warn = (path: string, message: string) => issues.push({ severity: 'warning', path, message });
  const datasets = new Map(c.datasets.map((d) => [d.id, d]));

  const dupes = (ids: string[], what: string) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) err(what, `duplicate id ${id}`);
      seen.add(id);
    }
  };
  dupes(c.classifications.map((x) => x.id), 'classifications');
  dupes(c.datasets.map((x) => x.id), 'datasets');
  dupes(c.advisories.map((x) => x.id), 'advisories');
  const covered = new Set(c.classifications.map((x) => x.id));
  for (const o of c.outOfScope) if (covered.has(o.id)) err(`outOfScope.${o.id}`, 'is both screened and listed as out of scope');

  const checkExpr = (path: string, e: Expr) => {
    for (const f of collectFacts(e)) {
      if (f.startsWith('derived.')) {
        if (!(f.slice('derived.'.length) in DERIVED_INPUTS)) err(path, `unknown derived fact ${f}`);
        continue;
      }
      for (const input of profileInputsOf(f)) {
        if (!questionsByFact[input] && !factLabels[input]) err(path, `fact ${input} has no question in the catalog, so it could never be answered`);
      }
    }
    for (const ref of datasetRefs(e)) {
      const ds = datasets.get(ref.dataset);
      if (!ds) {
        err(path, `unknown dataset ${ref.dataset}`);
        continue;
      }
      if (ref.param && !(ds.periods ?? []).some((p) => ref.param! in p.values)) err(path, `dataset ${ref.dataset} has no parameter ${ref.param}`);
      if (ref.field && !Object.values(ds.entries ?? {}).some((row) => ref.field! in row)) err(path, `dataset ${ref.dataset} has no field ${ref.field}`);
    }
  };

  for (const cls of c.classifications) {
    dupes(cls.criteria.map((x) => x.id), `${cls.id}.criteria`);
    const ids = new Set(cls.criteria.map((x) => x.id));
    if (cls.logic) for (const id of logicIds(cls.logic)) if (!ids.has(id)) err(`${cls.id}.logic`, `refers to unknown criterion ${id}`);
    for (const cr of cls.criteria) {
      const p = `${cls.id}.${cr.id}`;
      if (cr.expr) checkExpr(`${p}.expr`, cr.expr);
      if (cr.applicableIf) checkExpr(`${p}.applicableIf`, cr.applicableIf);
      if (cr.type === 'objective' && !cr.expr) err(p, 'objective criteria need an expression');
      for (const d of [cr.effectiveFrom, cr.effectiveUntil, cr.lastVerifiedAt]) if (!isDate(d)) err(p, `date ${d} must be YYYY-MM-DD`);
      if (cr.effectiveFrom && cr.effectiveUntil && cr.effectiveFrom > cr.effectiveUntil) err(p, 'effectiveFrom is after effectiveUntil');
      if (!cr.lastVerifiedAt) warn(p, 'no lastVerifiedAt date');
    }
  }
  for (const a of c.advisories) checkExpr(`advisories.${a.id}`, a.when);
  for (const d of c.datasets) {
    if (!isDate(d.lastVerifiedAt)) err(`datasets.${d.id}`, 'lastVerifiedAt must be YYYY-MM-DD');
    if (!d.entries && !d.periods) err(`datasets.${d.id}`, 'needs entries or periods');
    for (const p of d.periods ?? []) if (p.until && p.from > p.until) err(`datasets.${d.id}`, `period ${p.from} ends before it starts`);
  }
  return issues;
}

export type BuildResult = { ok: true; registry: Registry; issues: ValidationIssue[] } | { ok: false; issues: ValidationIssue[] };

/** Parses + validates stored content into an engine registry. */
export function buildRegistry(raw: unknown): BuildResult {
  const parsed = RulesetContent.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.slice(0, 50).map((i) => ({ severity: 'error' as const, path: i.path.join('.'), message: i.message })),
    };
  }
  const issues = validateContent(parsed.data);
  if (issues.some((i) => i.severity === 'error')) return { ok: false, issues };
  const c = parsed.data;
  return { ok: true, issues, registry: { ...c, hash: hashContent(c), factLabels } };
}

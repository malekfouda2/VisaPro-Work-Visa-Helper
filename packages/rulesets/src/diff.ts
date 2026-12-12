/** Structural diff between two ruleset versions, for reviewers: what was added, removed or changed. */
import { stableStringify } from './hash';
import type { RulesetContent } from './validate';

export interface RulesetChange {
  kind: 'added' | 'removed' | 'changed';
  area: 'classification' | 'criterion' | 'dataset' | 'advisory' | 'outOfScope' | 'version';
  id: string;
  /** Changed top-level fields (criteria/classification metadata) for 'changed'. */
  fields?: string[];
  before?: unknown;
  after?: unknown;
}

function byId<T extends { id: string }>(xs: T[]) {
  return new Map(xs.map((x) => [x.id, x]));
}

function changedFields(a: Record<string, unknown>, b: Record<string, unknown>, skip: string[] = []): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => !skip.includes(k) && stableStringify(a[k]) !== stableStringify(b[k])).sort();
}

function diffList<T extends { id: string }>(area: RulesetChange['area'], a: T[], b: T[], out: RulesetChange[]) {
  const A = byId(a);
  const B = byId(b);
  for (const [id, x] of A) if (!B.has(id)) out.push({ kind: 'removed', area, id, before: x });
  for (const [id, y] of B) {
    const x = A.get(id);
    if (!x) out.push({ kind: 'added', area, id, after: y });
    else {
      const fields = changedFields(x as Record<string, unknown>, y as Record<string, unknown>);
      if (fields.length) out.push({ kind: 'changed', area, id, fields, before: x, after: y });
    }
  }
}

export function diffRulesets(a: RulesetContent, b: RulesetContent): RulesetChange[] {
  const out: RulesetChange[] = [];
  if (a.version !== b.version) out.push({ kind: 'changed', area: 'version', id: 'version', before: a.version, after: b.version });
  const A = byId(a.classifications);
  const B = byId(b.classifications);
  for (const [id, x] of A) if (!B.has(id)) out.push({ kind: 'removed', area: 'classification', id, before: { ...x, criteria: undefined } });
  for (const [id, y] of B) {
    const x = A.get(id);
    if (!x) {
      out.push({ kind: 'added', area: 'classification', id, after: y });
      continue;
    }
    const fields = changedFields(x, y, ['criteria']);
    if (fields.length) out.push({ kind: 'changed', area: 'classification', id, fields, before: x, after: y });
    const cs: RulesetChange[] = [];
    diffList('criterion', x.criteria, y.criteria, cs);
    out.push(...cs);
  }
  diffList('dataset', a.datasets, b.datasets, out);
  diffList('advisory', a.advisories, b.advisories, out);
  diffList('outOfScope', a.outOfScope, b.outOfScope, out);
  return out;
}

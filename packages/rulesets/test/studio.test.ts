import { describe, expect, it } from 'vitest';
import { buildRegistry, contentOf, diffRulesets, hashContent, registry, runSuite, validateContent, type RulesetContent } from '../src';

const clone = <T>(x: T): T => structuredClone(x);
const content = () => clone(contentOf(registry));

describe('rules studio: content, validation and the release gate', () => {
  it('the shipped ruleset validates with no errors and passes the full suite', () => {
    expect(validateContent(contentOf(registry)).filter((i) => i.severity === 'error')).toEqual([]);
    const suite = runSuite(registry);
    expect(suite.cases.filter((c) => !c.passed)).toEqual([]);
    expect(suite.total).toBeGreaterThanOrEqual(50);
  });

  it('round-trips through stored JSON to the same hash (DB seed == code baseline)', () => {
    const built = buildRegistry(JSON.parse(JSON.stringify(contentOf(registry))));
    expect(built.ok).toBe(true);
    if (built.ok) expect(built.registry.hash).toBe(registry.hash);
    expect(hashContent(contentOf(registry))).toBe(registry.hash);
  });

  it('a changed threshold is caught by the suite (exactly 50% trade must stay not met)', () => {
    const c = content();
    const e1 = c.classifications.find((x) => x.id === 'E1_PRINCIPAL')!;
    const trade = e1.criteria.find((x) => x.id === 'E1.principal_trade')!;
    const json = JSON.stringify(trade.expr).replace('"cmp":"gt"', '"cmp":"gte"');
    expect(json).not.toBe(JSON.stringify(trade.expr));
    trade.expr = JSON.parse(json);
    const built = buildRegistry(c);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const suite = runSuite(built.registry);
    expect(suite.passed).toBe(false);
    expect(suite.cases.find((x) => x.id === 'T03')?.passed).toBe(false);
  });

  it('rejects broken references before anything runs', () => {
    const c = content();
    const h1b = c.classifications.find((x) => x.id === 'H1B')!;
    h1b.logic = { all: ['H1B.degree', 'H1B.nope'] };
    h1b.criteria[0]!.expr = { op: 'truthy', fact: 'notARealFact' };
    c.datasets = c.datasets.filter((d) => d.id !== 'eb5_thresholds');
    const issues = validateContent(c).filter((i) => i.severity === 'error').map((i) => i.message);
    expect(issues.some((m) => m.includes('unknown criterion H1B.nope'))).toBe(true);
    expect(issues.some((m) => m.includes('notARealFact'))).toBe(true);
    expect(issues.some((m) => m.includes('unknown dataset'))).toBe(true);
    expect(buildRegistry(c).ok).toBe(false);
  });

  it('rejects content that does not match the schema, with paths', () => {
    const bad = { ...content(), version: 'v2' } as unknown as RulesetContent;
    const r = buildRegistry(bad);
    expect(r.ok).toBe(false);
    expect(r.issues[0]?.path).toBe('version');
  });

  it('diff names added, removed and changed items with changed fields', () => {
    const a = content();
    const b = content();
    b.version = '1.2.0';
    const tn = b.classifications.find((x) => x.id === 'TN')!;
    tn.criteria[0]!.lastVerifiedAt = '2026-12-01';
    b.advisories = b.advisories.slice(1);
    const d = diffRulesets(a, b);
    expect(d).toContainEqual(expect.objectContaining({ kind: 'changed', area: 'version' }));
    expect(d).toContainEqual(expect.objectContaining({ kind: 'changed', area: 'criterion', id: tn.criteria[0]!.id, fields: ['lastVerifiedAt'] }));
    expect(d).toContainEqual(expect.objectContaining({ kind: 'removed', area: 'advisory', id: a.advisories[0]!.id }));
    expect(diffRulesets(a, clone(a))).toEqual([]);
  });
});

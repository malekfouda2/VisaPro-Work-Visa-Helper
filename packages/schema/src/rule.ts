import { z } from 'zod';

/**
 * Declarative rule AST (KB §7.1). Data only — never eval'd.
 * Facts are dotted paths into the applicant profile, or `derived.*` values computed by the engine.
 */

export type Expr =
  | { op: 'and'; args: Expr[] }
  | { op: 'or'; args: Expr[] }
  | { op: 'not'; arg: Expr }
  | { op: 'const'; value: boolean | null }
  /** Fact is a TriState / boolean. */
  | { op: 'truthy'; fact: string }
  /** Compare fact against literal. */
  | { op: 'cmp'; fact: string; cmp: Cmp; value: number | string | boolean }
  /** Compare fact against a dated dataset parameter (selected by asOf date). */
  | { op: 'cmpParam'; fact: string; cmp: Cmp; dataset: string; param: string }
  /** Array/string fact contains any of values. */
  | { op: 'anyOf'; fact: string; values: string[] }
  /** Any element of an array fact maps to `true` in dataset[field]. Unlisted → unknown. */
  | { op: 'lookupAny'; fact: string; dataset: string; field: string };

export type Cmp = 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq';

const CmpSchema = z.enum(['gt', 'gte', 'lt', 'lte', 'eq', 'neq']);
const factPath = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.]*$/);

export const ExprSchema: z.ZodType<Expr> = z.lazy(() =>
  z.discriminatedUnion('op', [
    z.object({ op: z.literal('and'), args: z.array(ExprSchema).min(1) }),
    z.object({ op: z.literal('or'), args: z.array(ExprSchema).min(1) }),
    z.object({ op: z.literal('not'), arg: ExprSchema }),
    z.object({ op: z.literal('const'), value: z.boolean().nullable() }),
    z.object({ op: z.literal('truthy'), fact: factPath }),
    z.object({ op: z.literal('cmp'), fact: factPath, cmp: CmpSchema, value: z.union([z.number(), z.string(), z.boolean()]) }),
    z.object({ op: z.literal('cmpParam'), fact: factPath, cmp: CmpSchema, dataset: z.string(), param: z.string() }),
    z.object({ op: z.literal('anyOf'), fact: factPath, values: z.array(z.string()).min(1) }),
    z.object({ op: z.literal('lookupAny'), fact: factPath, dataset: z.string(), field: z.string() }),
  ]),
);

export const RuleType = z.enum(['objective', 'qualitative', 'process', 'restriction']);

export const Criterion = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]+\.[a-z0-9_]+$/),
  description: z.string(),
  type: RuleType,
  sourceUrls: z.array(z.string().url()).min(1),
  effectiveFrom: z.string().nullable().default(null),
  effectiveUntil: z.string().nullable().default(null),
  lastVerifiedAt: z.string().nullable().default(null),
  /** Objective: decides met/not_met/unknown. Qualitative: optional gate — false → not_met, true → requires_review. */
  expr: ExprSchema.optional(),
  /** If evaluates false → not_applicable. */
  applicableIf: ExprSchema.optional(),
  requiresLegalReview: z.boolean().default(false),
  /** A missing prerequisite the applicant could obtain (job offer, sponsor). Failing only these → conditional_match. */
  obtainable: z.boolean().default(false),
  reasons: z
    .object({
      met: z.string().optional(),
      not_met: z.string().optional(),
      unknown: z.string().optional(),
      requires_review: z.string().optional(),
    })
    .default({}),
  evidence: z.array(z.string()).default([]),
  futureNote: z.string().optional(),
});
export type Criterion = z.infer<typeof Criterion>;
export type CriterionInput = z.input<typeof Criterion>;

/** Combines criterion results. A bare string is a criterion id. */
export type Logic = string | { all: Logic[] } | { any: Logic[] };
export const LogicSchema: z.ZodType<Logic> = z.lazy(() =>
  z.union([z.string(), z.object({ all: z.array(LogicSchema).min(1) }), z.object({ any: z.array(LogicSchema).min(1) })]),
);

export const ClassificationFamily = z.enum(['nonimmigrant', 'immigrant', 'parole', 'work_authorization']);

export const Classification = z.object({
  id: z.string().regex(/^[A-Z0-9_]+$/),
  name: z.string(),
  shortName: z.string(),
  family: ClassificationFamily,
  goals: z.array(z.string()).min(1),
  summary: z.string(),
  sponsor: z.string(),
  duration: z.string(),
  sourceUrls: z.array(z.string().url()).min(1),
  criteria: z.array(Criterion).min(1),
  /** Defaults to AND of all criteria. */
  logic: LogicSchema.optional(),
  /** Classification ids that share a visa-number queue (immigrant only). */
  visaBulletinCategory: z.string().optional(),
  nextSteps: z.array(z.string()).default([]),
});
export type Classification = z.infer<typeof Classification>;
export type ClassificationInput = z.input<typeof Classification>;

export const OutOfScopeClassification = z.object({
  id: z.string(),
  name: z.string(),
  goals: z.array(z.string()),
  reason: z.string(),
  sourceUrls: z.array(z.string().url()).min(1),
});
export type OutOfScopeClassification = z.infer<typeof OutOfScopeClassification>;

/** Profile-level notice fired when `when` evaluates true (e.g. B-1 does not authorize work). */
export const AdvisoryRule = z.object({
  id: z.string(),
  severity: z.enum(['info', 'warning']),
  when: ExprSchema,
  message: z.string(),
  sourceUrls: z.array(z.string().url()).min(1),
});
export type AdvisoryRule = z.infer<typeof AdvisoryRule>;

/** Versioned dataset with provenance (KB §6). */
export const Dataset = z.object({
  id: z.string(),
  version: z.string(),
  description: z.string(),
  sourceUrls: z.array(z.string().url()).min(1),
  publishedAt: z.string().nullable(),
  effectiveFrom: z.string().nullable(),
  retrievedAt: z.string(),
  lastVerifiedAt: z.string(),
  /** After this many days from lastVerifiedAt the dataset is stale → verification_required. */
  ttlDays: z.number().int().positive(),
  /** Keyed lookup, e.g. country → { e1: true, e2: null }. null = conditional/unknown. */
  entries: z.record(z.record(z.boolean().nullable())).optional(),
  /** Dated parameters, e.g. EB-5 thresholds. `until` inclusive; null = open-ended but still TTL-bound. */
  periods: z
    .array(
      z.object({
        from: z.string(),
        until: z.string().nullable(),
        values: z.record(z.number()),
        note: z.string().optional(),
      }),
    )
    .optional(),
});
export type Dataset = z.infer<typeof Dataset>;

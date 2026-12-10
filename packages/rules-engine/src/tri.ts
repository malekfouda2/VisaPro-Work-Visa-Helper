/** Kleene three-valued logic. `null` = unknown. Unknown is never coerced to false. */
export type Tri = boolean | null;

export function and3(values: Tri[]): Tri {
  let unknown = false;
  for (const v of values) {
    if (v === false) return false;
    if (v === null) unknown = true;
  }
  return unknown ? null : true;
}

export function or3(values: Tri[]): Tri {
  let unknown = false;
  for (const v of values) {
    if (v === true) return true;
    if (v === null) unknown = true;
  }
  return unknown ? null : false;
}

export function not3(v: Tri): Tri {
  return v === null ? null : !v;
}

/** Criterion outcome lattice used to combine classification logic. */
export type Outcome = 'met' | 'not_met' | 'unknown' | 'review';

/**
 * AND precedence: not_met > unknown > review > met.
 * Unknown objective facts are asked before qualitative review is triggered (KB §7.1: cheap gates first).
 */
export function andOutcome(values: Outcome[]): Outcome {
  if (values.includes('not_met')) return 'not_met';
  if (values.includes('unknown')) return 'unknown';
  if (values.includes('review')) return 'review';
  return 'met';
}

/**
 * OR precedence: met > unknown > review > not_met. All branches evaluated before rejecting (KB §1.2).
 * An unanswered objective branch (e.g. degree) is asked before falling back to a qualitative branch.
 */
export function orOutcome(values: Outcome[]): Outcome {
  if (values.includes('met')) return 'met';
  if (values.includes('unknown')) return 'unknown';
  if (values.includes('review')) return 'review';
  return 'not_met';
}

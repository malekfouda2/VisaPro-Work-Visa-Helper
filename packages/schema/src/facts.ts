/**
 * Path helpers for profile facts ("usOffer.permanent"). Shared by the web form, AI proposals and the API,
 * so a nested answer is always written the same way.
 */

/** Minimal parents so a nested fact can be written before its parent object exists (required strings start empty). */
export const PARENT_DEFAULTS: Record<string, Record<string, unknown>> = {
  usOffer: { employer: '', occupation: '' },
  company: {},
  startup: {},
  program: { type: 'unspecified' },
  dependent: { principalClassification: '', relationship: null },
  proposedEndeavor: { description: '' },
  immigrantPetition: { classificationId: '', status: null },
};

export function getFact(profile: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((acc, k) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[k] : undefined), profile);
}

/** Returns a copy of `profile` with `path` set to `value`. Never mutates the input. */
export function setFact<T extends object>(profile: T, path: string, value: unknown): T {
  const out = structuredClone(profile) as Record<string, unknown>;
  const write = (target: Record<string, unknown>, parts: string[]) => {
    const [head, ...rest] = parts;
    if (!head) return;
    if (rest.length === 0) {
      target[head] = value;
      return;
    }
    const current = target[head];
    const parent =
      current && typeof current === 'object' && !Array.isArray(current)
        ? { ...(current as Record<string, unknown>) }
        : { ...(PARENT_DEFAULTS[head] ?? {}) };
    target[head] = parent;
    write(parent, rest);
  };
  write(out, path.split('.'));
  return out as T;
}

/** A fact counts as answered when it has a value; null / empty string / empty list mean "not answered". */
export function isAnswered(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0);
}

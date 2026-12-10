/**
 * Parses a typed number conservatively. "." is the only decimal point. Group separators (space, comma,
 * apostrophe, underscore, no-break space) are allowed only between proper 3-digit groups, so European
 * "85.000,50" is rejected instead of being read as 85.0005: a wrong salary or investment amount is
 * worse than asking again.
 */
export function parseNumber(raw: string): number | null {
  const s = raw.trim();
  const m = /^(\d{1,3}(?:[ ,'’_  ]\d{3})+|\d+)(\.\d+)?$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]!.replace(/\D/g, '') + (m[2] ?? ''));
  return Number.isFinite(n) ? n : null;
}

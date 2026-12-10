/**
 * Calendar-accurate date utilities. All dates are YYYY-MM-DD, handled in UTC.
 * We never substitute 365 days for "one year" (KB §1.3 implementation note).
 */

export interface Interval {
  start: string;
  end: string; // inclusive
}

const DAY_MS = 86_400_000;

export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/** Adds calendar months, clamping to month end (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(s: string, months: number): string {
  const d = parseDate(s);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const targetY = y + Math.floor(m / 12);
  const targetM = ((m % 12) + 12) % 12;
  const day = Math.min(d.getUTCDate(), daysInMonth(targetY, targetM));
  return formatDate(new Date(Date.UTC(targetY, targetM, day)));
}

export function addYears(s: string, years: number): string {
  return addMonths(s, years * 12);
}

export function addDays(s: string, days: number): string {
  return formatDate(new Date(parseDate(s).getTime() + days * DAY_MS));
}

export function compareDates(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function maxDate(a: string, b: string): string {
  return a > b ? a : b;
}

export function minDate(a: string, b: string): string {
  return a < b ? a : b;
}

/**
 * Elapsed calendar months from `start` to the day after `end` (inclusive interval), fractional.
 * e.g. 2024-01-01..2024-12-31 → 12.
 */
export function calendarMonths(start: string, endInclusive: string): number {
  const endExclusive = addDays(endInclusive, 1);
  if (endExclusive <= start) return 0;
  let whole = 0;
  while (addMonths(start, whole + 1) <= endExclusive) whole++;
  const anchor = addMonths(start, whole);
  const next = addMonths(start, whole + 1);
  const remDays = (parseDate(endExclusive).getTime() - parseDate(anchor).getTime()) / DAY_MS;
  const spanDays = (parseDate(next).getTime() - parseDate(anchor).getTime()) / DAY_MS;
  return whole + remDays / spanDays;
}

/** Merges overlapping or adjacent (next day) intervals. Prevents double-counting concurrent jobs. */
export function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = intervals.filter((i) => i.start <= i.end).sort((a, b) => compareDates(a.start, b.start));
  const out: Interval[] = [];
  for (const cur of sorted) {
    const last = out[out.length - 1];
    if (last && cur.start <= addDays(last.end, 1)) {
      last.end = maxDate(last.end, cur.end);
    } else {
      out.push({ ...cur });
    }
  }
  return out;
}

export function clipInterval(i: Interval, from: string, to: string): Interval | null {
  const start = maxDate(i.start, from);
  const end = minDate(i.end, to);
  return start <= end ? { start, end } : null;
}

export function totalMonths(intervals: Interval[]): number {
  return mergeIntervals(intervals).reduce((sum, i) => sum + calendarMonths(i.start, i.end), 0);
}

export function longestContinuousMonths(intervals: Interval[]): number {
  return mergeIntervals(intervals).reduce((max, i) => Math.max(max, calendarMonths(i.start, i.end)), 0);
}

import type { Dataset } from '@visapath/schema';

/**
 * Importer for the official DOS treaty-country table (KB §9: build the full versioned table from the official source).
 *
 * Input: CSV produced from the official page (saved copy or DOS export), header:
 *   country_code,country_name,e1,e1_effective,e2,e2_effective,footnotes
 * - country_code: ISO 3166-1 alpha-2 (territories mapped to their own codes; document any mapping in footnotes)
 * - e1 / e2: yes | no | conditional   (conditional = footnoted/limited → engine returns unknown + verification)
 * - e1_effective / e2_effective: YYYY-MM-DD or empty
 *
 * The importer never guesses: malformed rows abort the whole import. A human approves the diff before publish.
 */

export interface TreatyRow {
  countryCode: string;
  countryName: string;
  e1: boolean | null;
  e1Effective: string | null;
  e2: boolean | null;
  e2Effective: string | null;
  footnotes: string;
}

export interface TreatyImportMeta {
  version: string;
  retrievedAt: string;
  publishedAt: string | null;
  sourceUrl?: string;
}

const HEADER = ['country_code', 'country_name', 'e1', 'e1_effective', 'e2', 'e2_effective', 'footnotes'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (quoted) throw new Error('CSV: unterminated quoted field');
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

function parseFlag(value: string, where: string): boolean | null {
  switch (value.trim().toLowerCase()) {
    case 'yes':
      return true;
    case 'no':
      return false;
    case 'conditional':
      return null;
    default:
      throw new Error(`${where}: expected yes | no | conditional, got "${value}"`);
  }
}

function parseDateCell(value: string, where: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (!DATE.test(v)) throw new Error(`${where}: expected YYYY-MM-DD, got "${value}"`);
  return v;
}

export function parseTreatyCsv(text: string): TreatyRow[] {
  const [header, ...body] = parseCsv(text);
  if (!header || header.map((h) => h.trim().toLowerCase()).join(',') !== HEADER.join(',')) {
    throw new Error(`CSV header must be: ${HEADER.join(',')}`);
  }
  const seen = new Set<string>();
  const rows = body.map((cells, idx) => {
    const line = `row ${idx + 2}`;
    if (cells.length !== HEADER.length) throw new Error(`${line}: expected ${HEADER.length} columns, got ${cells.length}`);
    const [code, name, e1, e1Eff, e2, e2Eff, notes] = cells.map((c) => c.trim()) as [string, string, string, string, string, string, string];
    if (!/^[A-Z]{2}$/.test(code)) throw new Error(`${line}: invalid ISO country code "${code}"`);
    if (seen.has(code)) throw new Error(`${line}: duplicate country ${code}`);
    seen.add(code);
    if (!name) throw new Error(`${line}: missing country name`);
    const row: TreatyRow = {
      countryCode: code,
      countryName: name,
      e1: parseFlag(e1, `${line} e1`),
      e1Effective: parseDateCell(e1Eff, `${line} e1_effective`),
      e2: parseFlag(e2, `${line} e2`),
      e2Effective: parseDateCell(e2Eff, `${line} e2_effective`),
      footnotes: notes,
    };
    return row;
  });
  if (rows.length === 0) throw new Error('CSV contains no rows');
  return rows;
}

export function treatyRowsToDataset(rows: TreatyRow[], meta: TreatyImportMeta): Dataset {
  return {
    id: 'treaty_countries',
    version: meta.version,
    description: 'E-1/E-2 treaty nationality — full table imported from the official DOS source',
    sourceUrls: [meta.sourceUrl ?? 'https://travel.state.gov/content/travel/en/us-visas/visa-information-resources/fees/treaty.html'],
    publishedAt: meta.publishedAt,
    effectiveFrom: null,
    retrievedAt: meta.retrievedAt,
    lastVerifiedAt: meta.retrievedAt,
    ttlDays: 30,
    entries: Object.fromEntries(rows.map((r) => [r.countryCode, { e1: r.e1, e2: r.e2 }])),
  };
}

export interface DatasetDiff {
  added: string[];
  removed: string[];
  changed: { key: string; before: unknown; after: unknown }[];
}

/** Human-review diff between the live and candidate dataset (rule-change workflow, KB §6). */
export function diffEntries(before: Dataset, after: Dataset): DatasetDiff {
  const a = before.entries ?? {};
  const b = after.entries ?? {};
  const added = Object.keys(b).filter((k) => !(k in a)).sort();
  const removed = Object.keys(a).filter((k) => !(k in b)).sort();
  const changed = Object.keys(b)
    .filter((k) => k in a && JSON.stringify(a[k]) !== JSON.stringify(b[k]))
    .sort()
    .map((key) => ({ key, before: a[key], after: b[key] }));
  return { added, removed, changed };
}

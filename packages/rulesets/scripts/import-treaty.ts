/**
 * Import the official DOS E-1/E-2 treaty table.
 *
 *   pnpm --filter @visapath/rulesets import:treaty -- <file.csv> --retrieved YYYY-MM-DD [--published YYYY-MM-DD] [--write]
 *
 * Without --write it only validates and prints the diff (dry run) for human review.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { Dataset } from '@visapath/schema';
import { diffEntries, parseTreatyCsv, treatyRowsToDataset } from '../src/datasets/treaty-import';

const here = dirname(fileURLToPath(import.meta.url));
const target = resolve(here, '../src/datasets/treaty_countries.data.json');

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

const file = process.argv.slice(2).find((a) => !a.startsWith('--') && !/^\d{4}-\d{2}-\d{2}$/.test(a));
const retrieved = arg('--retrieved');
if (!file || !retrieved || !/^\d{4}-\d{2}-\d{2}$/.test(retrieved)) {
  console.error('Usage: import-treaty <file.csv> --retrieved YYYY-MM-DD [--published YYYY-MM-DD] [--write]');
  process.exit(2);
}

const rows = parseTreatyCsv(readFileSync(file, 'utf8'));
const candidate = Dataset.parse(
  treatyRowsToDataset(rows, { version: `${retrieved}.dos`, retrievedAt: retrieved, publishedAt: arg('--published') }),
);
const current = Dataset.parse(JSON.parse(readFileSync(target, 'utf8')));
const diff = diffEntries(current, candidate);

console.log(`Parsed ${rows.length} countries. Current: ${Object.keys(current.entries ?? {}).length} (${current.version}).`);
console.log(`Added: ${diff.added.length}  Removed: ${diff.removed.length}  Changed: ${diff.changed.length}`);
for (const c of diff.changed) console.log(`  CHANGED ${c.key}: ${JSON.stringify(c.before)} -> ${JSON.stringify(c.after)}`);
for (const k of diff.removed) console.log(`  REMOVED ${k}`);

if (process.argv.includes('--write')) {
  writeFileSync(target, JSON.stringify(candidate, null, 2) + '\n');
  console.log(`Wrote ${target}. Run tests, bump RULESET_VERSION, and get a second reviewer before merging.`);
} else {
  console.log('Dry run. Re-run with --write after reviewing the diff.');
}

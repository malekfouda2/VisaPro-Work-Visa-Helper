/**
 * Applies SQL migrations using the OWNER connection (DATABASE_URL_MIGRATOR), then registers the ruleset that
 * ships in code. Never run the API as owner.
 *
 * Ruleset seeding: if no version is published yet, the code ruleset is published as the baseline. If one is
 * published and the code ships a version the database doesn't have, it is added as "approved" (it was reviewed in
 * the pull request); an approver still decides when to publish it in the rules studio.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { migrate } from '../src/db/migrator';
import { seedRuleset } from '../src/db/seed-ruleset';

const url = process.env.DATABASE_URL_MIGRATOR;
if (!url) {
  console.error('DATABASE_URL_MIGRATOR is required');
  process.exit(2);
}
const dir = process.env.MIGRATIONS_DIR ?? resolve(dirname(fileURLToPath(import.meta.url)), '../db/migrations');
const ran = await migrate(url, dir);
console.log(ran.length ? `Applied ${ran.length} migration(s).` : 'Database is up to date.');

const sql = postgres(url, { max: 1, onnotice: () => {} });
try {
  const seeded = await seedRuleset(sql);
  if (seeded) console.log(`Ruleset ${seeded.version} registered as ${seeded.status}.`);
} finally {
  await sql.end({ timeout: 5 });
}

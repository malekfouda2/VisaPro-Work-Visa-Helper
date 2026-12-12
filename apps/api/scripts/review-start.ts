/**
 * Start command for the public REVIEW copy (free hosting; see docs/DEPLOY-RENDER.md). Not for production.
 *
 * Free hosts have no pre-deploy step and no secrets manager, so this wrapper:
 *   1. derives the local master key and the runtime database password from one host-generated secret
 *      (REVIEW_SECRET), so nothing has to be pasted by hand;
 *   2. applies migrations with the owner connection (DATABASE_URL_MIGRATOR) and registers the code ruleset;
 *   3. gives the unprivileged runtime role `visapath_app` a login, and refuses to start if it can bypass
 *      row-level security;
 *   4. starts the API as `visapath_app`, never as the owner.
 */
import { createHmac } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { migrate } from '../src/db/migrator';
import { seedRuleset } from '../src/db/seed-ruleset';

function fail(msg: string): never {
  console.error(`review-start: ${msg}`);
  process.exit(2);
}

const env = process.env;
if (env.REVIEW_MODE !== 'true') fail('REVIEW_MODE=true is required; this start command is for review copies only');
const secret = env.REVIEW_SECRET;
if (!secret || secret.length < 32) fail('REVIEW_SECRET (at least 32 characters) is required');
const rawUrl = env.DATABASE_URL_MIGRATOR;
if (!rawUrl) fail('DATABASE_URL_MIGRATOR is required');

const derive = (label: string) => createHmac('sha256', secret).update(label).digest();

// Hosted Postgres strings carry client-only options (e.g. channel_binding) that would be sent to the server
// as runtime parameters and rejected. Keep sslmode, drop the rest.
const ownerUrl = new URL(rawUrl);
for (const key of [...ownerUrl.searchParams.keys()]) if (key !== 'sslmode') ownerUrl.searchParams.delete(key);
if (!ownerUrl.searchParams.has('sslmode')) ownerUrl.searchParams.set('sslmode', 'require');

const appPassword = derive('visapath-review:db:visapath_app').toString('hex');
const appUrl = new URL(ownerUrl);
appUrl.username = 'visapath_app';
appUrl.password = appPassword;

const dir = env.MIGRATIONS_DIR ?? resolve(dirname(fileURLToPath(import.meta.url)), '../db/migrations');
const ran = await migrate(ownerUrl.toString(), dir);
console.log(ran.length ? `Applied ${ran.length} migration(s).` : 'Database is up to date.');

const sql = postgres(ownerUrl.toString(), { max: 1, onnotice: () => {} });
try {
  const seeded = await seedRuleset(sql);
  if (seeded) console.log(`Ruleset ${seeded.version} registered as ${seeded.status}.`);
  // Hex only, so it is safe inside the literal. ALTER ROLE cannot take a bind parameter.
  await sql.unsafe(`ALTER ROLE visapath_app LOGIN PASSWORD '${appPassword}'`);
  const [role] = await sql<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
    SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'visapath_app'`;
  if (!role || role.rolsuper || role.rolbypassrls) fail('visapath_app must not be a superuser or bypass row-level security');
} finally {
  await sql.end({ timeout: 5 });
}

env.DATABASE_URL = appUrl.toString();
env.LOCAL_MASTER_KEYS ??= `review:${derive('visapath-review:master-key').toString('base64')}`;
env.ALLOWED_ORIGINS ??= env.APP_PUBLIC_URL;
delete env.DATABASE_URL_MIGRATOR; // the running API never holds owner credentials
delete env.REVIEW_SECRET;

console.warn('REVIEW MODE: demo AI, local encryption key, uploads disabled. Use made-up data only.');
await import('../src/main');

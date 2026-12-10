/** Applies SQL migrations using the OWNER connection (DATABASE_URL_MIGRATOR). Never run the API as owner. */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from '../src/db/migrator';

const url = process.env.DATABASE_URL_MIGRATOR;
if (!url) {
  console.error('DATABASE_URL_MIGRATOR is required');
  process.exit(2);
}
const dir = process.env.MIGRATIONS_DIR ?? resolve(dirname(fileURLToPath(import.meta.url)), '../db/migrations');
const ran = await migrate(url, dir);
console.log(ran.length ? `Applied ${ran.length} migration(s).` : 'Database is up to date.');

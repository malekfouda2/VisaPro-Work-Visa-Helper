/** Retention job: deletes expired anonymous sessions (and all their data via cascade). Schedule hourly. */
import { createDb } from '../src/db/db';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required');
  process.exit(2);
}
const db = createDb(url, 1);
try {
  const [row] = await db.sql<{ n: number }[]>`SELECT purge_expired_sessions() AS n`;
  console.log(`Purged ${row?.n ?? 0} expired session(s).`);
} finally {
  await db.close();
}

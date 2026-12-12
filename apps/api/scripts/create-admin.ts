/**
 * Bootstrap: creates (or re-enables) the first admin account, using the OWNER connection.
 * The person then signs in with SSO; their identity is linked on first sign-in by verified email.
 *   DATABASE_URL_MIGRATOR=... pnpm --filter @visapath/api create-admin you@firm.com "Your Name"
 */
import postgres from 'postgres';

const [email, name = ''] = process.argv.slice(2);
const url = process.env.DATABASE_URL_MIGRATOR;
if (!url || !email || !/^[^@\s]+@[^@\s]+$/.test(email)) {
  console.error('usage: DATABASE_URL_MIGRATOR=... create-admin <email> [display name]');
  process.exit(2);
}
const sql = postgres(url, { max: 1, onnotice: () => {} });
try {
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO staff_users (email, display_name, roles) VALUES (${email.toLowerCase()}, ${name}, ${['admin']})
    ON CONFLICT (email) DO UPDATE SET roles = (SELECT array_agg(DISTINCT r) FROM unnest(staff_users.roles || ARRAY['admin']) r), disabled_at = NULL
    RETURNING id`;
  await sql`INSERT INTO audit_log (actor_type, action, entity, entity_id) VALUES ('system', 'staff.bootstrap_admin', 'staff', ${row!.id})`;
  console.log(`Admin account ready: ${email.toLowerCase()}`);
} finally {
  await sql.end({ timeout: 5 });
}

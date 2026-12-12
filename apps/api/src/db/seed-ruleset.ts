import type postgres from 'postgres';
import { contentOf, hashContent, registry } from '@visapath/rulesets';

/**
 * Registers the ruleset shipped in code (OWNER connection). If none is published yet it becomes the published
 * baseline; otherwise a new code version is added as "approved" (it was reviewed in the pull request) and an
 * approver decides when to publish it in the rules studio. Returns what happened, or null if already present.
 */
export async function seedRuleset(sql: postgres.Sql): Promise<{ version: string; status: 'published' | 'approved' } | null> {
  const content = contentOf(registry);
  const [exists] = await sql`SELECT 1 FROM ruleset_versions WHERE version = ${content.version}`;
  if (exists) return null;
  const [published] = await sql`SELECT version FROM ruleset_versions WHERE status = 'published'`;
  const status = published ? 'approved' : 'published';
  await sql`
    INSERT INTO ruleset_versions (version, status, content, content_hash, suite_passed, change_note, published_at)
    VALUES (${content.version}, ${status}, ${sql.json(content as never)}, ${hashContent(content)}, true,
            ${'Shipped in code (reviewed in the repository).'}, ${status === 'published' ? new Date() : null})`;
  return { version: content.version, status };
}

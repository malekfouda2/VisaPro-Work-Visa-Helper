import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { Registry } from '@visapath/rules-engine';
import { buildRegistry, registry as codeRegistry } from '@visapath/rulesets';
import { DB, type Db } from '../db/db';

/**
 * The live ruleset: the version published in the rules studio, or the ruleset shipped in code when the
 * database has none yet. Cached and refreshed on an interval, so a publish on one instance reaches all of them.
 */
@Injectable()
export class RulesetService implements OnModuleDestroy {
  private readonly log = new Logger('RulesetService');
  private cached: { id: string | null; registry: Registry } = { id: null, registry: codeRegistry };
  private loadedAt = 0;
  private inflight: Promise<Registry> | null = null;
  static REFRESH_MS = 30_000;

  constructor(@Inject(DB) private readonly db: Db) {}

  async current(): Promise<Registry> {
    if (Date.now() - this.loadedAt < RulesetService.REFRESH_MS) return this.cached.registry;
    this.inflight ??= this.load().finally(() => (this.inflight = null));
    return this.inflight;
  }

  /** Forces a reload (called right after a publish on this instance). */
  async refresh(): Promise<Registry> {
    this.loadedAt = 0;
    return this.current();
  }

  private async load(): Promise<Registry> {
    try {
      const rows = await this.db.withScope({ role: 'system', roles: [] }, (tx) => tx<{ id: string; content: unknown }[]>`
        SELECT id, content FROM ruleset_versions WHERE status = 'published' LIMIT 1`);
      const row = rows[0];
      if (!row) this.cached = { id: null, registry: codeRegistry };
      else if (row.id !== this.cached.id) {
        const built = buildRegistry(row.content);
        if (built.ok) this.cached = { id: row.id, registry: built.registry };
        // A published version always passed validation; if it no longer builds (code changed underneath),
        // keep serving the last good ruleset and shout.
        else this.log.error(`published ruleset ${row.id} failed to build: ${built.issues.slice(0, 3).map((i) => i.message).join('; ')}`);
      }
    } catch (e) {
      this.log.error(`could not load published ruleset: ${e instanceof Error ? e.message : String(e)}`);
    }
    this.loadedAt = Date.now();
    return this.cached.registry;
  }

  onModuleDestroy() {
    this.inflight = null;
  }
}

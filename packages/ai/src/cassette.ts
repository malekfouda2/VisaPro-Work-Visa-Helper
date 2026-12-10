import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod/v4';
import { AiError, type AiErrorCode, type AiTask, type LlmClient, type StructuredRequest, type StructuredResult } from './gateway';

/**
 * Record / replay for live-model evals.
 * - record: call the real model and save every response, keyed by a hash of the exact request.
 * - replay: answer only from saved responses (free, deterministic). A request that was never recorded
 *   (prompt, input or model settings changed) fails loudly as a stale recording.
 * - collect: like replay, but misses are queued (for batch recording) instead of failing.
 */
export type CassetteMode = 'record' | 'replay' | 'collect';

export interface CassetteEntry {
  task: AiTask;
  model: string;
  recordedAt: string;
  /** Parsed structured output, or the error the model call ended with. */
  data?: unknown;
  error?: AiErrorCode;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
}

export interface CassetteFile {
  version: 1;
  entries: Record<string, CassetteEntry>;
}

export class StaleRecordingError extends AiError {
  constructor(readonly key: string, task: AiTask) {
    super('unavailable', `no recording for ${task} request ${key.slice(0, 12)}; re-record with --record`);
  }
}

/** Stable key: task + model settings + system prompt + content + output schema. Any change → new key. */
export function cassetteKey(req: StructuredRequest<z.ZodType>, settingsId: string): string {
  const schema = JSON.stringify(z.toJSONSchema(req.schema));
  return createHash('sha256').update(JSON.stringify([req.task, settingsId, req.system, req.content, schema])).digest('hex');
}

export class Cassette {
  readonly file: CassetteFile;
  private dirty = false;

  constructor(private readonly path: string) {
    this.file = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as CassetteFile) : { version: 1, entries: {} };
  }

  get(key: string): CassetteEntry | undefined {
    return this.file.entries[key];
  }

  put(key: string, entry: CassetteEntry): void {
    this.file.entries[key] = entry;
    this.dirty = true;
  }

  /** Drops recordings no longer used (keeps the file in step with the current eval cases). */
  prune(used: Set<string>): number {
    let n = 0;
    for (const k of Object.keys(this.file.entries)) {
      if (!used.has(k)) {
        delete this.file.entries[k];
        n++;
        this.dirty = true;
      }
    }
    return n;
  }

  save(): void {
    if (!this.dirty) return;
    const sorted = Object.fromEntries(Object.entries(this.file.entries).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(this.path, `${JSON.stringify({ version: 1, entries: sorted }, null, 2)}\n`);
    this.dirty = false;
  }
}

export interface PendingRequest {
  key: string;
  req: StructuredRequest<z.ZodType>;
}

export class CassetteLlmClient implements LlmClient {
  readonly used = new Set<string>();
  readonly pending = new Map<string, PendingRequest>();

  constructor(
    private readonly cassette: Cassette,
    private readonly mode: CassetteMode,
    /** Identifies model + effort per task, so changing them invalidates recordings. */
    private readonly settingsId: (task: AiTask) => string,
    private readonly live?: LlmClient,
  ) {}

  async structured<S extends z.ZodType>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>> {
    const key = cassetteKey(req, this.settingsId(req.task));
    this.used.add(key);
    let entry = this.cassette.get(key);

    if (!entry && this.mode === 'record') {
      if (!this.live) throw new Error('record mode needs a live client');
      try {
        const res = await this.live.structured(req);
        entry = { task: req.task, model: res.model, recordedAt: new Date().toISOString(), data: res.data, usage: res.usage };
      } catch (err) {
        if (!(err instanceof AiError)) throw err;
        if (err.code === 'unavailable') throw err; // transient: don't record outages
        entry = { task: req.task, model: 'unknown', recordedAt: new Date().toISOString(), error: err.code, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 } };
      }
      this.cassette.put(key, entry);
    }

    if (!entry) {
      if (this.mode === 'collect') {
        this.pending.set(key, { key, req });
        throw new AiError('unavailable', 'pending batch');
      }
      throw new StaleRecordingError(key, req.task);
    }

    if (entry.error) throw new AiError(entry.error, `recorded ${entry.error}`);
    // Re-validate: a schema change must not silently accept an old recording.
    const parsed = req.schema.safeParse(entry.data);
    if (!parsed.success) throw new StaleRecordingError(key, req.task);
    return { data: parsed.data, model: entry.model, usage: entry.usage, latencyMs: 0, fellBack: false };
  }
}

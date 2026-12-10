import type { z } from 'zod/v4';
import { AiError, type AiErrorCode, type AiTask, type LlmClient, type StructuredRequest, type StructuredResult } from './gateway';

/** Metrics for one model call. Never contains prompt or response content. */
export interface AiCallRecord {
  task: AiTask;
  model: string;
  outcome: 'ok' | AiErrorCode;
  fellBack: boolean;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  latencyMs: number;
}

/** Wraps a client and records metrics for every call (success or failure), for cost and guardrail monitoring. */
export class RecordingLlmClient implements LlmClient {
  readonly records: AiCallRecord[] = [];

  constructor(private readonly inner: LlmClient) {}

  async structured<S extends z.ZodType>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>> {
    const started = Date.now();
    try {
      const res = await this.inner.structured(req);
      this.records.push({
        task: req.task,
        model: res.model,
        outcome: 'ok',
        fellBack: res.fellBack,
        inputTokens: res.usage.inputTokens,
        outputTokens: res.usage.outputTokens,
        cacheReadTokens: res.usage.cacheReadTokens,
        latencyMs: res.latencyMs,
      });
      return res;
    } catch (err) {
      this.records.push({
        task: req.task,
        model: 'unknown',
        outcome: err instanceof AiError ? err.code : 'unavailable',
        fellBack: false,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        latencyMs: Date.now() - started,
      });
      throw err;
    }
  }
}

/** Locales the UI ships. AI output is only requested in these (bounded cache, no free-form locale in prompts). */
export const SUPPORTED_LOCALES = ['en', 'es', 'ar', 'hi', 'zh', 'pt', 'fr'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

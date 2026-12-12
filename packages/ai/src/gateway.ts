import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod/v4';

/**
 * Provider-agnostic LLM gateway. Every AI feature goes through `structured()`:
 * one call, schema-constrained output, no tools that can change state.
 * The rules engine never depends on this — if AI is unavailable the app falls back to forms/templates.
 */

export type AiTask =
  | 'intake_extraction'
  | 'document_extraction'
  | 'question_phrasing'
  | 'result_explanation'
  | 'evidence_mapping'
  | 'case_brief'
  | 'source_change_summary';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface TaskSettings {
  model: string;
  effort: Effort;
  maxTokens: number;
}

/**
 * Defaults: Claude Opus 5.5 for every task (effort tuned per task).
 * Cheaper tiers (e.g. claude-sonnet-5-5 / claude-haiku-5-5) can be set per task via config — a cost decision
 * to make after running the eval harness, not a code change.
 */
export const DEFAULT_TASK_SETTINGS: Record<AiTask, TaskSettings> = {
  intake_extraction: { model: 'claude-opus-5-5', effort: 'medium', maxTokens: 8000 },
  document_extraction: { model: 'claude-opus-5-5', effort: 'medium', maxTokens: 12000 },
  question_phrasing: { model: 'claude-opus-5-5', effort: 'low', maxTokens: 2000 },
  result_explanation: { model: 'claude-opus-5-5', effort: 'medium', maxTokens: 12000 },
  evidence_mapping: { model: 'claude-opus-5-5', effort: 'high', maxTokens: 12000 },
  case_brief: { model: 'claude-opus-5-5', effort: 'medium', maxTokens: 12000 },
  source_change_summary: { model: 'claude-opus-5-5', effort: 'medium', maxTokens: 8000 },
};

export type ContentBlock = Anthropic.Beta.BetaContentBlockParam;

export interface StructuredRequest<S extends z.ZodType> {
  task: AiTask;
  /** Stable system prompt (cached). Must not contain per-request data. */
  system: string;
  content: ContentBlock[];
  schema: S;
}

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
}

export interface StructuredResult<T> {
  data: T;
  model: string;
  usage: AiUsage;
  latencyMs: number;
  /** True when the server-side refusal fallback served the request. */
  fellBack: boolean;
}

export type AiErrorCode = 'refused' | 'invalid_output' | 'truncated' | 'unavailable';

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

export interface LlmClient {
  structured<S extends z.ZodType>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>>;
}

export interface ClaudeClientOptions {
  /** Omit to let the SDK resolve credentials (ANTHROPIC_API_KEY, or an `ant auth login` profile). */
  apiKey?: string;
  settings?: Partial<Record<AiTask, Partial<TaskSettings>>>;
  timeoutMs?: number;
}

export class ClaudeClient implements LlmClient {
  /** Exposed for the batch path (evals); application code should go through `structured()`. */
  readonly client: Anthropic;
  private readonly settings: Record<AiTask, TaskSettings>;

  constructor(opts: ClaudeClientOptions = {}) {
    this.client = new Anthropic({
      ...(opts.apiKey ? { apiKey: opts.apiKey } : {}),
      maxRetries: 2,
      timeout: opts.timeoutMs ?? 90_000,
    });
    this.settings = Object.fromEntries(
      (Object.keys(DEFAULT_TASK_SETTINGS) as AiTask[]).map((t) => [t, { ...DEFAULT_TASK_SETTINGS[t], ...opts.settings?.[t] }]),
    ) as Record<AiTask, TaskSettings>;
  }

  settingsFor(task: AiTask): TaskSettings {
    return this.settings[task];
  }

  async structured<S extends z.ZodType>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>> {
    const s = this.settings[req.task];
    const started = Date.now();
    let response;
    try {
      response = await this.client.beta.messages.parse({
        model: s.model,
        max_tokens: s.maxTokens,
        // Refusal fallback: on a safety decline the API re-runs the request on a suitable fallback model.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: s.effort, format: betaZodOutputFormat(req.schema) },
        system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: req.content }],
      });
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) throw new AiError('unavailable', 'rate limited');
      if (err instanceof Anthropic.APIConnectionError) throw new AiError('unavailable', 'connection failed');
      if (err instanceof Anthropic.APIError) throw new AiError('unavailable', `api error ${err.status ?? ''}`.trim());
      // Anything else (e.g. output failed schema parsing) is an invalid model output.
      throw new AiError('invalid_output', 'model output could not be parsed');
    }

    if (response.stop_reason === 'refusal') throw new AiError('refused', 'model declined the request');
    if (response.stop_reason === 'max_tokens') throw new AiError('truncated', 'model output truncated');
    if (response.parsed_output == null) throw new AiError('invalid_output', 'no structured output');

    const iterations = (response.usage as { iterations?: { type: string }[] | null }).iterations ?? [];
    return {
      data: response.parsed_output as z.infer<S>,
      model: response.model,
      usage: {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
      },
      latencyMs: Date.now() - started,
      fellBack: iterations.some((i) => i.type === 'fallback_message'),
    };
  }
}

/** Deterministic test double: scripted handlers per task, records every request it receives. */
export class FakeLlmClient implements LlmClient {
  readonly calls: StructuredRequest<z.ZodType>[] = [];

  constructor(private readonly handlers: Partial<Record<AiTask, (req: StructuredRequest<z.ZodType>) => unknown>>) {}

  async structured<S extends z.ZodType>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>> {
    this.calls.push(req);
    const handler = this.handlers[req.task];
    if (!handler) throw new AiError('unavailable', `no fake handler for ${req.task}`);
    const out = handler(req);
    if (out instanceof AiError) throw out;
    const parsed = req.schema.safeParse(out);
    if (!parsed.success) throw new AiError('invalid_output', 'fake output failed schema');
    return {
      data: parsed.data,
      model: 'fake',
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
      latencyMs: 0,
      fellBack: false,
    };
  }
}

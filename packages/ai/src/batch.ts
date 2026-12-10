import type Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { CassetteEntry, PendingRequest } from './cassette';
import type { ClaudeClient } from './gateway';

/**
 * Sends queued requests through the Message Batches API (50% price; asynchronous, usually minutes).
 * Same model / effort / prompts / schema as the live client. Batches can't use `fallbacks`,
 * so a refusal is recorded as `refused` rather than retried on a fallback model.
 */
export async function runBatch(
  claude: ClaudeClient,
  pending: PendingRequest[],
  opts: { pollMs?: number; log?: (msg: string) => void } = {},
): Promise<Map<string, CassetteEntry>> {
  const log = opts.log ?? (() => {});
  const byId = new Map<string, PendingRequest>();
  const requests = pending.map((p, i) => {
    const id = `r${i}`;
    byId.set(id, p);
    const s = claude.settingsFor(p.req.task);
    const { type, schema } = zodOutputFormat(p.req.schema as never);
    return {
      custom_id: id,
      params: {
        model: s.model,
        max_tokens: s.maxTokens,
        output_config: { effort: s.effort, format: { type, schema } },
        system: [{ type: 'text' as const, text: p.req.system, cache_control: { type: 'ephemeral' as const } }],
        messages: [{ role: 'user' as const, content: p.req.content as Anthropic.ContentBlockParam[] }],
      },
    };
  });

  const created = await claude.client.messages.batches.create({ requests });
  log(`batch ${created.id}: ${requests.length} request(s) submitted`);
  let batch = created;
  while (batch.processing_status !== 'ended') {
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 30_000));
    batch = await claude.client.messages.batches.retrieve(created.id);
    log(`batch ${created.id}: ${batch.request_counts.processing} processing, ${batch.request_counts.succeeded} done`);
  }

  const out = new Map<string, CassetteEntry>();
  const now = new Date().toISOString();
  for await (const r of await claude.client.messages.batches.results(created.id)) {
    const p = byId.get(r.custom_id);
    if (!p) continue;
    if (r.result.type !== 'succeeded') {
      log(`  ${r.custom_id} (${p.req.task}): ${r.result.type} — will be re-queued next round`);
      continue; // errored / expired / canceled: transient, not recorded
    }
    const msg = r.result.message;
    const usage = {
      inputTokens: msg.usage.input_tokens,
      outputTokens: msg.usage.output_tokens,
      cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
    };
    const base = { task: p.req.task, model: msg.model, recordedAt: now, usage };
    if (msg.stop_reason === 'refusal') {
      out.set(p.key, { ...base, error: 'refused' });
      continue;
    }
    if (msg.stop_reason === 'max_tokens') {
      out.set(p.key, { ...base, error: 'truncated' });
      continue;
    }
    const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      out.set(p.key, { ...base, error: 'invalid_output' });
      continue;
    }
    const parsed = p.req.schema.safeParse(json);
    out.set(p.key, parsed.success ? { ...base, data: parsed.data } : { ...base, error: 'invalid_output' });
  }
  return out;
}

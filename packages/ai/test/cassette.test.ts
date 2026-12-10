import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AiError, Cassette, CassetteLlmClient, extractFromMessage, FakeLlmClient, StaleRecordingError } from '../src';

const path = () => join(mkdtempSync(join(tmpdir(), 'cassette-')), 'rec.json');
const settings = () => 'claude-opus-5-5|medium|8000';
const reply = () => ({ facts: [{ path: 'citizenships', valueJson: '["EG"]', quote: 'Egyptian' }], clarifyingQuestion: null });
const input = { message: "I'm Egyptian", draft: {}, locale: 'en' };

describe('record / replay', () => {
  it('records live responses once, then replays them without calling the model', async () => {
    const file = path();
    const live = new FakeLlmClient({ intake_extraction: reply });
    const rec = new Cassette(file);
    await extractFromMessage(new CassetteLlmClient(rec, 'record', settings, live), input);
    await extractFromMessage(new CassetteLlmClient(rec, 'record', settings, live), input); // already recorded
    rec.save();
    expect(live.calls).toHaveLength(1);

    const replay = new CassetteLlmClient(new Cassette(file), 'replay', settings);
    const out = await extractFromMessage(replay, input);
    expect(out.accepted.map((f) => f.path)).toEqual(['citizenships']);
    expect(JSON.parse(readFileSync(file, 'utf8')).entries).not.toHaveProperty('prompt');
  });

  it('treats a changed prompt input or model setting as stale', async () => {
    const file = path();
    const rec = new Cassette(file);
    await extractFromMessage(new CassetteLlmClient(rec, 'record', settings, new FakeLlmClient({ intake_extraction: reply })), input);
    rec.save();

    const other = new CassetteLlmClient(new Cassette(file), 'replay', settings);
    await expect(extractFromMessage(other, { ...input, message: "I'm Indian" })).rejects.toBeInstanceOf(StaleRecordingError);
    const otherModel = new CassetteLlmClient(new Cassette(file), 'replay', () => 'claude-sonnet-5-5|high|8000');
    await expect(extractFromMessage(otherModel, input)).rejects.toBeInstanceOf(StaleRecordingError);
  });

  it('replays recorded refusals as errors and does not record outages', async () => {
    const file = path();
    const rec = new Cassette(file);
    const refused = new CassetteLlmClient(rec, 'record', settings, new FakeLlmClient({ intake_extraction: () => new AiError('refused', 'no') }));
    await expect(extractFromMessage(refused, input)).rejects.toMatchObject({ code: 'refused' });
    const down = new CassetteLlmClient(rec, 'record', settings, new FakeLlmClient({ intake_extraction: () => new AiError('unavailable', 'down') }));
    await expect(extractFromMessage(down, { ...input, message: 'other' })).rejects.toMatchObject({ code: 'unavailable' });
    expect(Object.keys(rec.file.entries)).toHaveLength(1);
  });

  it('collect mode queues misses for a batch instead of calling the model', async () => {
    const collector = new CassetteLlmClient(new Cassette(path()), 'collect', settings);
    await expect(extractFromMessage(collector, input)).rejects.toThrow('pending batch');
    await expect(extractFromMessage(collector, input)).rejects.toThrow('pending batch');
    expect(collector.pending.size).toBe(1); // identical requests are queued once
  });

  it('prunes recordings no longer used', async () => {
    const rec = new Cassette(path());
    const live = new FakeLlmClient({ intake_extraction: reply });
    const c1 = new CassetteLlmClient(rec, 'record', settings, live);
    await extractFromMessage(c1, input);
    await extractFromMessage(c1, { ...input, message: 'old case' });
    const c2 = new CassetteLlmClient(rec, 'replay', settings);
    await extractFromMessage(c2, input);
    expect(rec.prune(c2.used)).toBe(1);
  });
});

describe('batch recording', () => {
  it('sends queued requests as one batch with the live settings and maps results back by id', async () => {
    const { runBatch, DEFAULT_TASK_SETTINGS } = await import('../src');
    const collector = new CassetteLlmClient(new Cassette(path()), 'collect', settings);
    await extractFromMessage(collector, input).catch(() => {});
    await extractFromMessage(collector, { ...input, message: 'refuse me' }).catch(() => {});
    await extractFromMessage(collector, { ...input, message: 'error me' }).catch(() => {});

    let sent: any;
    const message = (text: string, stop = 'end_turn') => ({
      model: 'claude-opus-5-5', stop_reason: stop, content: [{ type: 'text', text }],
      usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0 },
    });
    const fakeClaude = {
      settingsFor: (t: keyof typeof DEFAULT_TASK_SETTINGS) => DEFAULT_TASK_SETTINGS[t],
      client: {
        messages: {
          batches: {
            create: async (body: any) => ((sent = body), { id: 'b1', processing_status: 'in_progress' }),
            retrieve: async () => ({ id: 'b1', processing_status: 'ended', request_counts: { processing: 0, succeeded: 2 } }),
            results: async () =>
              (async function* () {
                yield { custom_id: 'r0', result: { type: 'succeeded', message: message(JSON.stringify(reply())) } };
                yield { custom_id: 'r1', result: { type: 'succeeded', message: message('', 'refusal') } };
                yield { custom_id: 'r2', result: { type: 'errored', error: { error: { type: 'api_error' } } } };
              })(),
          },
        },
      },
    };
    const entries = await runBatch(fakeClaude as never, [...collector.pending.values()], { pollMs: 0 });

    expect(sent.requests).toHaveLength(3);
    const params = sent.requests[0].params;
    expect(params).toMatchObject({ model: 'claude-opus-5-5', output_config: { effort: 'medium', format: { type: 'json_schema' } } });
    expect(params).not.toHaveProperty('fallbacks'); // not allowed in batches
    expect(typeof params.output_config.format.parse).toBe('undefined'); // plain JSON, no helper functions
    expect(entries.size).toBe(2); // errored request is not recorded; it is re-queued next round
    const vals = [...entries.values()];
    expect(vals.find((e) => e.data)).toBeTruthy();
    expect(vals.find((e) => e.error === 'refused')).toBeTruthy();
  });
});

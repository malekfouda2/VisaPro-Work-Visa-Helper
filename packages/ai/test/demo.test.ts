import { describe, expect, it } from 'vitest';
import { DemoLlmClient, extractFromMessage } from '../src';

describe('demo client (scripted, no AI)', () => {
  it('picks up simple facts and labels every reply as scripted', async () => {
    const r = await extractFromMessage(new DemoLlmClient(), {
      message: "I'm Egyptian, I have a master's in Computer Science from Cairo University in Egypt, June 2019, 6 years backend dev, and a job offer from a US company.",
      draft: {},
      locale: 'en',
    });
    const paths = r.accepted.map((f) => f.path);
    expect(paths).toEqual(expect.arrayContaining(['citizenships', 'hasUSJobOffer', 'education']));
    expect(r.accepted.find((f) => f.path === 'citizenships')!.value).toEqual(['EG']);
    expect(r.clarifyingQuestion).toMatch(/Demo mode/);
  });

  it('asks for something when nothing is recognised', async () => {
    const r = await extractFromMessage(new DemoLlmClient(), { message: 'hello', draft: {}, locale: 'en' });
    expect(r.accepted).toHaveLength(0);
    expect(r.clarifyingQuestion).toMatch(/citizenship/);
  });
});

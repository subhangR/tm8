import { describe, expect, it, vi } from 'vitest';

import { geminiDecides } from '../../src/voice/gemini.js';

const KEY = 'test-key-of-nobody';
const answering = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
const question = { called: { type: 'noul' as const, instructions: 'To tm8?', criteria: { true: 'yes', false: 'no' } } };

describe('Gemini Decision 2', () => {
  it('asks the Decisions API, the key in a header only, and counts what it cost', async () => {
    const doFetch = answering(200, { answers: { called: { type: 'noul', noul: 0.9 } }, usage: { total_input_tokens: 2_000 } });
    const answer = await geminiDecides(KEY, doFetch, () => 5).ask({ sentence: 'Ada: hi' }, question);
    expect(answer).toMatchObject({ ok: true, response: { answers: { called: { noul: 0.9 } } }, call: { latencyMs: 0, costUsd: 0.0002 } });
    const [url, init] = doFetch.mock.calls[0] as [string, { headers: Record<string, string>; body: string }];
    expect(init.headers['x-goog-api-key']).toBe(KEY);
    expect(url + init.body).not.toContain(KEY);
    expect(JSON.parse(init.body)).toMatchObject({ model: 'gemini-decision-2', input: '{"sentence":"Ada: hi"}', questions: { called: { type: 'noul', criteria: { true_description: 'yes', false_description: 'no' } } } });
  });

  it('says why there is no answer, and never passes on what Google wrote', async () => {
    const why = async (status: number, body: unknown = { error: { message: `refused ${KEY}` } }) => geminiDecides(KEY, answering(status, body)).ask({}, question);
    expect(await why(402)).toMatchObject({ ok: false, reason: 'no_credit' });
    expect(await why(403)).toMatchObject({ ok: false, reason: 'key_refused' });
    expect(await why(400, { error: { details: [{ reason: 'API_KEY_INVALID' }] } })).toMatchObject({ ok: false, reason: 'key_refused' });
    expect(await why(200, {})).toMatchObject({ ok: false, reason: 'not_understood' });
    expect(JSON.stringify(await why(500))).not.toContain(KEY);
    const broken = vi.fn(async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    expect(await geminiDecides(KEY, broken).ask({}, question)).toMatchObject({ ok: false, reason: 'network' });
  });
});

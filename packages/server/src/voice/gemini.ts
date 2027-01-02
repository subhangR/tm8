/**
 * GEMINI DECISION 2 behind the interface Jev has (`Decides`): the same fixed questions, asked of Google's Decisions API.
 * https://aistudio.google.com/docs/decisions-api, v1beta, read on 2 January 2027. The key goes in a header and into no
 * message: what Google answers to a refused request is never passed on, only its number.
 */
import type { Decides } from './judge.js';

const AT = 'https://generativelanguage.googleapis.com/v1beta/decisions';
const MODEL = 'gemini-decision-2';
/** Per 1M tokens read. Answers cost nothing. */
const USD = 0.1;
const LIMIT_MS = 4_000;

const WHY: Readonly<Record<number, string>> = { 400: 'http_error', 401: 'key_refused', 402: 'no_credit', 403: 'key_refused', 429: 'rate_limited' };

/** Jev's words for yes and no are `true` and `false`; Google refuses them and has its own. */
const asGoogle = (questions: Parameters<Decides['ask']>[1]) => Object.fromEntries(Object.entries(questions).map(([name, one]) => [name, one.type === 'noul'
  ? { ...one, criteria: { true_description: one.criteria.true, false_description: one.criteria.false } } : one]));

export function geminiDecides(apiKey: string, doFetch: typeof fetch = globalThis.fetch, now: () => number = Date.now): Decides {
  return {
    async ask(state, questions) {
      const started = now();
      const call = (inputTokens = 0) => ({ latencyMs: now() - started, inputTokens, costUsd: (inputTokens * USD) / 1e6 });
      try {
        const response = await doFetch(AT, {
          method: 'POST',
          headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
          body: JSON.stringify({ model: MODEL, input: JSON.stringify(state), questions: asGoogle(questions) }),
          signal: AbortSignal.timeout(LIMIT_MS),
        });
        /* Google says 400 to a key that is none. */
        if (!response.ok) return { ok: false, reason: /API_KEY_INVALID/.test(await response.text().catch(() => '')) ? 'key_refused' : WHY[response.status] ?? 'server_error', call: call() };
        const body = (await response.json()) as { answers?: object; usage?: { total_input_tokens?: number } };
        if (!body.answers) return { ok: false, reason: 'not_understood', call: call() };
        return { ok: true, response: { answers: body.answers }, call: call(body.usage?.total_input_tokens) };
      } catch (cause) {
        return { ok: false, reason: (cause as Error | null)?.name === 'TimeoutError' ? 'timeout' : 'network', call: call() };
      }
    },
  };
}

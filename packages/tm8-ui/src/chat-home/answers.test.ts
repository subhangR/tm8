/**
 * THE WORDS OF EVERY ANSWER, one row per code.
 * The whole way through the screen is `model-change-answers.test.tsx` and
 * `account-used-up.test.tsx`; here is the table itself, and the promise that holds for
 * each row: decided from codes, no identifier, none of the server's sentences outside
 * `details`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollabError, type CommandErrorCode, type EntityId } from '@tm8/contract';
import { retiredWordsIn } from '../domain/words';
import { accountAnswer, changeAnswer, chatDeleted, detailsOf, lockWords, neverAnswered, sendAnswer, stopAnswer, stopHistory, turnEnd, untilWords, whoseLogin } from './answers';

const SERVER = 'unsupported chat model: claude-opus-4-1 on this node';
const context = { what: 'model' as const, stays: 'Sonnet 4.5', asked: 'Opus 4.1', maker: 'Anthropic' };
const error = (code: string, details?: Record<string, unknown>) =>
  new CollabError(code as CommandErrorCode, SERVER, details ? { details } : undefined);

afterEach(() => { vi.unstubAllGlobals(); });

describe('a change that did not happen', () => {
  it.each<[string, Record<string, unknown> | undefined, string, string[]]>([
    ['conflict', undefined, 'Anthropic has no login here.', ['add-login', 'another-model']],
    ['conflict', { reason: 'no_default' }, 'This space has no login that everybody uses.', ['another-login', 'add-login']],
    ['conflict', { reason: 'stale' }, 'That login stopped working. Sign it in again.', ['another-login', 'add-login']],
    ['conflict', { reason: 'something new' }, 'Anthropic has no login here.', ['add-login', 'another-model']],
    ['forbidden', { provider: 'anthropic' }, 'This space does not allow that login for Anthropic.', ['another-login', 'another-model']],
    ['forbidden', undefined, 'You may not change this chat.', []],
    ['rate_limited', undefined, 'Too many changes at once.', ['try-again']],
    ['limit_exceeded', undefined, 'Too many changes at once.', ['try-again']],
    ['unauthenticated', undefined, 'You are signed out.', []],
    ['invalid_input', undefined, 'This server does not offer Opus 4.1.', ['another-model']],
    ['upstream_unavailable', { httpStatus: 503 }, 'This server cannot do it right now.', ['try-again']],
    ['something_new', undefined, 'tm8 does not know why.', ['try-again']],
  ])('%s %j', (code, details, why, doors) => {
    const answer = changeAnswer(error(code, details), context);
    expect(answer.title).toBe('The model did not change.');
    expect(answer.why).toContain(why);
    expect(answer.why).toContain('This chat still uses Sonnet 4.5.');
    expect(answer.doors).toEqual(doors);
    expect(`${answer.title} ${answer.why}`).not.toMatch(/claude-|node/);
    // For the person who runs the server, behind a press.
    expect(answer.details).toContain(SERVER);
    expect(answer.details).toContain(code);
  });

  it('nobody answered: offline is told from a server that is silent', () => {
    const silent = error('upstream_unavailable');
    expect(neverAnswered(silent)).toBe(true);
    expect(neverAnswered(error('upstream_unavailable', { httpStatus: 502 }))).toBe(false);
    expect(changeAnswer(silent, context).why).toContain('tm8 did not answer.');
    vi.stubGlobal('navigator', { onLine: false });
    expect(changeAnswer(silent, context).why).toContain('There is no connection.');
  });

  it('not known whether it was stored: says that, and does not name the model', () => {
    const answer = changeAnswer(error('upstream_unavailable'), { ...context, unsure: true });
    expect(answer.title).toBe('The new model is not confirmed.');
    expect(answer.why).not.toContain('Sonnet');
  });

  it('a login that did not change says so, and a maker nobody named is not made up', () => {
    expect(changeAnswer(error('conflict'), { ...context, what: 'login', maker: null })).toMatchObject({
      title: 'The login did not change.', why: 'This model has no login here.',
    });
  });

  it('the request to look for stands with the server’s words', () => {
    expect(detailsOf(error('forbidden', { serverRequestId: 'req-7' }))).toBe(`${SERVER} (forbidden · request req-7)`);
    expect(detailsOf(new Error('plain'))).toBe('plain');
  });
});

describe('the other answers', () => {
  it('a message that was not sent is still in the box, whatever the reason', () => {
    for (const failure of [error('conflict'), error('internal'), error('upstream_unavailable'), new Error('x')]) {
      expect(sendAnswer(failure, { maker: 'Anthropic' })).toMatchObject({ title: 'Your message was not sent.' });
      expect(sendAnswer(failure, { maker: 'Anthropic' }).why).toContain('It is still in the box.');
    }
    expect(chatDeleted(error('not_found')).why).toContain('still in the box');
    expect(stopAnswer(error('internal'))).toMatchObject({ title: 'The answer could not be stopped.', why: 'It goes on.' });
  });

  it('a lock names the person when tm8 knows who, and the thing it is about', () => {
    expect(lockWords({ kind: 'not-yours' }, 'Ada')).toBe('Only Ada can change the model here. Ada started this chat. A new chat can start on any model.');
    expect(lockWords({ kind: 'not-yours' }, null, 'login')).toBe('Only the person who started this chat can change its login.');
    expect(lockWords({ kind: 'server-too-old' }, null)).toBe('This server is too old to change a chat’s model. It needs an update. A new chat can start on any model.');
  });

  it('an answer that stopped: a cause only when the server gave one', () => {
    expect(turnEnd(undefined)).toEqual({ title: 'This answer stopped.' });
    expect(turnEnd('provider_error')).toEqual({ title: 'This answer stopped.' });
    expect(turnEnd('agent_silent').title).toBe('The agent went silent and was stopped.');
    expect(stopHistory('provider_limit', false).title).toBe('Stopped. The account was used up.');
    expect(stopHistory('login_failed', false).title).toBe('Stopped. The login no longer worked.');
    expect(stopHistory('restart', false)).toEqual({ title: 'A restart of tm8 cut this answer before it began.' });
    expect(stopHistory('restart', true)).toEqual({ title: 'A restart of tm8 cut this answer.', why: 'What it did until then may have taken effect. Tell it to go on.' });
  });
});

describe('the account', () => {
  const now = Date.parse('2026-12-28T10:00:00.000Z');
  it('says whose it is where the chat’s own setting says so', () => {
    const used = (whose: string | null) => accountAnswer({ by: 'provider_limit', endsAt: null }, { maker: 'Anthropic', whose, back: false, now }).title;
    expect(used(whoseLogin({ source: 'member' }, true))).toBe('Your Anthropic account is used up.');
    expect(used(whoseLogin({ source: 'space' }, true))).toBe('This space’s Anthropic account is used up.');
    expect(accountAnswer({ by: 'login_failed', endsAt: null }, { maker: 'OpenAI', whose: whoseLogin({ source: 'node' }, true), back: false, now }).title)
      .toBe('This server’s OpenAI login no longer works.');
    // Automatic picks one by itself, a shared one has a name of its own, and "mine" is the starter's.
    expect(whoseLogin({ source: 'auto' }, true)).toBeNull();
    expect(whoseLogin({ source: 'space', credentialId: 'x' as EntityId }, true)).toBeNull();
    expect(whoseLogin({ source: 'member' }, false)).toBeNull();
  });

  it('says until when only when the maker said it, in the reader’s own time', () => {
    const until = accountAnswer({ by: 'provider_limit', endsAt: '2026-12-31T13:00:00.000Z' }, { maker: 'Anthropic', back: true, now });
    expect(until.title).toBe(`This Anthropic account is used up until ${untilWords('2026-12-31T13:00:00.000Z', now)}.`);
    expect(until.why).toBe('Your message is back in the box. Use another login or another model, or wait until then.');
    expect(untilWords('2026-12-28T18:30:00.000Z', now)).toMatch(/^\d\d:\d\d$/);
    expect(untilWords('2026-12-31T13:00:00.000Z', now)).toMatch(/^\S+\u00a0Dec\u00a031,\u00a0\d\d:\d\d$/);

    const open = accountAnswer({ by: 'provider_limit', endsAt: null }, { maker: 'Anthropic', back: false, now });
    expect(open.title).toBe('This Anthropic account is used up.');
    expect(open.why).toBe('Anthropic did not say until when. Use another login or another model, or try again later.');
    expect(accountAnswer({ by: 'provider_limit', endsAt: null }, { maker: null, back: false, now }).title).toBe('This account is used up.');
    expect(accountAnswer({ by: 'login_failed', endsAt: null }, { maker: 'OpenAI', back: false, now }).title).toBe('The OpenAI login of this chat no longer works.');
  });
});

it('none of the answers uses a retired word', () => {
  const all = [
    ...['conflict', 'forbidden', 'rate_limited', 'invalid_input', 'upstream_unavailable', 'version_conflict', 'internal'].map((code) => changeAnswer(error(code), context)),
    sendAnswer(error('internal'), { maker: null }), stopAnswer(error('internal')), chatDeleted(error('not_found')),
    ...['agent_silent', 'runtime_lost', 'delivery_unknown', 'lease_lost', 'preparation_failed', 'phase_timeout', 'spawn_failed', 'provider_not_sent', 'interrupted'].map(turnEnd),
    stopHistory('restart', true), accountAnswer({ by: 'provider_limit', endsAt: null }, { maker: null, back: true }),
  ];
  for (const { title, why } of all) expect(retiredWordsIn(`${title} ${why ?? ''}`), title).toEqual([]);
});

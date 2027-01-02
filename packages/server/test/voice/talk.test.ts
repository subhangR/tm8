import type { EntityId, SpaceId, VoiceTalkSettings } from '@tm8/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Judgement } from '../../src/voice/judge.js';
import { calls, cardOr, EMPTY_MS, messageFor, readReply, sameWords, VoiceTalk, WORK_QUIET_MS, type Reply, type Speaker, type TalkPorts } from '../../src/voice/talk.js';

const room = { id: 'room' as EntityId, title: 'general', spaceId: 'space' as SpaceId };
const person = (name: string): Speaker => ({ memberId: name.toLowerCase() as EntityId, name, identity: { kind: 'bearer', identityId: name } });
const ada = person('Ada');
const bo = person('Bo');
const TASK: Judgement = { kind: 'task', sure: 0.9, forId: null, taskId: null, lasting: 0.9, called: false, closed: false };
const TALK: Judgement = { ...TASK, kind: 'talk' };

function setUp(options: { judge?: (text: string) => Judgement | null; settings?: Partial<VoiceTalkSettings> } = {}) {
  const here = new Set([ada, bo]);
  const posts: { by: string; body: string }[] = [];
  const replies: Reply[] = [];
  const known = { tasks: [{ id: 't1' as EntityId, title: 'Login page' }], people: [{ id: 'bo' as EntityId, name: 'Bo', agent: false }, { id: 'w' as EntityId, name: 'Worker', agent: true }] };
  const ports: TalkPorts = {
    present: () => [...here].map(({ memberId, name }) => ({ memberId, name })),
    nudge: vi.fn(),
    judgeFor: async () => (options.judge ? { of: 'jev', judge: async ({ line }) => options.judge!(line.text) } : null),
    known: async () => known,
    session: async (_, __, id) => (id === 'gone' ? null : { title: 'Main', status: 'running' }),
    post: async (by, _, body) => { posts.push({ by: by.name, body }); return `m${posts.length}`; },
    replies: async () => replies,
    load: async () => ({ sessionId: 's' as EntityId, onSubject: true, onWork: false, afterPauseSec: null, everyMin: null, atEnd: true, decides: null, wakeWords: [], ...options.settings }),
    save: vi.fn(async () => undefined),
  };
  const talk = new VoiceTalk(ports, () => Date.now());
  const say = (by: Speaker, text: string, level = 0.5) => talk.say(room, by, { text, level, typed: false });
  return { talk, ports, posts, replies, here, say, settle: () => vi.advanceTimersByTimeAsync(0) };
}

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
afterEach(() => { vi.useRealTimers(); });

describe('the talk of a voice room', () => {
  it('is for those in the room, and takes nothing before somebody switches it on', async () => {
    const { talk, here, say } = setUp();
    await expect(say(ada, 'hello')).rejects.toMatchObject({ code: 'conflict' });
    await talk.listen(room, ada, true);
    expect((await say(ada, 'hello there')).lines).toHaveLength(1);
    expect(await talk.state(room, bo)).toMatchObject({ on: true, onBy: 'Ada' });
    here.delete(bo);
    await expect(talk.state(room, bo)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('keeps the louder of two microphones that heard one sentence, and both of two short answers', async () => {
    const { talk, say } = setUp();
    await talk.listen(room, ada, true);
    await say(ada, 'We ship the login page on Friday.', 0.2);
    expect((await say(bo, 'we ship the login page Friday', 0.6)).lines.map((line) => line.name)).toEqual(['Bo']);
    expect((await say(ada, 'we ship the login page on friday', 0.1)).lines).toHaveLength(1);
    await say(ada, 'Yes.');
    expect((await say(bo, 'Yes.')).lines).toHaveLength(3);
  });

  it('hands over at once when tm8 is called, with everything said since, as the one who called', async () => {
    const { talk, say, posts, settle } = setUp();
    await talk.listen(room, ada, true);
    await say(ada, 'The login page is broken on the phone.');
    await settle();
    expect(posts).toEqual([]);
    await say(bo, 'tm8, make that a task.');
    await settle();
    expect(posts).toHaveLength(1);
    expect(posts[0]!.by).toBe('Bo');
    expect(posts[0]!.body).toContain('Ada: The login page is broken on the phone.\nBo: tm8, make that a task.');
    expect(posts[0]!.body).toContain('Your FIRST step');
    await say(ada, 'tm8, and who works on it?');
    await settle();
    expect(posts[1]!.body).not.toContain('login page is broken');
    expect(posts[1]!.body).not.toContain('How this room works');
  });

  it('hands over at once when a wake word of the room is said, as soon as it is set', async () => {
    const { talk, ports, say, posts, settle } = setUp();
    await talk.listen(room, ada, true);
    await say(ada, 'Jarvis, make that a task.');
    await settle();
    expect(posts).toEqual([]);
    await talk.set(room, ada, { wakeWords: ['Jarvis'] });
    expect(ports.save).toHaveBeenCalledWith(room.id, expect.objectContaining({ wakeWords: ['Jarvis'], sessionId: 's' }));
    await say(bo, 'Jarvis, and who does it?');
    await settle();
    expect(posts).toMatchObject([{ by: 'Bo', body: expect.stringContaining('You were spoken to.') }]);
  });

  it('brings answers back as words and as cards', async () => {
    const { talk, say, replies, settle } = setUp();
    await talk.listen(room, ada, true);
    await say(ada, 'tm8, make that a task.');
    await settle();
    expect((await talk.state(room, ada)).waits).toBe(true);
    replies.push({ id: 'r1', text: 'Here it is.\nTASK: Fix the login page on the phone | for: Bo | Seen on an iPhone', at: '' });
    await vi.advanceTimersByTimeAsync(1_500);
    const now = await talk.state(room, bo);
    expect(now.waits).toBe(false);
    expect(now.said.map((one) => one.text)).toEqual(['Here it is.']);
    expect(now.cards).toMatchObject([{ kind: 'task', title: 'Fix the login page on the phone', forName: 'Bo', text: 'Seen on an iPhone', by: 'claude', state: 'open' }]);
  });

  it('does a card once, and tells the session with the next message', async () => {
    const { talk, say, posts, settle } = setUp({ judge: () => TASK });
    await talk.listen(room, ada, true);
    await say(ada, 'Somebody has to fix the login page.');
    await settle();
    const [card] = (await talk.state(room, ada)).cards;
    await talk.endCard(room, ada, card!.id, 'done', 'new-task' as EntityId);
    const after = await talk.endCard(room, bo, card!.id, 'no', null);
    expect(after.cards.every((one) => one.state !== 'no')).toBe(true);
    await say(ada, 'tm8, start on it.');
    await settle();
    expect(posts[0]!.body).toContain('it is task new-task');
  });

  it('shows a card nobody asked for to the one it concerns, and only its number to the others', async () => {
    const { talk, say, settle } = setUp({ judge: () => ({ ...TASK, forId: 'bo' as EntityId }) });
    await talk.listen(room, ada, true);
    await say(ada, 'Bo, please fix the login page.');
    await settle();
    expect(await talk.state(room, bo)).toMatchObject({ others: 0, cards: [{ forName: 'Bo', by: 'jev' }] });
    expect(await talk.state(room, ada)).toMatchObject({ others: 1, cards: [] });
  });

  it('makes no card of small talk, of what is unsure, or twice of the same', async () => {
    const { talk, say, settle } = setUp({ judge: (text) => (text.startsWith('Nice') ? TALK : text.startsWith('Maybe') ? { ...TASK, sure: 0.5 } : TASK) });
    await talk.listen(room, ada, true);
    for (const text of ['Nice weather today in Hyderabad.', 'Maybe we could look at it some day.', 'We have to fix the login page today.', 'Yes, we have to fix the login page.']) { await say(ada, text); await settle(); }
    expect((await talk.state(room, ada)).cards).toHaveLength(1);
  });

  it('hands over by its own settings, and never small talk', async () => {
    const { talk, say, posts, settle } = setUp({ judge: (text) => (text.includes('weather') ? TALK : TASK), settings: { afterPauseSec: 20 } });
    await talk.listen(room, ada, true);
    await say(ada, 'Nice weather.');
    await vi.advanceTimersByTimeAsync(21_000);
    expect(posts).toHaveLength(0);
    await say(ada, 'We have to fix the login page today.');
    await settle();
    await vi.advanceTimersByTimeAsync(15_000);
    await say(bo, 'The weather again.');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(posts).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toContain('They paused.');
  });

  it('hands over when the subject ends, if it is set so', async () => {
    for (const onSubject of [true, false]) {
      const { talk, say, posts, settle } = setUp({ judge: () => ({ ...TASK, closed: true }), settings: { onSubject } });
      await talk.listen(room, ada, true);
      await say(ada, 'Good, that is settled. Now the town.');
      await settle();
      expect(posts).toHaveLength(onSubject ? 1 : 0);
    }
  });

  it('forgets everything when the room is empty, after handing over the rest, and not for a short break', async () => {
    const { talk, say, posts, here } = setUp({ judge: () => TASK });
    await talk.listen(room, ada, true);
    await say(ada, 'We have to fix the login page today.');
    here.clear();
    talk.changed(room.id);
    await vi.advanceTimersByTimeAsync(EMPTY_MS / 2);
    here.add(ada);
    talk.changed(room.id);
    await vi.advanceTimersByTimeAsync(EMPTY_MS);
    expect((await talk.state(room, ada)).lines).toHaveLength(1);
    here.clear();
    talk.changed(room.id);
    await vi.advanceTimersByTimeAsync(EMPTY_MS + 1);
    expect(posts).toHaveLength(1);
    here.add(ada);
    expect(await talk.state(room, ada)).toMatchObject({ on: false, lines: [], cards: [], said: [] });
  });

  it('sends nothing anywhere while no session is connected', async () => {
    const { talk, say, posts, settle } = setUp({ settings: { sessionId: null } });
    await talk.listen(room, ada, true);
    await say(ada, 'tm8, make that a task.');
    await settle();
    expect(posts).toEqual([]);
    await expect(talk.catchThat(room, ada)).rejects.toMatchObject({ code: 'conflict' });
    await expect(talk.set(room, ada, { sessionId: 'gone' as EntityId })).rejects.toMatchObject({ code: 'not_found' });
  });
});

/* Said in a real room on 2 January 2027; names of people are changed. What the model answers is set here, not asked. */
describe('what was said in a real room', () => {
  const CALLS = ['TMIT.', 'Tear meet.', 'TMID భయం పని చేయట్లేదు భయ్యా.', 'లేదు భయ్యా టీమేడ్ భయ్యా పని చేయట్లేదు.', 'TMAలో ఎలా ఉంది లొకేషన్ మైక్రోఫోన్ ఎలా ఉంది మేబీ బ్లాక్ చేయొచ్చు.', 'ఫిక్స్ చేయడానికి పనిచేయి ఓకే DM8 అంటే అప్పుడు వెళ్తుంది నీకు మెసేజ్.'];
  const CHATTER = ['ఓకే.', 'Can you hear me?', 'అలా అలా అలా ఇప్పుడు మాట్లాడు.', 'బట్ అది కాక.', 'ఇదే ఒక టీమేటర్.'];
  /** Each of these became a card, and somebody pressed No. */
  const REFUSED = ['కట్టి చేస్తా.', 'క్లోజూమ్.', 'ఇన్పుట్ ఇన్పుట్ కొట్టు.', 'కంప్యూటర్ సెట్టింగ్ అందులో ఆడియోలోకి వెళ్ళు.', 'లీవ్ అయిపో ఛానల్ నుంచి పేజ్ క్లోజ్ చేసి.', 'అరే డిస్కార్డు క్లోజ్ చేసేసి ఇందులో పేజీ రిలోడ్ చేయరా ఒకసారి.'];
  const WANTED = ['చాలా sessions ఇందాక close అయిపోయినాయి అవన్నీ resume చేయాలి.', 'నెక్స్ట్ నిన్న ఈరోజు పనిచేసిన ఓపెన్ టాస్కులు PRలు చూడమన్నా'];

  it('goes to the session at once when tm8 is named, however it was written', async () => {
    for (const text of CALLS) {
      const { talk, say, posts, settle } = setUp({ judge: () => TALK });
      await talk.listen(room, ada, true);
      const { lines } = await say(ada, text);
      await settle();
      expect(posts, text).toHaveLength(1);
      expect(lines).toHaveLength(1);
      expect((await talk.state(room, ada)).lines[0]!.state, text).toMatchObject({ sent: true, why: 'called' });
    }
  });
  it('is no call when it is chatter', () => { for (const text of CHATTER) expect(calls(text), text).toBe(false); });

  it('goes after a short silence when it is work, without the name, and with what led to it', async () => {
    const { talk, say, posts, settle } = setUp({ judge: (text) => (text === WANTED[0] ? TASK : TALK), settings: { onWork: true } });
    await talk.listen(room, ada, true);
    await say(ada, CHATTER[0]!);
    await say(ada, WANTED[0]!);
    await settle();
    expect((await talk.state(room, ada)).lines.map((line) => line.state)).toEqual([{ sent: false, because: 'talk' }, { sent: false, because: 'soon' }]);
    await vi.advanceTimersByTimeAsync(WORK_QUIET_MS - 1_000);
    await say(ada, CHATTER[3]!);
    await vi.advanceTimersByTimeAsync(WORK_QUIET_MS - 1_000);
    expect(posts).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toContain(WANTED[0]);
    expect((await talk.state(room, ada)).lines.map((line) => line.state)).toEqual(Array(3).fill({ sent: true, why: 'work', at: expect.any(String) }));
  });

  it('never goes for chatter alone', async () => {
    const { talk, say, posts } = setUp({ judge: () => TALK, settings: { onWork: true } });
    await talk.listen(room, ada, true);
    for (const text of CHATTER) await say(ada, text);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(posts).toEqual([]);
  });

  it('makes no card of what somebody should press or open now, nor of a few words', () => {
    for (const text of REFUSED) expect(cardOr({ sure: 0.95, lasting: 0.3 }, text, []), text).toMatch(/passing|short/);
    for (const text of REFUSED.slice(0, 3)) expect(cardOr({ sure: 1, lasting: 1 }, text, []), text).toBe('short');
    for (const text of WANTED) {
      expect(cardOr({ sure: 0.9, lasting: 0.9 }, text, []), text).toBe('card');
      expect(cardOr({ sure: 0.8, lasting: 0.9 }, text, []), text).toBe('unsure');
      expect(cardOr({ sure: 0.9, lasting: 0.9 }, text, [text]), text).toBe('twice');
    }
  });
});

describe('a session that is busy or away', () => {
  it('gets what had to wait as soon as it has answered, or after a while without an answer', async () => {
    for (const answers of [true, false]) {
      const { talk, say, posts, replies, settle } = setUp({ judge: () => TASK, settings: { onWork: true } });
      await talk.listen(room, ada, true);
      await say(ada, 'tm8, look at the login page.');
      await settle();
      await say(ada, 'And the sign up page has to be fixed too.');
      await vi.advanceTimersByTimeAsync(WORK_QUIET_MS + 10);
      expect(posts).toHaveLength(1);
      expect((await talk.state(room, ada)).lines[1]!.state).toEqual({ sent: false, because: 'busy' });
      if (answers) replies.push({ id: 'r', text: 'On it.', at: '' });
      await vi.advanceTimersByTimeAsync(answers ? 1_500 : 90_000);
      expect(posts).toHaveLength(2);
      expect(posts[1]!.body).toContain('sign up page');
    }
  });
  it('shows that nothing was sent when it cannot be reached, and sends it with the next', async () => {
    const { talk, ports, say, posts, settle } = setUp();
    const { post } = ports;
    ports.post = async () => { throw new Error('gone'); };
    await talk.listen(room, ada, true);
    await say(ada, 'tm8, look at the login page.');
    await settle();
    expect((await talk.state(room, ada)).lines[0]!.state).toEqual({ sent: false, because: 'trouble' });
    ports.post = post;
    await say(ada, 'tm8, once more.');
    await settle();
    expect(posts[0]!.body).toContain('login page');
    expect((await talk.state(room, ada)).lines.every((line) => line.state.sent)).toBe(true);
  });
  it('proposes nothing that stands there, and says so to the session', async () => {
    const { talk, say, posts, replies, settle } = setUp({ judge: () => TASK });
    await talk.listen(room, ada, true);
    await say(ada, 'Somebody has to fix the checkout page today.');
    await settle();
    await say(ada, 'tm8, hello.');
    await settle();
    expect(posts[0]!.body).toContain('A card stands there already: "Somebody has to fix the checkout page today."');
    replies.push({ id: 'r', text: 'TASK: Fix the checkout page today\nTASK: Write the news', at: '' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect((await talk.state(room, ada)).cards.map((card) => card.title)).toEqual(['Somebody has to fix the checkout page today.', 'Write the news']);
  });
});

describe('its small parts', () => {
  it('knows when it is called', () => {
    for (const text of ['tm8, hello', 'Hey TM8 do it', 'T M 8 make a task', 'tm eight, please', 'ok t.m.8']) expect(calls(text), text).toBe(true);
    for (const text of ['at ten past eight', 'item 8 is done', 'tm80', 'the team ate']) expect(calls(text), text).toBe(false);
  });
  it('knows its name with a Telugu or Hindi ending on it', () => {
    for (const text of ['tm8లో ఏముంది', 'ఇది tm8కి చెప్పు', 'tm8को बोलो']) expect(calls(text), text).toBe(true);
  });
  it('is called by the wake words of the room, as whole words and in any script', () => {
    const wake = ['Jarvis', 'hey computer', 'భయ్యా', 'C++'];
    for (const text of ['jarvis, make a task', 'Hey  Computer do it', 'ok hey-computer', 'Jarvisకి చెప్పు', 'భయ్యా, ఇది చూడు', 'భయ్యాకి చెప్పు', 'C++ please', 'tm8, hello']) expect(calls(text, wake), text).toBe(true);
    for (const text of ['Jarvison is here', 'the computer is slow', 'భయ్యాలు వచ్చారు']) expect(calls(text, wake), text).toBe(false);
    expect(calls('jarvis, make a task')).toBe(false);
    expect(calls('nothing here', ['', ' '])).toBe(false);
  });
  it('compares sentences in any script', () => {
    expect(sameWords('లాగిన్ పేజీ ఫోన్ లో పని చేయడం లేదు', 'లాగిన్ పేజీ ఫోన్ లో పని చేయడం లేదు')).toBe(1);
    expect(sameWords('we ship it today', 'the town is pretty now')).toBeLessThan(0.3);
  });
  it('reads tasks out of an answer', () => {
    expect(readReply('On it.\n- TASK: A | for: Bo\nTASK: B')).toEqual({ said: 'On it.', tasks: [{ title: 'A', forName: 'Bo', text: '' }, { title: 'B', forName: null, text: '' }] });
  });
  it('keeps a message within what tm8 takes, and the newest words in it', () => {
    const lines = Array.from({ length: 400 }, (_, n) => ({ name: 'Ada', text: `${n} ${'word '.repeat(20)}`, typed: false }));
    const { body, left } = messageFor({ title: 'general', told: false }, 'called', lines, [], null, { name: 'Ada' });
    expect(body.length).toBeLessThanOrEqual(9_000);
    expect(body).toContain('Ada: 399 ');
    expect(body).not.toContain(`Ada: ${left - 1} `);
    expect(body).toContain(`Ada: ${left} `);
    expect(body).toContain('Answer Ada.');
  });
});

describe('what happened behind the talk', () => {
  it('tells each step: heard, decided and what follows, sent, answered, and what was not sent', async () => {
    const { talk, say, replies, settle } = setUp({ judge: (text) => (text.includes('fix') ? TASK : text.includes('coffee') ? { ...TALK, closed: true } : { ...TASK, sure: 0.5 }) });
    await talk.listen(room, ada, true);
    await say(ada, 'Was the coffee good today?');
    await settle();
    await say(ada, 'Somebody should fix the login page.');
    await say(ada, 'Maybe also the other thing over there.');
    await settle();
    await say(ada, 'tm8, what do you think?');
    await settle();
    replies.push({ id: 'r1', text: 'I am on it.', at: new Date().toISOString() });
    await vi.advanceTimersByTimeAsync(800);
    const { events, spent, unsent, deciding } = await talk.state(room, ada);
    expect(events.map((one) => one.what)).toEqual(['heard', 'decided', 'held', 'heard', 'heard', 'decided', 'card', 'decided', 'heard', 'sent', 'answered']);
    expect(events.filter((one) => one.what === 'decided').map((one) => one.then)).toEqual([['subject'], ['card', 'kept'], ['unsure', 'kept']]);
    expect(events.find((one) => one.what === 'held')).toMatchObject({ because: 'talk' });
    expect(events.find((one) => one.what === 'sent')).toMatchObject({ why: 'called', body: expect.stringContaining('fix the login page') });
    expect(spent).toMatchObject({ asked: 3, failed: 0 });
    expect([unsent, deciding]).toEqual([0, 0]);
  });

  it('shows a card of one person, and what came of it, to nobody else', async () => {
    const { talk, say, settle } = setUp({ judge: () => TASK });
    await talk.listen(room, ada, true);
    await say(ada, 'Somebody should fix the login page.');
    await settle();
    const [card] = (await talk.state(room, ada)).cards;
    await talk.endCard(room, ada, card!.id, 'no', null);
    await say(ada, 'tm8, hello');
    await settle();
    const sent = async (by: Speaker) => (await talk.state(room, by)).events.find((one) => one.what === 'sent') as { body: string };
    expect((await talk.state(room, bo)).events.map((one) => one.what)).toEqual(['heard', 'decided', 'heard', 'sent']);
    expect((await sent(ada)).body).toContain('Ada pressed No');
    expect((await sent(bo)).body).not.toContain('Ada pressed No');
  });

  it('counts an answer that somebody marks as wrong, once, and takes it back', async () => {
    const { talk, say, settle } = setUp({ judge: () => null });
    await talk.listen(room, ada, true);
    await say(ada, 'Somebody should fix the login page.');
    await settle();
    const { events, spent } = await talk.state(room, bo);
    expect(spent).toMatchObject({ asked: 1, failed: 1 });
    const id = events.find((one) => one.what === 'decided')!.id;
    await talk.mark(room, bo, id, true);
    expect((await talk.mark(room, ada, id, true)).spent.wrong).toBe(1);
    expect((await talk.mark(room, ada, id, false)).spent.wrong).toBe(0);
  });
});

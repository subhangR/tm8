/**
 * MADE-UP SPACES FOR THE BROWSER, in the sizes a real one has: one lead with 46 helpers and 560 messages, a day of 100 sessions
 * with 400 helpers and 5,000 messages, a text of 20,000 characters, a Space where nobody has said anything, and a session its
 * reader may not open. How many messages two of them exchange, and how long a text is, follows what was measured in a real
 * session. The names and every word are about a roof garden that does not exist.
 */
import { talkParty, type TalkGroup, type TalkMessage, type TalkParty } from '@tm8/contract';
import { message, party, person, type World } from './talk.testkit';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The same numbers in the same order every time. */
function dice(seed: number): () => number {
  let s = seed;
  return () => { s = (s * 1_103_515_245 + 12_345) % 2_147_483_648; return s / 2_147_483_648; };
}
const uuid = (n: number): string => `01a00000-0000-7000-8000-${String(n).padStart(12, '0')}`;

/* ------------------------------------------------------------------ words */

const NAMES = [
  'Builder: pump control', 'Reviewer: pump control', 'Builder: the raised beds and what grows in them', 'Reviewer: raised beds, first look', 'Tester: a dry week in one night',
  'Builder: rain sensor', 'Reviewer: rain sensor and the clock', 'Drawing: where every pipe runs', 'Builder: tank and overflow', 'Reviewer: tank and overflow', 'Fresh reader: the watering plan',
  'Builder: evening light', 'Reviewer: evening light', 'Gardener: which plants stand next to each other', 'Tester: frost in the first week of April', 'Builder: tool shed door', 'Reviewer: tool shed door',
  'Planner: what to sow and when', 'Builder: compost and its smell', 'Fresh reader: the whole plan, without knowing any of it', 'Builder: greenhouse vents', 'Reviewer: greenhouse vents, storm and heat',
  'Drawing: the stairs, with a rail for children', 'Builder: seed list', 'Tester: one person with two watering cans', 'Reviewer: seed list', 'Builder: harvest calendar', 'Reviewer: harvest calendar',
  'Bookkeeper: what the garden costs in a year', 'Builder: bird net', 'Builder: beehive, only if the neighbours agree', 'Reviewer: beehive', 'Fresh reader: signs and labels', 'Builder: signs and labels',
  'Tester: everything at once, on the hottest day', 'Builder: water meter', 'Reviewer: water meter', 'Drawing: a view from the street', 'Builder: fence against the wind, and how heavy it may be', 'Reviewer: fence',
  'Builder: heating mat', 'Reviewer: heating mat', 'Planner: who waters in August', 'Builder: door bell on the roof', 'Fresh reader: the letter to the house', 'Builder: rain barrel for the second roof',
] as const;
const FIRST = [
  'The pump stops by itself now when the tank is full', 'Which side of the roof gets the evening sun?', 'Two of your measurements do not fit the drawing', 'The vents open at 26 degrees and close at 22', 'Hold on: the sensor arrives a day later',
  'The bed by the stairs is too heavy for that corner', 'Ready for you to read, and one question at the end', 'Done. The overflow goes into the second barrel', 'Your numbers are right, mine were from last year', 'Use the short name everywhere: north bed',
  'I tried it with a full tank and with an empty one', 'Shall the light stay on until ten or until eleven?', 'Please read the plan again, three lines have changed', 'The rail is ten centimetres too low for a child', 'No, leave the beehive out for now',
  'Everything passes except the storm at night', 'The seeds for the north bed are on the list twice', 'Begin with the pipes, the beds can wait', 'I stop here, the rest is yours', 'What the meter says and what the bill says are not the same',
  'One more thing before you begin with the fence', 'The first week of April froze in three of ten years', 'May I move the shed door to the other side?', 'Both of your points are repaired',
] as const;
/** What a task begins with. */
const TASKS = [
  'Build this part of the garden from the drawing, and nothing beside it', 'Read this with a fresh eye, and say what is wrong before you say what is good', 'Try it as somebody who has never been on this roof',
  'Draw it once more, with the changes of this morning', 'Find out what it costs, in water, in money and in weight', 'Repair the two things that were found, and try all of it again',
] as const;
const BODY = [
  'I went through it from the first line to the last. The parts that move water are right. The part that waits for the sensor is not: it waits forever when the sensor is not there.',
  'What I did not try: rain and wind at the same time, and a tank that is only half full. Both need the real roof.', 'There are two ways:\n1. Close the valve first and then stop the pump. It takes longer and nothing can burst.\n2. Stop both at once. It is quicker, and the pipe has to hold it.',
  '**The plants.** Tomatoes, beans and basil stand together. Fennel stands alone, because nothing likes to stand next to it.', 'The list for tomorrow:\n- look at the seal of the second barrel\n- measure the bed by the stairs again\n- ask who has the key to the roof',
  'It runs with `water: 12 litres` in the morning and nothing in the evening. With more than that the tank is empty on the third day.', 'Nobody has to do anything now. I write again when the paint is dry.', 'If you see it differently, say so before noon. After that I go on with the first way.',
] as const;
/** Characters of a text at each twentieth: half of them have less than 1,130, a few have thousands. */
const SIZES = [70, 210, 310, 390, 460, 560, 650, 750, 860, 960, 1130, 1220, 1330, 1500, 1720, 1980, 2190, 2600, 3260, 4270, 16_700];

function textOf(roll: () => number, first: string, size: number): string {
  let text = first;
  while (text.length < size) text += `\n\n${BODY[Math.floor(roll() * BODY.length)]!}`;
  return text.length > size + 200 ? text.slice(0, text.lastIndexOf(' ', size)) : text;
}
const pick = <T>(roll: () => number, list: readonly T[]): T => list[Math.floor(roll() * list.length)]!;

/** What two say to each other: a task or a first word, then forth and back with pauses, and at the end perhaps a report. */
function dialogue(roll: () => number, lead: TalkParty, other: TalkParty, start: number, n: number, minutes: number): TalkMessage[] {
  const out: TalkMessage[] = [];
  let at = start; let from = lead;
  for (let i = 0; i < n; i++) {
    const to = from === lead ? other : lead;
    const brief = i === 0 && lead.kind === 'session' && other.kind === 'helper';
    const report = !brief && i === n - 1 && from === other && lead.kind === 'session' && roll() < 0.7;
    const first = brief ? other.name! : pick(roll, FIRST); const asks = !brief && !report && first.endsWith('?');
    out.push(message(from, to, at, {
      kind: brief ? 'brief' : report ? 'report' : 'message', summary: report ? null : first, text: textOf(roll, brief ? pick(roll, TASKS) : first, SIZES[Math.floor(roll() * SIZES.length)]!), asks,
      purpose: brief ? 'task' : asks ? 'question' : null, arrived: !brief && roll() < 0.006 ? 'no' : 'yes',
    }));
    at += (1 + roll() * minutes) * MINUTE;
    if (roll() < 0.8) from = to;
  }
  return out;
}
const inOrder = (messages: TalkMessage[], now: number): TalkMessage[] => messages.filter((m) => Date.parse(m.at) <= now).sort((a, b) => a.at.localeCompare(b.at));

/* ----------------------------------------------------------------- Spaces */

const MODELS = ['claude-opus-5-6', 'claude-opus-5-5', 'claude-fable-5-2', 'gpt-6-astra', 'not_known'];
const helperOf = (sessionId: string, i: number, name: string, startedAt: number, some: Partial<TalkParty> = {}): TalkParty => party({
  key: talkParty.helper(sessionId, `a${String(i).padStart(16, '0')}`), kind: 'helper', name, model: 'claude-opus-5-6', state: 'finished', startedBy: talkParty.session(sessionId), number: i + 1,
  startedAt: new Date(startedAt).toISOString(), ...some,
});
const sessionOf = (n: number, name: string, title: string, startedAt: number, some: Partial<TalkParty> = {}): TalkParty => party({
  key: talkParty.session(uuid(n)), kind: 'session', name, title, model: 'claude-opus-5-6', state: 'at_work', record: 'live', startedAt: new Date(startedAt).toISOString(), ...some,
});

/** How many messages the lead exchanges with each helper, and helpers with each other, as measured. */
const WITH_LEAD = [33, 26, 20, 19, 19, 19, 17, 17, 16, 15, 15, 15, 15, 12, 11, 9, 9, 9, 9, 8, 8, 8, 8, 8, 7, 7, 7, 7, 7, 7, 6, 6, 6, 6, 6, 6, 5, 5, 5, 5, 4, 4, 4, 4, 3, 3];
const DIRECT = [16, 14, 11, 8, 8, 7, 7, 6, 3, 3, 2, 2, 1];

/** One lead, 46 helpers, 560 messages in 38 hours. About ten of them talked in the last hour. */
export function oneSession(now: number): World {
  const roll = dice(7); const id = uuid(3); const start = now - 38 * HOUR;
  const mira = person('Mira');
  const lead = sessionOf(3, 'Studio · Lead Planner', 'A garden on the roof', start, { worksFor: mira.key });
  const topics = new Map<string, TalkGroup>();
  const helpers = NAMES.map((name, i) => {
    const topic = (name.split(': ')[1] ?? name).split(',')[0]!; const key = `helpers.${topic}`;
    topics.set(key, { key, kind: 'helpers', id: null, name: topic.charAt(0).toUpperCase() + topic.slice(1), worksFor: mira.key });
    // The last ten began within the last three hours, and most of these are still at work.
    const late = i >= NAMES.length - 10;
    return helperOf(id, i, name, late ? now - (2.6 - (i - 36) * 0.22) * HOUR : start + (i / 36) * 30 * HOUR, { group: key, worksFor: mira.key, state: late && i % 4 !== 1 ? 'at_work' : 'finished', ...(i % 9 === 4 ? { model: 'claude-fable-5-2' } : {}) });
  });
  const messages = helpers.flatMap((h, i) => dialogue(roll, lead, h, Date.parse(h.startedAt!), WITH_LEAD[(i * 17) % WITH_LEAD.length]!, i >= 36 ? 14 : 25));
  DIRECT.forEach((n, k) => { const [a, b] = [helpers[(k * 5 + 1) % 46]!, helpers[(k * 5 + 2) % 46]!]; messages.push(...dialogue(roll, a, b, Math.max(Date.parse(a.startedAt!), Date.parse(b.startedAt!)) + 20 * MINUTE, n, 9)); });
  return { now: () => now, me: mira.key, parties: [mira, lead, ...helpers], groups: [...topics.values()], messages: inOrder(messages, now) };
}

/** A whole Space of a busy day: 100 sessions, 400 helpers, 5,000 messages, and far more agents in the last hour than names have room for. */
export function wholeSpace(now: number): World {
  const roll = dice(11); const start = now - 23.5 * HOUR;
  const people = ['Mira', 'Jonas', 'Noor'].map(person);
  const teammates = ['Studio · Lead Planner', 'Gardener', 'Bookkeeper', 'Studio · Second Opinion', 'Letter writer', 'Night watch'];
  const groups: TalkGroup[] = Array.from({ length: 34 }, (_, g) => ({ key: `task.${uuid(500 + g)}`, kind: 'task', id: uuid(500 + g), name: (NAMES[g % NAMES.length]!.split(': ')[1] ?? 'The garden').replace(/^./, (c) => c.toUpperCase()), worksFor: people[g % 3]!.key }));
  const parties: TalkParty[] = [...people]; const messages: TalkMessage[] = [];
  const sessions = Array.from({ length: 100 }, (_, i) => sessionOf(1000 + i, teammates[i % teammates.length]!, `${groups[i % 34]!.name}, part ${1 + Math.floor(i / 34)}`, start + (i / 100) * 23.4 * HOUR, {
    group: groups[i % 34]!.key, worksFor: people[(i % 34) % 3]!.key, model: MODELS[i % MODELS.length]!, state: i % 5 === 0 ? 'at_work' : 'finished', ...(i === 97 ? { open: false } : {}),
  }));
  parties.push(...sessions);
  for (const [i, s] of sessions.entries()) {
    const id = uuid(1000 + i);
    const own = Array.from({ length: 4 }, (_, k) => helperOf(id, k, NAMES[(i * 7 + k * 3) % NAMES.length]!, Date.parse(s.startedAt!) + k * 6 * MINUTE, { model: MODELS[(i + k) % 4]!, state: s.state === 'at_work' && k > 1 ? 'at_work' : 'finished', open: s.open }));
    parties.push(...own);
    for (const h of own) messages.push(...dialogue(roll, s, h, Date.parse(h.startedAt!), 11, 7));
    if (i > 0 && i % 2 === 0) messages.push(...dialogue(roll, s, sessions[i - 1]!, Date.parse(s.startedAt!) + 20 * MINUTE, 12, 9));
  }
  return { now: () => now, me: people[0]!.key, parties, groups, messages: inOrder(messages, now) };
}

/** One lead and one helper, whose last message is as long as tm8 keeps them, and longer. */
export function longText(now: number): World {
  const world = oneSession(now); const roll = dice(3);
  const last = world.messages.at(-1)!;
  const text = textOf(roll, 'Everything I found, from the first pipe to the last screw', 20_000).slice(0, 20_000);
  world.messages.push({ ...message(last.from, last.to, now - 2 * MINUTE, { summary: 'Everything I found, from the first pipe to the last screw', text: text.replace('water: 12 litres', '[credential-redacted]') }), chars: 24_310, cut: true, hidden: 1 });
  return world;
}

/** Nobody has said anything yet. */
export const nothingSaid = (now: number): World => { const mira = person('Mira'); return { now: () => now, me: mira.key, parties: [mira], groups: [], messages: [] }; };

/** The last word was six hours ago. */
export const quietHour = (now: number): World => { const world = oneSession(now - 6 * HOUR); return { ...world, now: () => now }; };

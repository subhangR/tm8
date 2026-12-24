/** STEPPING IN: who can be written to, where the words really go, and what stands before them. */
import { describe, expect, it } from 'vitest';
import { talkParty, type TalkParty } from '@tm8/contract';
import { waysOf } from './step-in';
import { SESSION, conversation, helper, party, session, short } from './talk.testkit';
import { whoIn } from './words';

const LEAD = session('Studio · Lead Planner', { key: talkParty.session(SESSION) });
const PUMP = helper('Builder: pump control'); const BEDS = helper('Builder: the beds');
const OTHER = session('Bookkeeper');
const CHAT = party({ key: talkParty.chat(SESSION), kind: 'chat', name: 'Desk' });
const ways = (a: TalkParty, b: TalkParty, all = [LEAD, PUMP, BEDS, OTHER]) => waysOf(conversation(a, b, [short(a, 0)]), whoIn(all), null);
const idOf = (p: TalkParty) => p.key.split('.')[1];

describe('writing to the two of a conversation', () => {
  it('goes to a lead itself, and to its helper through it, saying for whom it is', () => {
    expect(ways(LEAD, PUMP)).toEqual([
      { label: 'Lead Planner', send: 'Send to Lead Planner', posts: [{ sessionId: SESSION, before: '' }] },
      { label: 'Builder: pump control', send: 'Send to Lead Planner, for Builder: pump control', posts: [{ sessionId: SESSION, before: 'For your helper “Builder: pump control”: ' }] },
      { label: 'Both', send: 'Send to Lead Planner, also for Builder: pump control', posts: [{ sessionId: SESSION, before: 'For you and your helper “Builder: pump control”: ' }] },
    ]);
  });
  it('goes to the lead of two helpers once, for both of them', () => {
    expect(ways(PUMP, BEDS).at(-1)).toEqual({
      label: 'Both', send: 'Send to Lead Planner, for both', posts: [{ sessionId: SESSION, before: 'For your helpers “Builder: pump control” and “Builder: the beds”: ' }],
    });
  });
  it('goes to two sessions one by one', () => {
    expect(ways(LEAD, OTHER).at(-1)).toEqual({ label: 'Both', send: 'Send to both', posts: [{ sessionId: SESSION, before: '' }, { sessionId: idOf(OTHER), before: '' }] });
  });
  it('is possible only for whom tm8 can reach', () => {
    expect(ways(CHAT, OTHER, [CHAT, OTHER]).map((w) => w.label)).toEqual(['Bookkeeper']);
    expect(ways(CHAT, CHAT, [CHAT])).toEqual([]);
  });
});

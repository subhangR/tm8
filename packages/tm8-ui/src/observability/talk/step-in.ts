/**
 * STEPPING IN: a person writes to the two of a conversation, or to one of them. tm8 can write to the agent of a session. It
 * cannot write to a helper: words for one go to the agent that started it, and say for whom they are. Which way they go is
 * said before anything is sent.
 */
import { parseTalkParty, talkParty, type TalkPair, type TalkPartyKey, type TalkSide } from '@tm8/contract';
import { nameOf, shortName, type Who } from './words';

export interface Way {
  label: string;
  /** The words on the button. */
  send: string;
  posts: { sessionId: string; /** Stands before the words. */ before: string }[];
}

export function waysOf(pair: TalkPair, who: Who, me: TalkPartyKey | null): Way[] {
  const sessionOf = (side: TalkSide): string | null => (side.kind === 'session' || side.kind === 'helper' ? parseTalkParty(side.key)!.id : null);
  /** The agent that gets the words. */
  const agentOf = (id: string): string => { const lead = [pair.a, pair.b].find((s) => s.key === talkParty.session(id)) ?? who(talkParty.session(id)); return lead ? shortName(lead, me) : 'its lead'; };
  const quoted = (side: TalkSide) => `“${nameOf(side, me)}”`;

  const one = (side: TalkSide): Way[] => {
    const sessionId = sessionOf(side);
    if (!sessionId) return [];
    const [label, agent] = [shortName(side, me), agentOf(sessionId)];
    return side.kind === 'session'
      ? [{ label, send: `Send to ${label}`, posts: [{ sessionId, before: '' }] }]
      : [{ label, send: `Send to ${agent}, for ${label}`, posts: [{ sessionId, before: `For your helper ${quoted(side)}: ` }] }];
  };
  const both = (): Way[] => {
    const [a, b] = [sessionOf(pair.a), sessionOf(pair.b)];
    if (!a || !b) return [];
    if (a !== b) return [{ label: 'Both', send: 'Send to both', posts: [...one(pair.a), ...one(pair.b)].flatMap((w) => w.posts) }];
    const helpers = [pair.a, pair.b].filter((s) => s.kind === 'helper');
    return helpers.length === 2
      ? [{ label: 'Both', send: `Send to ${agentOf(a)}, for both`, posts: [{ sessionId: a, before: `For your helpers ${helpers.map(quoted).join(' and ')}: ` }] }]
      : [{ label: 'Both', send: `Send to ${agentOf(a)}, also for ${shortName(helpers[0]!, me)}`, posts: [{ sessionId: a, before: `For you and your helper ${quoted(helpers[0]!)}: ` }] }];
  };
  return [...one(pair.a), ...(pair.a.key === pair.b.key ? [] : [...one(pair.b), ...both()])];
}

/**
 * WHAT ONE SENTENCE WAS, asked of a decision model (Jev, or Gemini Decision 2) in one request: it answers fixed questions with how sure it is,
 * and writes nothing. Code decides what follows (`talk.ts`).
 */
import type { EntityId } from '@tm8/contract';

/** What could be meant in a Space: its open tasks, and who could do something. */
export interface Known {
  readonly tasks: readonly { id: EntityId; title: string }[];
  readonly people: readonly { id: EntityId; name: string; agent: boolean }[];
}
export interface Heard {
  readonly line: { name: string; text: string };
  readonly before: readonly { name: string; text: string }[];
  readonly known: Known;
}
export interface Judgement {
  /** `talk`: nothing to do with work. */
  readonly kind: 'task' | 'decision' | 'question' | 'talk';
  readonly sure: number;
  readonly forId: EntityId | null;
  readonly taskId: EntityId | null;
  /** They speak to tm8. */
  readonly called: boolean;
  /** What was talked about before is over. */
  readonly closed: boolean;
}
/** How the asking went, also when nothing came of it. */
export interface Asked { readonly ms: number; readonly usd: number; readonly why: string | null; readonly called: number; readonly closed: number }
/** Null: it did not answer. */
export type Judge = (heard: Heard, tell?: (asked: Asked) => void) => Promise<Judgement | null>;

interface Call { readonly latencyMs: number; readonly costUsd: number }
/** A decision model for one key: `jev/jev-adapter.ts` gives Jev, `gemini.ts` Google's. */
export interface Decides {
  ask(state: unknown, questions: Record<string,
    | { type: 'noul'; instructions: string; criteria: { true: string; false: string } }
    | { type: 'choice'; instructions: string; criteria: Record<string, string> }>): Promise<{ ok: true; response: { answers: object }; call?: Call } | { ok: false; reason?: string; call?: Call }>;
}

const KINDS = ['task', 'decision', 'question', 'talk'] as const;
const NOBODY = 'nobody';
const NEW = 'new';
/** Below this it is not said who or which, and a person fills it in. */
const NAMED = 0.75;
const YES = 0.8;

export function judgeWith(client: Decides): Judge {
  return async ({ line, before, known }, tell) => {
    /* Short keys: an id is nothing to a model. */
    const people = known.people.slice(0, 60);
    const tasks = known.tasks.slice(0, 60);
    const answer = await client.ask(
      { said_before: before.map((one) => `${one.name}: ${one.text}`), sentence: `${line.name}: ${line.text}` },
      {
        kind: {
          type: 'choice', instructions: 'People of a team talk in a voice room. What is `sentence`, read after `said_before`? The words were written down by a machine and may be wrong.',
          criteria: {
            task: 'It names work that somebody should now do, or somebody takes work on.',
            decision: 'They settle how something will be. No work is named.',
            question: 'A question about the work that nobody has answered yet.',
            talk: 'Anything else: greeting, joke, agreement, a story, how things are, an idea nobody took up.',
          },
        },
        who: {
          type: 'choice', instructions: 'Who is to do the work that `sentence` names? "I" is the one who speaks. Choose somebody only if it was said.',
          criteria: { [NOBODY]: 'It was not said who, or there is no work in it.', ...Object.fromEntries(people.map((one, n) => [`p${n}`, `${one.name}${one.agent ? ', an AI teammate' : ''}`])) },
        },
        which: {
          type: 'choice', instructions: 'Is the work that `sentence` names part of a task that exists already?',
          criteria: { [NEW]: 'None of these, or there is no work in it.', ...Object.fromEntries(tasks.map((one, n) => [`t${n}`, one.title.slice(0, 160)])) },
        },
        called: { type: 'noul', instructions: 'Does the speaker talk to tm8, the computer in the room, and want something of it?', criteria: { true: 'They speak to tm8 and ask it for something.', false: 'They speak to the people in the room, also if they talk about tm8 as the product they build.' } },
        closed: { type: 'noul', instructions: 'Does `sentence` end what was talked about in `said_before`, or turn to another subject?', criteria: { true: 'The subject before it is finished, or another one begins.', false: 'They are still on the same subject, or nothing was said before.' } },
      },
    );
    const asked = { ms: answer.call?.latencyMs ?? 0, usd: answer.call?.costUsd ?? 0 };
    if (!answer.ok) { tell?.({ ...asked, why: answer.reason ?? 'no_answer', called: 0, closed: 0 }); return null; }
    const { kind, who, which, called, closed } = answer.response.answers as Record<string, { choice?: string; confidence?: number; noul?: number }>;
    tell?.({ ...asked, why: null, called: called?.noul ?? 0, closed: closed?.noul ?? 0 });
    const picked = <T,>(from: { choice?: string; confidence?: number } | undefined, all: readonly T[]): T | null =>
      ((from?.confidence ?? 0) >= NAMED && /^[pt]\d+$/.test(from?.choice ?? '') ? all[Number(from!.choice!.slice(1))] ?? null : null);
    return {
      kind: KINDS.find((one) => one === kind?.choice) ?? 'talk', sure: kind?.confidence ?? 0,
      forId: picked(who, people)?.id ?? null, taskId: picked(which, tasks)?.id ?? null,
      called: (called?.noul ?? 0) >= YES, closed: before.length > 2 && (closed?.noul ?? 0) >= YES,
    };
  };
}

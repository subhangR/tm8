/**
 * WHAT ONE SENTENCE WAS, asked of a decision model (Jev, or Gemini Decision 2) in one request: it answers fixed questions with how sure it is,
 * and writes nothing. Code decides what follows (`talk.ts`).
 */
import { TM8_HEARD_AS, VOICE_SURE, type EntityId } from '@tm8/contract';

/** What could be meant in a Space: its open tasks, and who could do something. */
export interface Known {
  readonly tasks: readonly { id: EntityId; title: string }[];
  readonly people: readonly { id: EntityId; name: string; agent: boolean }[];
}
export interface Heard {
  readonly line: { name: string; text: string };
  readonly before: readonly { name: string; text: string }[];
  readonly known: Known;
  /** What tm8 answers to in this room besides its name. */
  readonly wakeWords?: readonly string[];
}
export interface Judgement {
  /** `talk`: nothing to do with work. */
  readonly kind: 'task' | 'decision' | 'question' | 'talk';
  readonly sure: number;
  readonly forId: EntityId | null;
  readonly taskId: EntityId | null;
  /** How sure it is that the work outlasts the talk, 0 to 1. Without it there is no card. */
  readonly lasting: number;
  /** They speak to tm8. */
  readonly called: boolean;
  /** What was talked about before is over. */
  readonly closed: boolean;
}
/** How the asking went, also when nothing came of it. */
export interface Asked { readonly ms: number; readonly usd: number; readonly why: string | null; readonly called: number; readonly closed: number; readonly lasting: number }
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
/** Of what speech writes for "tm8", enough to know the kind. */
const MISHEARD = TM8_HEARD_AS.filter((one) => /^(?:TMIT|TMID|TMI|TMAT|DM8|tear meet|టీఎం|టీఎం ఎయిట్|టీఎంఐటీ|టీమేడ్|टीएम|टीएम एट)$/.test(one)).join(', ');

export function judgeWith(client: Decides): Judge {
  return async ({ line, before, known, wakeWords = [] }, tell) => {
    /* Short keys: an id is nothing to a model. */
    const people = known.people.slice(0, 60);
    const tasks = known.tasks.slice(0, 60);
    const answer = await client.ask(
      { said_before: before.map((one) => `${one.name}: ${one.text}`), sentence: `${line.name}: ${line.text}` },
      {
        kind: {
          type: 'choice', instructions: 'People of a team talk in a voice room. What is `sentence`, read after `said_before`? They speak English, Hindi or Telugu, often mixed. The words were written down by a machine and may be wrong.',
          criteria: {
            task: 'It names a piece of work on what the team makes or runs, that somebody should do or takes on: fix, build, write, check, find out. Not what somebody should press, open, close, join, share or say while they talk.',
            decision: 'They settle how something will be. No work is named.',
            question: 'A question about the work that nobody has answered yet and that somebody outside the talk could look up. Not "can you hear me", "do you see it" or "what is this".',
            talk: 'Anything else: greeting, joke, agreement, a story, how things are, an idea nobody took up, help with the microphone, the screen or the call itself, half a sentence, words that make no sense.',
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
        lasting: {
          type: 'noul', instructions: 'Is there work in `sentence` that should stand on the team\'s task list tomorrow?',
          criteria: {
            true: 'Yes. Read alone, by somebody who was not there, the sentence still says what is to be done and to what.',
            false: 'No. It is done within this talk or a minute after it (reload the page, leave the channel, open the settings, share the screen, look here), or it is not clear what is to be done, or no work is named.',
          },
        },
        called: { type: 'noul', instructions: `Does the speaker talk to tm8, the computer in the room, and want something of it? The machine often writes the name wrong: ${MISHEARD}, and words that sound like these mean tm8.${wakeWords.length > 0 ? ` In this room it is also called: ${wakeWords.join(', ')}.` : ''}`, criteria: { true: 'They speak to tm8 and ask it for something.', false: 'They speak to the people in the room, also if they talk about tm8 as the product they build.' } },
        closed: { type: 'noul', instructions: 'Does `sentence` end what was talked about in `said_before`, or turn to another subject?', criteria: { true: 'The subject before it is finished, or another one begins.', false: 'They are still on the same subject, or nothing was said before.' } },
      },
    );
    const asked = { ms: answer.call?.latencyMs ?? 0, usd: answer.call?.costUsd ?? 0 };
    if (!answer.ok) { tell?.({ ...asked, why: answer.reason ?? 'no_answer', called: 0, closed: 0, lasting: 0 }); return null; }
    const { kind, who, which, called, closed, lasting } = answer.response.answers as Record<string, { choice?: string; confidence?: number; noul?: number }>;
    tell?.({ ...asked, why: null, called: called?.noul ?? 0, closed: closed?.noul ?? 0, lasting: lasting?.noul ?? 0 });
    const picked = <T,>(from: { choice?: string; confidence?: number } | undefined, all: readonly T[]): T | null =>
      ((from?.confidence ?? 0) >= NAMED && /^[pt]\d+$/.test(from?.choice ?? '') ? all[Number(from!.choice!.slice(1))] ?? null : null);
    return {
      kind: KINDS.find((one) => one === kind?.choice) ?? 'talk', sure: kind?.confidence ?? 0,
      forId: picked(who, people)?.id ?? null, taskId: picked(which, tasks)?.id ?? null,
      lasting: lasting?.noul ?? 0,
      called: (called?.noul ?? 0) >= VOICE_SURE.called, closed: before.length > 2 && (closed?.noul ?? 0) >= VOICE_SURE.closed,
    };
  };
}

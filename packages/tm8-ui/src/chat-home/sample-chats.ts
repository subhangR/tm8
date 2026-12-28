/**
 * THE CHATS OF THE SAMPLE DATA, as a port that behaves like a server's: a new chat is
 * an entry of the sample space, a message gets an answer, and an answer can be stopped.
 *
 * The answer says what it is. Nobody reads a message on sample data, and a made-up
 * reply would make the page look as if it could do something it cannot.
 *
 * With a case of `sample-cases.ts` that stops answers (account used up, login failed, a
 * restart), a sent message is stopped the same way until the model or the login of the
 * chat was changed. So the way out of it can be walked, not only looked at.
 */
import type { ActorSummary, EntityId } from '@tm8/contract';
import type { CreatedHereReader } from './created-here/reader';
import type { FixtureSeam } from '../data/seam';
import { ada } from '../fixtures/actors';
import { createChatHomeFixturePort, HUMAN } from './fixtures';
import { samplePort, sampleThreads, stoppedAnswer, stopOf, type SampleCase } from './sample-cases';
import type { ChatHomePort, ChatThreadDetail, ChatThreadSummary, ChatTurn, ChatTurnItem } from './types';

const PLACEHOLDER = 'Agent turn in progress.';
/** How long the sample answer thinks, and how long it writes. */
const THINKS_MS = 900;
const WRITES_MS = 700;

/** The sample server does not know which chat made what and names everything; a chat started here made nothing. */
export function sampleCreatedHere(reader: CreatedHereReader, threads: readonly ChatThreadDetail[]): CreatedHereReader {
  const known = new Set(threads.map((thread) => thread.summary.rootId));
  return { ...reader, roots: async (input) => (known.has(input.chatId) ? reader.roots(input) : []) };
}

/** The signed-in person of the sample data wrote them, so they stand on that person's own side, as on a server. */
const writtenByAda = (thread: ChatThreadDetail): ChatThreadDetail => ({
  ...thread,
  turns: thread.turns.map((turn) => (turn.author?.id === HUMAN.id ? { ...turn, author: ada } : turn)),
});

export function sampleChatPort(seam: FixtureSeam, threads: readonly ChatThreadDetail[], which: SampleCase | null): ChatHomePort {
  const { port: basic, controls } = createChatHomeFixturePort(sampleThreads(threads, which).map(writtenByAda), {
    human: ada,
    // An entry of the space too: its tab, its row and the search know it from there.
    chatId: async ({ team: _team, ...input }) => (await seam.commands.startChat({
      clientMutationId: input.clientMutationId, spaceId: input.spaceId as never, teammateId: input.teammateId,
      model: input.model, mode: input.mode, workdirMode: input.workdirMode ?? 'scratch', body: input.body,
      ...(input.projectId ? { projectId: input.projectId } : {}), ...(input.title ? { title: input.title } : {}),
    })).chat.id,
  });
  const port = samplePort(basic, which);
  const answers = new Map<EntityId, ChatTurn[]>();
  const running = new Map<EntityId, { turn: ChatTurn; timers: ReturnType<typeof setTimeout>[]; ended: () => void }>();
  /** Chats whose model or login was changed: the account of before is not theirs any more. */
  const changed = new Set<EntityId>();
  let serial = 0;

  const agentOf = ({ config }: ChatThreadSummary): ActorSummary =>
    ({ id: config.teammateId, kind: 'team_member', displayName: config.teammateLabel, avatar: null, isAgent: true });

  /** One answer, from its first moment to its end. */
  const write = (summary: ChatThreadSummary, begunMs = 0): Promise<void> => new Promise((ended) => {
    const { rootId: chatId } = summary;
    serial += 1;
    const turn: ChatTurn = {
      messageId: `sample-answer-${String(serial)}` as EntityId, role: 'assistant', author: agentOf(summary),
      createdAt: new Date(Date.now() - begunMs).toISOString(), body: PLACEHOLDER, parts: [], turnInFlight: true,
    };
    answers.set(chatId, [...(answers.get(chatId) ?? []), turn]);
    const say = (part: ChatTurnItem) => {
      const seq = turn.parts.length;
      turn.parts.push({ ...part, seq });
      controls.emit({ type: 'chat.turn.delta', chatId, messageId: turn.messageId, seq, part });
    };
    const finish = () => {
      delete turn.turnInFlight;
      turn.body = turn.parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join('') || turn.body;
      running.delete(chatId);
      controls.emit({ type: 'chat.turn.done', chatId, messageId: turn.messageId, usage: {} });
      ended();
    };
    const line = { kind: 'text' as const, itemId: 'answer/0', revision: 1, operation: 'append' as const };
    const stop = changed.has(chatId) ? null : stopOf(which);
    const timers = stop ? [setTimeout(() => {
      const { parts, ...facts } = stoppedAnswer(stop.kind, stop.endsAt);
      for (const { seq: _seq, ...part } of parts) say(part);
      Object.assign(turn, facts);
      finish();
    }, THINKS_MS)] : [
      setTimeout(() => say({ ...line, text: 'This is sample data, so no agent reads your message. ' }), THINKS_MS),
      setTimeout(() => {
        say({ ...line, revision: 2, text: `In a real space ${summary.config.teammateLabel} would answer here.` });
        say({ kind: 'done', reason: 'success' });
        finish();
      }, THINKS_MS + WRITES_MS),
    ];
    running.set(chatId, { turn, timers, ended });
  });
  /** One after the other, as a server works them off: what is sent meanwhile is answered next. */
  const last = new Map<EntityId, Promise<void>>();
  const answer = (summary: ChatThreadSummary, begunMs?: number) => {
    const before = last.get(summary.rootId);
    last.set(summary.rootId, before ? before.then(() => write(summary, begunMs)) : write(summary, begunMs));
  };

  const stateOf = (chatId: EntityId, state: ChatThreadSummary['state']): ChatThreadSummary['state'] =>
    (running.has(chatId) ? 'streaming' : answers.has(chatId) ? 'idle' : state);

  return {
    ...port,
    async listThreads(spaceId) {
      return (await port.listThreads(spaceId)).map((chat) => ({ ...chat, state: stateOf(chat.rootId, chat.state) }));
    },
    async readThread(chatId) {
      const detail = await port.readThread(chatId);
      const own = answers.get(chatId);
      if (!own) return detail;
      return {
        ...detail,
        summary: { ...detail.summary, state: stateOf(chatId, detail.summary.state) },
        // The port under this one keeps the frames it published; the answer here is the whole of it.
        turns: [...detail.turns.filter((turn) => !own.some(({ messageId }) => messageId === turn.messageId)), ...structuredClone(own)]
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      };
    },
    startThread: {
      ...port.startThread,
      async create(input) {
        const started = await port.startThread.create(input);
        answer((await port.readThread(started.chatId)).summary);
        return started;
      },
    },
    async postTurn(input) {
      const { summary } = await port.readThread(input.chatId);
      // The chat that is answering when the page opens goes on with that answer first.
      if (summary.state === 'streaming' && !answers.has(input.chatId)) answer(summary, 5000);
      const posted = await port.postTurn(input);
      answer(summary);
      return posted;
    },
    ...(port.setModel ? {
      setModel: async (input) => {
        const stored = await port.setModel!(input);
        changed.add(input.chatId);
        return stored;
      },
    } : {}),
    ...(port.setCredentials ? {
      setCredentials: async (input) => {
        const stored = await port.setCredentials!(input);
        changed.add(input.chatId);
        return stored;
      },
    } : {}),
    async interrupt(chatId) {
      const live = running.get(chatId);
      if (!live) { await port.interrupt?.(chatId); return; }
      for (const timer of live.timers) clearTimeout(timer);
      live.turn.parts.push({ seq: live.turn.parts.length, kind: 'done', reason: 'interrupted' });
      live.turn.body = '';
      delete live.turn.turnInFlight;
      running.delete(chatId);
      live.ended();
    },
  };
}

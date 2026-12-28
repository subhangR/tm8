/**
 * WHAT A PERSON DOES ABOUT AN AGENT THAT WAITS: accept its work or send it back, tell it to go on, start it again, let it
 * go. Each is one press, over the commands every page of tm8 has. Each either lands, or throws the server's own words and
 * has changed nothing that matters: what is said to the agent goes first, and what tm8 writes down about it after that.
 */
import type { CommandResult, EntityId, MessageBatchResult } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { activeClaims, claimsFromEdges, sessionRecordOf } from '../domain/session-outcome';
import type { Agent } from './agents';

export interface ActsSeam {
  commands: Pick<Seam['commands'], 'postMessage'> & Partial<Pick<Seam['commands'], 'resume' | 'terminate' | 'complete' | 'work' | 'completeSession'>>;
  connections?: Seam['connections'];
}

/**
 * What an agent is told that was stopped in the middle of something. First what to look at, and then to go on: one that is
 * only told to continue does its half-done step a second time.
 */
export const GO_ON = {
  again: 'You were started again. Your last step may have been cut off in the middle, or may have gone through even if it says it failed. First look at what is on disk and what your last command left behind. Then go on where you stopped. Do not start over.',
  cut_off: 'tm8 restarted and cut you off in the middle of a step. You are back, with your whole conversation. First look at what is on disk and what your last command left behind: it may have gone through. Then go on where you stopped. Do not start over.',
  limit: 'The account you work on was used up, and it works again now. First look at what your last step left behind. Then go on where you stopped.',
} as const;

const messageId = (posted: CommandResult | MessageBatchResult): string | undefined => ('messages' in posted ? posted.messages[0]?.id : posted.entity?.id ?? posted.patches[0]?.id);
const reasonOf = (error: unknown): unknown => (error as { details?: { reason?: unknown } } | null)?.details?.reason;

export interface AgentActs {
  /** Says it to the agent, at its prompt. */
  tell(id: string, words: string): Promise<void>;
  /** Tells one that was stopped from outside to go on. */
  goOn(agent: Agent): Promise<void>;
  /** Starts one again that is over, and tells it to go on. */
  again(id: string): Promise<void>;
  /** Its work is not wanted any more: marks it as stopped, and nobody is asked about it again. */
  letGo(id: string): Promise<void>;
  /** The work is good: its tasks are done, and so is the agent. */
  accept(agent: Agent): Promise<void>;
  /** The work is not good yet: what is missing goes to the agent, and its tasks are at work again. */
  sendBack(agent: Agent, missing: string): Promise<void>;
}

/** Null where the shell around has no such commands, as in a test of something else. */
export function agentActs({ commands, connections }: ActsSeam, newId: () => string = () => globalThis.crypto.randomUUID()): AgentActs | null {
  const { resume, terminate, complete, work, completeSession, postMessage } = commands;
  if (!resume || !terminate || !complete || !work || !completeSession || !connections) return null;
  const over = (agent: Agent): boolean => agent.session.endedAt !== null;
  const tell = async (id: string, body: string) => postMessage({ clientMutationId: newId(), anchorIds: [id as EntityId], body });
  /** The tasks it works on that wait to be looked at, as they are now. */
  const handedIn = async (id: string) => {
    const { items } = await connections(id as EntityId, { types: ['working_on'], direction: 'outgoing' });
    const open = new Set(activeClaims(claimsFromEdges(id, items)).map((claim) => claim.taskId));
    return items.map((edge) => edge.target).filter((task) => open.has(task.id) && task.state.kind === 'task' && (task.state.status === 'in_review' || task.state.status === 'blocked'));
  };
  const again = async (id: string) => {
    await resume(id as EntityId, { clientMutationId: newId() });
    await tell(id, GO_ON.again);
  };
  return {
    tell: async (id, words) => { await tell(id, words); },
    goOn: async ({ id, word }) => { await tell(id, word.case === 'cut_off' ? GO_ON.cut_off : GO_ON.limit); },
    again,
    letGo: async (id) => { await terminate(id as EntityId, { clientMutationId: newId(), outcome: 'stop' }); },
    async accept({ id, session, record }) {
      const by = session.teammate?.id ?? record?.createdBy.id;
      for (const task of await handedIn(id)) {
        await complete(task.id, { clientMutationId: newId(), expectedVersion: task.version, completerIds: by ? [by as EntityId] : [] });
      }
      const close = (receiptMessageId?: string) => completeSession(id as EntityId, { clientMutationId: newId(), closeProcess: true, ...(receiptMessageId ? { receiptMessageId } : {}) });
      try { await close(); } catch (error) {
        // tm8 closes no agent without a last word on it. When it left none, that it was accepted is that word.
        if (reasonOf(error) !== 'receipt_required') throw error;
        await close(messageId(await tell(id, 'Accepted.')));
      }
    },
    async sendBack(agent, missing) {
      if (over(agent)) await resume(agent.id as EntityId, { clientMutationId: newId() });
      await tell(agent.id, missing);
      for (const task of await handedIn(agent.id)) await work(task.id, { clientMutationId: newId(), status: 'working' });
    },
  };
}

/** What the provider printed, or what the server wrote down of an end: for whoever wants to know exactly, one press away. */
export function recordedWords({ record }: Agent): string | null {
  const kept = sessionRecordOf(record?.state);
  return kept?.stoppedSaid ?? kept?.endedReason ?? null;
}

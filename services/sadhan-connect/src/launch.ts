import { createHash } from 'node:crypto';
import * as z from 'zod';
import { ApiError, sentence } from './api.js';
import { entity, type Entity, type Tools } from './entity-tools.js';
import { EFFORTS } from './models.js';

/** A second id for a step of the same request, so a retry repeats that step instead of doing it twice. */
export function stepId(mutationId: string, step: string): string {
  const hex = createHash('sha256').update(`${mutationId}:${step}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const group = <T extends z.ZodType>(value: T) => z.union([z.object({ status: z.literal('ok'), value }), z.object({ status: z.string() })]).optional();
const suggestion = z.object({ groups: z.object({
  model: group(z.object({ model: z.string(), effort: z.enum(EFFORTS), reasons: z.array(z.string()).default([]) })),
  teammates: group(z.object({ items: z.array(z.object({ entityId: z.string().uuid(), suggested: z.boolean() })) })),
}) });

/** Ask Jev, Sadhan's decision model, for what the person left open. No answer is never a reason not to launch. */
export async function askJev(t: Tools, taskId: string, mutationId: string, groups: ('model' | 'teammates')[]) {
  try {
    const { groups: answer } = suggestion.parse(await t.send('POST', `/v2/spaces/${t.connection.spaceId}/launch/suggest`,
      { runId: stepId(mutationId, 'jev-run'), requestId: stepId(mutationId, 'jev'), subjectId: taskId, groups }));
    return { teammateId: answer.teammates && 'value' in answer.teammates ? answer.teammates.value.items.find(item => item.suggested)?.entityId : undefined,
      model: answer.model && 'value' in answer.model ? answer.model.value : undefined };
  } catch { return {}; }
}

/** The general teammate every space starts with, else any that does ordinary work. */
export async function defaultTeammate(t: Tools): Promise<Entity> {
  const find = async (filters: object) => z.object({ page: z.object({ items: z.array(entity) }) }).parse(await t.send('POST', '/v2/collections/query',
    { spaceId: t.connection.spaceId, kinds: ['team_member'], filters, limit: 50, sort: 'activityAt_desc' })).page.items.filter(item => item.spaceId === t.connection.spaceId);
  const found = (await find({ titleContains: 'Worker' })).find(item => item.title === 'Worker')
    ?? (await find({})).find(item => !['Dispatcher', 'Dreamer'].includes(item.title));
  if (!found) throw new ApiError(400, 'This space has no AI teammate to run. Create one first.');
  return found;
}

/** What to tell the assistant when a launch was refused, or when nobody can say whether it was. */
/** `sent` is false while nothing has been asked to start yet, so a busy answer then is a plain failure. */
export function launchError(error: unknown, taskId?: string, sent = true): ApiError {
  const saved = taskId ? ` The task is saved as ${taskId}.` : '';
  if (error instanceof ApiError && error.status < 500) {
    const reason = error.reason ?? error.message;
    return new ApiError(400, `It did not start: ${reason.replace(/\.?$/, '.')}${saved}${taskId ? ' To try again, pass that taskId and a new mutationId.' : ''}`);
  }
  if (!sent) return new ApiError(400, `It did not start: Sadhan was too busy to answer.${saved}${taskId ? ' To try again, pass that taskId.' : ''}`);
  return new ApiError(400, `Sadhan was too busy to answer, so it may or may not have started. List agent sessions first.${saved} If you do try again, pass ${taskId ? 'that taskId and ' : ''}the same mutationId, so it cannot start twice.`);
}

/** Sadhan says "started" before the agent has booted, so wait until it is really running, or has failed and said why. */
export async function settled(t: Tools, sessionId: string, waitMs = 12000, everyMs = 700): Promise<{ status: string; reason?: string }> {
  for (const end = Date.now() + waitMs; Date.now() < end; await new Promise(resolve => setTimeout(resolve, everyMs))) {
    const state = await t.read(sessionId, ['work_session']).then(item => item.state, () => undefined);
    if (state?.status === 'failed' || state?.bootPhase === 'failed') return { status: 'failed', reason: sentence(state.endedReason) };
    if (state?.bootPhase === 'live' || ['running', 'idle', 'exited'].includes(String(state?.status))) return { status: String(state!.status) };
  }
  return { status: 'starting' };
}

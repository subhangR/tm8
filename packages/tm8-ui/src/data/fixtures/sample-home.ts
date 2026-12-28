/**
 * A BUSY HOME, AND A SERVER THAT DOES NOT ANSWER, in the sample space. Said in the page's address, before the `#`;
 * nothing changes without it:
 *
 *   ?home=busy            seven questions for this person, eight tasks of different ages, and more agents than Home shows
 *   ?boot=unreachable     the server is not there (the page says so after its grace of twenty seconds)
 *   ?boot=refused         the server is there and does not let this person into the space
 *   ?boot=empty           the server has no space yet
 *   ?boot=slow            no answer yet
 */
import { CollabError, type AttentionRequest, type EntityId, type EntitySummary } from '@tm8/contract';
import { ada, forge, noor, scout } from '../../fixtures/actors';
import { sessionExited, sessionFailed, sessionLive, taskQueued } from '../../fixtures/entities';
import type { Seam } from '../seam';

const MINUTE = 60_000;

const ASKED: readonly [who: typeof forge, minutes: number, about: string, words: string][] = [
  [forge, 4, 'task-guide-lines', 'Should an indent of the third level still draw its line at 360 wide?'],
  [scout, 12, 'task-queued', 'Two of the empty states have no sentence in the brief. Shall I write them, or leave them out?'],
  [forge, 41, 'pr-212', 'Merge “Guide lines at every depth”? All checks are green.'],
  [noor, 95, 'doc-layout-spec', 'Please read the part about floors before we freeze it.'],
  [scout, 180, 'task-blocked', 'The registry has two commands with one name. Which of them stays?'],
  [forge, 1_500, 'design-checkout', 'Approve the second step of the checkout?'],
  [scout, 2_900, 'task-tombstone', 'This task was closed with one criterion open. Was that meant?'],
];

const JOBS = [
  'Check the sign-in page on a narrow window', 'Write the notes for release 4', 'Find out why the nightly export is late',
  'Move the old invoices to the archive', 'Sort the questions from last week’s call', 'Update the prices on the start page',
  'Read the three offers and compare them', 'Clean up the labels in the shared folder',
];

/** Tasks as a week leaves them: one just touched, one that is stuck, some that rest. */
const TASKS: readonly [title: string, status: string, category: EntitySummary['category'], minutes: number][] = [
  ['Prices for Austria on the start page', 'working', 'in_progress', 4],
  ['Answer the three open questions about refunds', 'in_review', 'in_progress', 35],
  ['Contrast of the new buttons', 'blocked', 'in_progress', 130],
  ['Help page for invoices', 'done', 'done', 300],
  ['Move the photo archive', 'open', 'to_do', 1_600],
  ['Wishes for February', 'open', 'to_do', 4_400],
  ['Certificate of the shop', 'done', 'done', 8_700],
  ['Old product names in the search', 'cancelled', 'cancelled', 13_000],
];

export function addSampleHome(
  world: {
    summaries: Map<EntityId, EntitySummary>;
    attentionRows: AttentionRequest[];
    live(ids: string[]): void;
    seam: Pick<Seam, 'spaces' | 'spaceSettings'>;
  },
  search: string = globalThis.location?.search ?? '',
): void {
  const asked = new URLSearchParams(search);
  sampleBoot(world.seam, asked.get('boot'));
  if (asked.get('home') !== 'busy') return;
  const at = (minutes: number) => new Date(Date.now() - minutes * MINUTE).toISOString();
  ASKED.forEach(([who, minutes, about, reason], i) => {
    const entry = world.summaries.get(about as EntityId);
    if (!entry) return;
    world.attentionRows.push({
      id: `att-home-${i}`, spaceId: entry.spaceId, entityId: entry.id, reason, points: 50, status: 'open', version: 1, level: 'normal',
      assigneeId: ada.id, requestedBy: who, acknowledgedBy: null, resolvedBy: null, resolutionNote: null,
      createdAt: at(minutes), updatedAt: at(minutes), acknowledgedAt: null, resolvedAt: null,
    } as AttentionRequest);
  });
  const add = (from: EntitySummary, i: number, title: string, minutes: number, state: object) => {
    const id = `ws-home-${i}` as EntityId;
    const who = i % 2 ? scout : forge;
    world.summaries.set(id, {
      ...from, id, title, parentId: null, createdBy: who, activityAt: at(minutes), updatedAt: at(minutes),
      state: { ...from.state, teammate: who, startedAt: at(minutes + 40), ...state } as EntitySummary['state'],
    });
    return id;
  };
  world.live([
    ...JOBS.slice(0, 4).map((title, i) => add(sessionLive, i, title, i * 3 + 1, i === 2 ? { status: 'idle' } : {})),
    ...[add(sessionLive, 4, JOBS[4]!, 0, { status: 'spawning' })],
  ]);
  TASKS.forEach(([title, status, category, minutes], i) => {
    const id = `task-home-${i}` as EntityId;
    world.summaries.set(id, {
      ...taskQueued, id, title, category, parentId: null, createdBy: i % 3 ? ada : noor, activityAt: at(minutes), updatedAt: at(minutes),
      state: { ...taskQueued.state, status } as EntitySummary['state'],
    });
  });
  for (let i = 0; i < 34; i += 1) {
    const minutes = 20 + i * i * 9;
    const how = i % 7 === 3 ? { status: 'failed', endedKind: 'crashed' } : i % 5 === 4 ? { outcome: 'stopped' } : { outcome: 'completed' };
    add(i % 7 === 3 ? sessionFailed : sessionExited, 10 + i, JOBS[(i + 5) % JOBS.length]!, minutes, { exitedAt: at(minutes), ...how });
  }
}

/** The four ways a first read ends without a space on the screen, with the words the real server uses. */
function sampleBoot(seam: Pick<Seam, 'spaces' | 'spaceSettings'>, how: string | null): void {
  if (how === 'unreachable') {
    seam.spaces = async () => { throw new CollabError('upstream_unavailable', 'cannot reach the tm8 node: TypeError: Failed to fetch'); };
  } else if (how === 'refused') {
    seam.spaceSettings = async () => { throw new CollabError('forbidden', 'not a member of this space'); };
  } else if (how === 'empty') {
    seam.spaces = async () => [];
  } else if (how === 'slow') {
    seam.spaces = () => new Promise(() => {});
  }
}

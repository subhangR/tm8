/**
 * What stands on a task of a run (482): its text and its criteria, made of the approved plan when the task is made. Only a
 * person can change them later (485), so an agent cannot reword what it has to do.
 *
 * What it waits for is not in the text, because that can change while an agent is at work. Only what somebody wrote beside such
 * an arrow is. What changes from one try to the next is in the brief of that try.
 */
import { craftPageRoleName, type AcceptanceCriterion, type CraftPageRole, type RunPlanTask } from '@tm8/contract';

/** The craft a run builds, as far as a task tells of it. */
export interface RunTaskCraft {
  id: string;
  title: string;
  /** Its pages that are written. */
  pages: readonly { role: CraftPageRole; entityId: string }[];
  /** The title of each task of the plan. */
  titles: ReadonlyMap<string, string>;
  /** The owners that are people. */
  persons: ReadonlySet<string>;
}

export const quoted = (text: string): string => `“${text.replace(/\.$/, '')}”`;
export const listed = (texts: readonly string[]): string => (texts.length < 2 ? texts.join('') : `${texts.slice(0, -1).join(', ')} and ${texts.at(-1)}`);
const bullets = (lines: readonly string[]): string => lines.map((line) => `- ${line}`).join('\n');

/** The lines that a command proves. A person's line is none: the task could not be completed while it is open, and an agent cannot tick it. */
export const taskCriteria = (task: RunPlanTask): AcceptanceCriterion[] => task.done.filter((line) => line.run !== null)
  .map(({ says, run }, at) => ({ id: `c${at + 1}`, text: says === run ? `\`${run}\`` : `${says.replace(/\.$/, '')}: \`${run}\``, done: false }));

export function taskText(task: RunPlanTask, craft: RunTaskCraft): string {
  const files = task.files.length > 0 ? `It may change these files and folders, and no others:\n${bullets(task.files.map((path) => `\`${path}\``))}` : null;
  /* The run draws an edge to that task (482), so its agent finds it, also when nobody gave it a brief. */
  const judges = task.of === null ? null
    : `It judges ${quoted(craft.titles.get(task.of) ?? task.of)} (\`${task.of}\` in the build plan), a task that this one depends on, and the pull request linked there. It changes no files.`;
  const pages = craft.pages.length > 0 ? ` Its pages:\n${bullets(craft.pages.map((page) => `${craftPageRoleName(page.role)}: \`${page.entityId}\``))}` : '';
  return [
    task.hint,
    bullets(task.notes),
    judges ?? files ?? 'It changes no files.',
    `It is part of the craft ${quoted(craft.title)} (\`tm8 entity context ${craft.id}\`).${pages}`,
    ...(craft.persons.has(task.owner) ? personRules(task) : agentRules(task)),
  ].filter((part) => part).join('\n\n');
}

function personRules(task: RunPlanTask): string[] {
  const done = task.done.filter((line) => line.run === null).map((line) => quoted(line.says));
  return [
    [task.done.length > done.length ? 'Done means the criteria on this task.' : '', done.length > 0 ? `Done means: ${listed(done)}.` : ''].filter((part) => part).join(' '),
    /* The run goes by the same facts as for an agent: a merged pull request, and a judge that is done only when all is well. */
    task.of !== null ? 'Complete the task only when all of it holds. If something is wrong, move it to blocked and write on it what has to change.'
      : task.files.length > 0 ? 'When it is done, raise a pull request, link it to this task, and complete the task. What waits for it goes on when that is merged.'
        : 'When it is done, complete the task. What waits for it goes on then.',
  ];
}

function agentRules(task: RunPlanTask): string[] {
  const later = task.done.filter((line) => line.run === null).map((line) => quoted(line.says));
  const proved = task.done.length > later.length;
  const builds = task.files.length > 0;
  const steps = `${proved ? 'tick the criteria, ' : ''}complete the task, and complete your session.`;
  return [
    [
      proved ? 'Done means the criteria on this task. Each is proved by the command beside it. Do not change, skip or weaken a check.' : '',
      later.length > 0 ? `A person checks at the end: ${listed(later)}.` : '',
    ].filter((part) => part).join('\n'),
    /* A build lands on what its test and its review say, so theirs are done only when all is well. */
    task.of !== null ? `When all of it holds: ${steps} If something is wrong, do not complete the task: move it to blocked and write on it what has to change. A person sends the build back.`
      : builds ? `When it is done: raise a pull request, not a draft, and link it with \`tm8 task link-pr\`. Then ${steps} Its test and its review are tasks of others, so do not leave this one in review.`
        : `When it is done: ${steps}`,
    'If you cannot go on: move the task to blocked and say on it what you need.',
    `${builds ? 'Push after every step that works. ' : ''}You start no other agents, and you do not merge or deploy.`,
  ];
}

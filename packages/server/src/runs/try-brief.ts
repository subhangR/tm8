/**
 * WHAT CHANGES FROM ONE TRY TO THE NEXT, for the agent that begins on a task of a run: how much time it has, where its copy of
 * the code begins, and what the one before it left. What stays the same is the text of the task (`task-text.ts`).
 *
 * tm8 NEVER FETCHES. The copy begins at what this server has, so the agent is told to fetch: what its task builds on was merged
 * on GitHub just before.
 *
 * What an agent or a person wrote stands in quotation marks or behind `>`, and only a branch that needs no quoting in a shell
 * becomes part of a command.
 */
import { craftPageRoleName, plainExcerpt, type RunFacts, type RunPullFacts, type RunStart, type RunTryFacts } from '@tm8/contract';

/** Where the copy of a try begins, as the port found it. */
export interface TryBase {
  /** Null: the branch that the run builds on, as this server last fetched it. */
  readonly commit: string | null;
  /** The folder of the agent before it, while it is still there. */
  readonly folder: string | null;
}

const quote = (text: string): string => `“${plainExcerpt(text, 100).replace(/[“”„‟]/g, '"')}”`;
const short = (commit: string): string => commit.slice(0, 7);
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
/** As it is into a command, or in quotation marks beside one. */
const isPlain = (branch: string | null): branch is string => branch !== null && /^[A-Za-z0-9][\w./-]*$/.test(branch);
const isOpen = (pull: RunPullFacts): boolean => pull.state === 'open' || pull.state === 'draft';

export function tryBrief(facts: RunFacts, start: RunStart, base: TryBase): string {
  const { run } = facts;
  const task = facts.tasks.find((t) => t.id === start.runTaskId)!;
  const build = task.plan.of === null ? undefined : facts.tasks.find((t) => t.plan.key === task.plan.of && !t.dropped);
  const lastOn = (id: string): RunTryFacts | undefined => facts.tries.filter((t) => t.runTaskId === id).sort((a, b) => b.n - a.n)[0];
  const last = lastOn(task.id);
  const time = `You have ${count(run.limits.hours, 'hour', 'hours')} for it. tm8 tells you 15 minutes before they are over.`;
  const pages = new Map(facts.approvals.flatMap((a) => a.pages).map((page) => [page.role, page.version]));

  const parts = [
    `${last ? `This is try ${start.n} on this task` : 'You work on this task'} for ${run.name}. ${time}`,
    pages.size > 0 ? `The pages of the craft were approved in these versions: ${[...pages].map(([role, version]) => `${craftPageRoleName(role)} ${version}`).join(', ')}.` : null,
    ...(build ? judging(build, start, base) : working()),
  ];
  return parts.filter((part) => part).join('\n\n');

  /** What it judges, and at which commit. */
  function judging({ plan, pulls }: NonNullable<typeof build>, { commit }: RunStart, { commit: at }: TryBase): (string | null)[] {
    const name = quote(plan.title);
    if (commit === null) {
      return [`You judge ${name}. tm8 does not know the newest commit of its pull request. ${at ? `Your copy of the code is where the work on it ended, at commit ${short(at)}.` : 'Look it up there, and begin at it.'}`];
    }
    const pull = [...pulls].reverse().find((p) => p.head === commit);
    const where = pull ? `, the newest one of pull request #${pull.number}` : '';
    const fetch = `tm8 does not have that commit here. Get it before you begin: \`git fetch origin${pull && isPlain(pull.branch) ? ` ${pull.branch}` : ''}\`, then \`git checkout --detach ${commit}\`.`;
    return [
      `You judge ${name} at commit ${commit}${where}. ${at === commit ? 'Your copy of the code is at that commit.' : fetch}`,
      'When another commit follows while you work, finish what you began. tm8 has the new one judged as well.',
    ];
  }

  /** Where the work on its own task was left. */
  function working(): (string | null)[] {
    const pull = [...task.pulls].sort((a, b) => b.number - a.number).find(isOpen);
    const sentBack = task.again !== null && last?.endedAt != null && Date.parse(task.again.at) > Date.parse(last.endedAt);
    const branch = run.baseRef?.replace(/^origin\//, '');
    const newest = `tm8 does not fetch. So fetch first, and begin at the newest commit of ${branch ? `\`${branch}\`` : 'the main branch of the project'}${task.plan.needs.length > 0 ? ': what this task builds on was merged there' : ''}.`;
    return [
      last ? before(last, sentBack) : null,
      sentBack && task.again!.note ? `A person sent it back and wrote:\n${task.again!.note.split('\n').map((line) => `> ${line}`).join('\n')}` : null,
      sentBack ? judged(last!) : null,
      start.from === null ? newest : left(pull),
      pull ? pushTo(pull) : null,
    ];
  }

  /** How the try before it ended. When it was done and sent back, that says nothing new. */
  function before({ outcome, said }: RunTryFacts, sentBack: boolean): string | null {
    if (outcome === 'done') return sentBack ? 'An agent did this task before you, and it was sent back.' : null;
    return `An agent worked on it before you. ${said ?? ''}`.trimEnd();
  }

  /** What its test and its review said when they found something. */
  function judged({ endedAt }: RunTryFacts): string | null {
    const words = facts.tasks.filter((t) => t.plan.of === task.plan.key && !t.dropped).flatMap((judge) => {
      const its = lastOn(judge.id);
      const found = its?.outcome === 'blocked' && its.endedAt !== null && Date.parse(its.endedAt) >= Date.parse(endedAt!);
      return found ? [`- ${quote(judge.plan.title)}: ${its.said ?? 'nothing'}`] : [];
    });
    return words.length > 0 ? `What was found:\n${words.join('\n')}` : null;
  }

  function left(pull: RunPullFacts | undefined): string {
    const at = base.commit ? `Your copy of the code begins at the last commit of that work, ${short(base.commit)}.`
      : `tm8 does not have the last commit of that work here. Fetch it before you begin${pull && isPlain(pull.branch) ? `: \`git fetch origin ${pull.branch}\`` : ''}.`;
    return base.folder ? `${at} The folder of the agent before you is still there: \`${base.folder}\`. What it did not commit is only there, so look at it first.` : at;
  }

  function pushTo({ number, branch, state }: RunPullFacts): string {
    const how = isPlain(branch) ? `\`git push origin HEAD:${branch}\`` : `the branch ${quote(branch ?? 'of that pull request')}`;
    return `It has a pull request already, #${number}. Fetch, take over what is new on its branch, and push there: ${how}. Raise no second one: `
      + `with two open pull requests the task cannot land.${state === 'draft' ? ' It is a draft. Mark it ready when you are done.' : ''}`;
  }
}

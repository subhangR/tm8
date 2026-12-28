/** THE WORDS OF THE CHOICES of a start: in the row under the job, and what each of them means. */
import type { LaunchAccessMode, WorkdirMode } from '../domain/launch';
import { WORDS } from '../domain/words';

/** What it may do without asking. */
export const MAY_DO: Readonly<Record<LaunchAccessMode, readonly [short: string, means: string]>> = {
  auto: ['Asks when unsure', 'Does by itself what is safe, and asks before the rest.'],
  safe: ['Asks first', 'Asks before it changes a file or runs a command.'],
  acceptEdits: ['Edits by itself', 'Changes files without asking, and asks before it runs commands.'],
  plan: ['Only reads', 'Makes a plan and changes nothing.'],
  fullAccess: ['Never asks', 'Does everything by itself, also what cannot be undone.'],
};

/** Nobody chose: then the server takes what is set for everybody on it, and after that what the teammate has. */
export const AS_SET_UP = ['As set up', 'What this server has for everybody, or else the teammate. Where neither has anything, it asks when unsure.'] as const;

/** Where in the project it works. */
export const COPY: Readonly<Record<WorkdirMode, readonly [short: string, name: string, means: string]>> = {
  worktree: ['Its own copy', WORDS.ownCopy, 'Nobody else works in it. You take over from it what you want.'],
  project: ['The shared folder', 'The project’s own folder', 'As it is now, also what is not saved in git. Others may be working in it.'],
};

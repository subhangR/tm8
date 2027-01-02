/**
 * Whether an agent's terminal shows a dialog that waits for a person.
 *
 * tm8 gives an agent a message by typing it and pressing Enter. In a dialog, Enter takes the option that is marked, and
 * in a question about permission that is "Yes". Measured on 2 January 2027 with Claude Code 2.1.319 and Antigravity
 * 1.6.1: the message "Do NOT run that" approved the command it was about, was lost, and was recorded as delivered.
 *
 * Two signs, and either is enough:
 *
 * 1. CLAUDE CODE SAYS IT. It keeps `<config dir>/sessions/<pid>.json`, and while anything of its own stands open that has
 *    `status: "waiting"`, with `waitingFor: "permission prompt"`, `"input needed"` or `"dialog open"` (`/model` and the
 *    like). Written within 20 ms of the dialog being drawn, and taken back as quickly. Not documented, and not there in
 *    2.1.282.
 * 2. THE SCREEN SHOWS IT. All three tools draw a numbered list with a mark at one option, and take their input line away
 *    while it stands there. Words are not looked at: they change, and an agent can print them.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** `permission`: may it do this. `question`: the agent asks something. `dialog`: one of these, or a menu. */
export type OpenDialog = 'permission' | 'question' | 'dialog';

const WAITS_FOR: Readonly<Record<string, OpenDialog>> = { 'permission prompt': 'permission', 'input needed': 'question' };

/** What Claude Code says about the process `pid`. Null: no dialog, or it says nothing. */
export async function dialogByRecord(pid: number, configDirs: readonly string[]): Promise<OpenDialog | null> {
  for (const dir of configDirs) {
    try {
      const now = JSON.parse(await readFile(join(dir, 'sessions', `${pid}.json`), 'utf8')) as
        { pid?: unknown; status?: unknown; waitingFor?: unknown };
      if (now.pid !== pid) continue;
      return now.status === 'waiting' ? WAITS_FOR[String(now.waitingFor)] ?? 'dialog' : null;
    } catch { /* not here, or not such a file */ }
  }
  return null;
}

/** An option with the mark of Claude Code (❯), Codex (›) or Antigravity (>). */
const MARKED = /^\s*[❯›>] ?(\d{1,2})\. +\S/;
const RULE = /^\s*[─▔━]{10,}\s*$/;
/** The input line: the same mark at the very left, right under a rule. */
const INPUT = /^[❯›>](?:\s|$)/;
/** Options can have a line or two of explanation. */
const NEAR = 8;

/** Whether `screen`, the rows one sees, ends in a numbered list with one option marked, and no input line under it. */
export function dialogOnScreen(screen: string): boolean {
  const rows = screen.split('\n');
  const isInput = (at: number): boolean => INPUT.test(rows[at]!) && at > 0 && RULE.test(rows[at - 1]!);
  for (let at = rows.length - 1; at >= 0; at -= 1) {
    // Whatever stands above the input line is what was said before. A numbered list that a person types is in it.
    if (isInput(at)) return false;
    const marked = Number(MARKED.exec(rows[at]!)?.[1]);
    if (!marked) continue;
    const near = rows.slice(Math.max(0, at - NEAR), at + NEAR + 1);
    if (near.some((row) => new RegExp(`^\\s*(?:${marked - 1}|${marked + 1})\\. +\\S`).test(row))) return true;
  }
  return false;
}

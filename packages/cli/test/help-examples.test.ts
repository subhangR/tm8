/**
 * The examples in `src/discovery/examples.ts`: one worked call for each command whose catalog row
 * carries none.
 *
 * An example is the line an agent copies, so a wrong one is worse than none. These hold each one to
 * the command it documents: the path is registered, every option is one that command (or the CLI
 * globally) takes, and it reads as a template, never as real workspace data. `help.test.ts` holds
 * every example, from any source, to the placeholder and two-per-command rules.
 */
import { describe, expect, it } from 'vitest';
import { GLOBAL_OPTIONS } from '../src/args.js';
import { commandHelp } from '../src/discovery/help.js';
import { COMMAND_EXAMPLES } from '../src/discovery/examples.js';
import { commandDiscovery, commands } from '../src/discovery/operations.js';

const entries = Object.entries(COMMAND_EXAMPLES);
/** `--option` names in a line of syntax or an example. */
const optionsIn = (text: string): string[] => [...text.matchAll(/(?<![\w-])--([a-z][a-z0-9-]*)/g)].map((m) => m[1] as string);

describe('command examples: each one belongs to a real command and uses only its options', () => {
  it('there is a table, and every key is a registered command path', () => {
    expect(entries.length).toBeGreaterThan(200);
    for (const [key] of entries) {
      expect(commandDiscovery(key.split(' ')), key).toBeDefined();
    }
  });

  it('each command has one or two examples, and each starts with its own command', () => {
    for (const [key, examples] of entries) {
      expect(examples.length, key).toBeGreaterThanOrEqual(1);
      expect(examples.length, key).toBeLessThanOrEqual(2);
      for (const example of examples) {
        expect(example.startsWith(`tm8 ${key} `) || example === `tm8 ${key}`, example).toBe(true);
      }
    }
  });

  it('every option in an example is in that command\'s syntax, or is a global option', () => {
    const globals = new Set<string>(GLOBAL_OPTIONS);
    for (const [key, examples] of entries) {
      const syntax = commandDiscovery(key.split(' '))?.syntax ?? '';
      const known = new Set(optionsIn(syntax));
      for (const example of examples) {
        for (const option of optionsIn(example)) {
          expect(known.has(option) || globals.has(option), `${example}: --${option} is not in "${syntax}"`).toBe(true);
        }
      }
    }
  });

  it('examples are templates: a placeholder, no real-looking id, no secret value, one line', () => {
    for (const [, examples] of entries) {
      for (const example of examples) {
        expect(example, example).toMatch(/<[a-z-]+>/);
        expect(example, example).not.toMatch(/\b(ent|tsk|msg|ws|spc)_[a-z0-9]{3,}/i);
        expect(example, example).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
        expect(example, example).not.toMatch(/tm8[a-z]_[A-Za-z0-9]/);
        expect(example, example).not.toContain('\n');
        expect(example.length, example).toBeLessThanOrEqual(140);
      }
    }
  });

  it('a password, token or code is only ever a placeholder', () => {
    for (const [, examples] of entries) {
      for (const example of examples) {
        for (const m of example.matchAll(/--(password|space-password|current|new|token|code|pairing-code)\s+(\S+)/g)) {
          expect(m[2], example).toMatch(/^(<[a-z-]+>|@<[a-z-]+>)$/);
        }
      }
    }
  });
});

describe('command examples: they reach `tm8 help <command>`, and never replace a row\'s own', () => {
  it('a command from the table shows its examples in help', () => {
    expect(commandHelp(['session', 'transcript'])?.examples).toEqual(['tm8 session transcript <work-session-id> --last <count>']);
    expect(commandHelp(['task', 'transition'])?.examples).toEqual([
      'tm8 task transition <task-id> working --claim',
      'tm8 task transition <task-id> in_review',
    ]);
  });

  it('no key shadows a command whose row or alias already carries an example', () => {
    // If a row gains its own example, the entry here is dead: delete it.
    for (const c of commands()) {
      const fromTable = COMMAND_EXAMPLES[c.command];
      if (fromTable !== undefined) expect(c.examples, c.command).toEqual(fromTable);
    }
  });

  it('every command that takes an argument now has an example, bar the three that cannot work', () => {
    // `search query` is reserved and served by no node; `container cp` has no tar transport in this
    // CLI; `project list` refuses both of its options as unbound. A line that cannot run is not an
    // example. When one of them starts working, give it one and take it off this list.
    const without = commands()
      .filter((c) => c.examples.length === 0 && /<[^>]+>/.test(c.syntax))
      .map((c) => c.command)
      .sort();
    expect(without).toEqual(['container cp', 'project list', 'search query']);
  });
});

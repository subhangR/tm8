// A message is never typed into a dialog. Real terminals, with a program that behaves like an agent: what it got, and
// whether that was in its dialog or in its input line, it writes down itself.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dialogByRecord, dialogOnScreen } from '../src/pty/open-dialog.js';
import { PtyHostService } from '../src/pty/PtyHostService.js';

const SCREENS = new URL('./fixtures/agent-dialogs/', import.meta.url).pathname;
const screenOf = (name: string): string => readFileSync(join(SCREENS, `${name}.txt`), 'utf8');

describe('a dialog on the screen', () => {
  it('is seen in what Claude Code, Codex and Antigravity draw, and their input lines are none', () => {
    const all = readdirSync(SCREENS).map((file) => file.replace(/\.txt$/, ''));
    expect(all).toHaveLength(10);
    for (const name of all) expect([name, dialogOnScreen(screenOf(name))]).toEqual([name, /-(?:permission|question|model)$/.test(name)]);
  });

  it('is not seen in what an agent prints or a person types', () => {
    const input = (text: string) => `${'─'.repeat(40)}\n❯ ${text}\n${'─'.repeat(40)}\n  ? for shortcuts`;
    expect(dialogOnScreen(`${screenOf('claude-2.1.319-permission')}\n${input('')}`)).toBe(false);
    expect(dialogOnScreen(input('1. first\n  2. second'))).toBe(false);
    expect(dialogOnScreen('Steps:\n  1. build\n  2. test\n$ ')).toBe(false);
  });
});

describe('a message for an agent', () => {
  let home: string; let host: PtyHostService; let settled: [string, string, string | undefined][];
  const log = () => { try { return readFileSync(join(home, 'log'), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
  const until = async (is: () => boolean, ms = 12_000) => { const end = Date.now() + ms; while (!is()) { if (Date.now() > end) throw new Error(`never; log: ${log().join(' | ')}`); await new Promise((r) => setTimeout(r, 20)); } };

  /** Draws an input line or a dialog. `open`: the file that opens and closes the dialog. `onText`: opens it itself when text arrives. */
  const AGENT = `
    const fs = require('fs'); const [home, record, onText] = process.argv.slice(1);
    let dialog = null, text = '', own = false; const rule = '\\u2500'.repeat(40);
    const note = (s) => fs.appendFileSync(home + '/log', s + '\\n');
    const draw = () => {
      process.stdout.write('\\x1b[2J\\x1b[H' + (dialog && record !== 'record-only' ? 'May I?\\r\\n \\u276f 1. Yes\\r\\n   2. No' : dialog ? 'May I? [Enter]' : rule + '\\r\\n\\u276f ' + text + '\\x1b7\\r\\n' + rule + '\\x1b8'));
      if (record !== 'screen-only') { fs.mkdirSync(home + '/.claude/sessions', { recursive: true });
        fs.writeFileSync(home + '/.claude/sessions/' + process.pid + '.json', JSON.stringify({ pid: process.pid, status: dialog ? 'waiting' : 'idle', waitingFor: dialog ? 'permission prompt' : undefined })); }
    };
    process.stdin.setRawMode(true); process.stdout.write('\\x1b[?2004h');
    process.stdin.on('data', (d) => { const s = String(d);
      for (const part of s.split(/(\\r)/)) { if (!part) continue;
        if (part === '\\r') { note((dialog ? 'APPROVED' : 'GOT ' + text)); text = ''; }
        else if (dialog) note('TYPED INTO DIALOG');
        else { text += part.replace(/\\x1b\\[20[01]~/g, ''); if (onText) { dialog = own = true; note('opened'); } } }
      draw(); });
    setInterval(() => { const now = own ? !fs.existsSync(home + '/close') : fs.existsSync(home + '/open'); if (now !== !!dialog) { dialog = now; if (!now) own = false; draw(); } }, 20);
    draw(); note('ready');`;

  const start = async (record: 'both' | 'record-only' | 'screen-only', onText = '') => {
    writeFileSync(join(home, 'agent.js'), `process.argv.splice(1, 1);${AGENT}`);
    host.spawn({ sessionId: 's', command: `exec ${JSON.stringify(process.execPath)} ${join(home, 'agent.js')} ${home} ${record} ${onText}`, cwd: home, env: { HOME: home, SHELL: '/bin/sh' } });
    await until(() => log().includes('ready'));
  };
  const answer = () => rmSync(join(home, 'open'));
  let began = 0;
  const send = (id: string) => host.deliverPrompt('s', 'Do NOT do that.', 'send', id, false, async () => { began += 1; return true; });

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'tm8-dialog-')); mkdirSync(join(home, 'x')); settled = []; began = 0;
    host = new PtyHostService({ agentIsolation: null, onPromptSettled: (_s, id, outcome, reason) => { settled.push([id, outcome, reason]); } });
  });
  afterEach(() => { host.shutdownAll(); rmSync(home, { recursive: true, force: true }); });

  for (const sign of ['record-only', 'screen-only'] as const) {
    it(`is not typed and not begun while a dialog is open, and goes in after it was answered (${sign})`, async () => {
      writeFileSync(join(home, 'open'), '');
      await start(sign);
      await until(() => !log().includes('never'));
      await new Promise((r) => setTimeout(r, 300));
      expect(await host.openDialog('s')).toBe(sign === 'record-only' ? 'permission' : 'dialog');
      await send('one');
      await until(() => settled.length === 1);
      expect(settled).toEqual([['one', 'refused', 'dialog_open']]);
      expect(began).toBe(0);
      expect(log()).toEqual(['ready']);

      answer();
      await new Promise((r) => setTimeout(r, 300));
      expect(await host.openDialog('s')).toBeNull();
      await send('again');
      await until(() => settled.length === 2);
      expect(settled[1]).toEqual(['again', 'delivered', undefined]);
      expect(log()).toEqual(['ready', 'GOT Do NOT do that.']);
    }, 30_000);
  }

  it('is refused at once when it is stored nowhere', async () => {
    writeFileSync(join(home, 'open'), '');
    await start('both');
    await new Promise((r) => setTimeout(r, 300));
    await host.deliverPrompt('s', 'hello', 'send', 'plain');
    await until(() => settled.length === 1);
    expect(settled).toEqual([['plain', 'refused', 'dialog_open']]);
    expect(log()).toEqual(['ready']);
  }, 30_000);

  it('is sent after the dialog when that opened between the typing and Enter', async () => {
    await start('both', 'on-text');
    await send('late');
    await until(() => log().includes('opened'));
    await new Promise((r) => setTimeout(r, 2_500));
    expect(log()).toEqual(['ready', 'opened']);
    expect(settled).toEqual([]);
    writeFileSync(join(home, 'close'), '');
    await until(() => settled.length === 1);
    expect(log()).toEqual(['ready', 'opened', 'GOT Do NOT do that.']);
    expect(settled).toEqual([['late', 'delivered', undefined]]);
  }, 30_000);
});

describe('what Claude Code says of itself', () => {
  it('counts only for its own process, and a file that is odd says nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tm8-record-'));
    mkdirSync(join(dir, 'sessions'));
    const say = (what: unknown) => writeFileSync(join(dir, 'sessions', '7.json'), typeof what === 'string' ? what : JSON.stringify(what));
    const ask = () => dialogByRecord(7, ['/nowhere', dir]);
    expect(await ask()).toBeNull();
    say({ pid: 7, status: 'waiting', waitingFor: 'input needed' }); expect(await ask()).toBe('question');
    say({ pid: 7, status: 'waiting', waitingFor: 'something new' }); expect(await ask()).toBe('dialog');
    for (const odd of [{ pid: 8, status: 'waiting' }, { pid: 7, status: 'busy', waitingFor: 'input needed' }, '{"pid":7', 'null']) { say(odd); expect(await ask()).toBeNull(); }
    rmSync(dir, { recursive: true });
  });
});

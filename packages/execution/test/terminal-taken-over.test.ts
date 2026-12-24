// What a tm8 that was killed had typed into an agent and not sent yet. The next tm8 takes over the terminal as it is.
import { describe, expect, it, vi } from 'vitest';

import { PtyHostService } from '../src/pty/PtyHostService.js';
import type { TerminalHandle } from '../src/pty/terminal.js';

const END = '</untrusted_data>';

/** An agent with a line to write in. What is typed stands there until Enter sends it. */
function composer(line: string) {
  const sent: string[] = [], none = () => undefined;
  let text = line, print!: (chunk: Buffer) => void;
  const screen = () => `\r\x1b[2K> ${text}`;
  const terminal: TerminalHandle = {
    pid: 1, starting: false, outlives: true, isHeard: async () => true,
    onData: (listener) => { print = listener; },
    onMissing: none, onExit: none, onRefused: none, resize: none, kill: none, killGroup: none, mark: none, noted: none,
    write: (data) => {
      let moved = '';
      if (String(data) !== '\r') text += String(data);
      else {
        sent.push(text);
        text = '';
        // The agent goes to work, and what was sent moves up.
        moved = '\r\nworking\r\n\r\n\r\n\r\n';
      }
      print(Buffer.from(moved + screen()));
    },
  };
  return { terminal, sent, screen, print: (text: string) => { print(Buffer.from(text)); } };
}

describe('the first message into a terminal that was taken over', () => {
  it.each([
    ['sends what still stands there first, by itself', `the last one ${END}`, [`the last one ${END}`, `the next one ${END}`]],
    ['sends nothing else when nothing stands there', '', [`the next one ${END}`]],
  ])('%s', async (_name, line, sent) => {
    const settled = vi.fn(), service = new PtyHostService({ agentIsolation: null, onPromptSettled: settled }), agent = composer(line);
    const screen = agent.screen();
    service.adopt({
      sessionId: 'a', epoch: 'e', from: 0, picture: null, before: Buffer.byteLength(screen), sizes: [{ cols: 80, rows: 24 }], activity: 'idle', terminal: agent.terminal,
    });
    expect(await service.deliverPrompt('a', `the next one ${END}`, 'send', 'next', false, async () => true)).toBe(true);
    // Its host hands over what stands on the screen only now.
    await new Promise((resolve) => { setTimeout(resolve, 700); });
    expect(agent.sent).toEqual([]);
    agent.print(screen);
    await vi.waitFor(() => { expect(settled).toHaveBeenCalledExactlyOnceWith('a', 'next', 'delivered', undefined); }, 15_000);
    expect(agent.sent).toEqual(sent);
    // Only the first one asks.
    await service.deliverPrompt('a', `and one more ${END}`, 'send', 'more', false, async () => true);
    await vi.waitFor(() => { expect(settled).toHaveBeenLastCalledWith('a', 'more', 'delivered', undefined); }, 15_000);
    expect(agent.sent).toEqual([...sent, `and one more ${END}`]);
    service.shutdownAll();
  }, 40_000);
});

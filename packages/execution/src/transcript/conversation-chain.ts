// @tm8/execution — the conversations of one session, when it had more than one.
//
// `/clear` in Claude Code ends the conversation and begins a new one, under a
// new id and in a new file. tm8 names a session's file by the id it started the
// agent with, so it went on reading the old one, and nothing the agent said
// after that was ever shown. The same with `/resume` and `/branch`.
//
// HOW THE NEW ONE IS FOUND. A running Claude Code keeps
// `<config dir>/sessions/<pid>.json`, with the id of the conversation it is in
// (seen on 2.1.319: written before the first line of the new file). tm8 knows
// the pid, because the agent runs in a terminal of its own. The file is not
// documented, so everything in it is checked, and where it does not fit, the
// session has the one file its row names, as before.
//
// WHAT IS KEPT. The pid is gone with the agent, so each change that was seen
// is written down in tm8's own data folder, oldest first. A change that nobody
// saw, because nobody looked at the session between it and the agent's end, is
// not known.
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export interface ConversationChainOptions {
  sessionId: string;
  /** Where tm8 writes down what it saw. Without it a change lasts as long as the agent runs. */
  dataDir: string | undefined;
  /** The process of the agent, while it runs. */
  pid: number | null;
}

const idOf = (path: string): string => basename(path, '.jsonl');
const isThere = (path: string): Promise<boolean> => stat(path).then((s) => s.isFile(), () => false);

/** The conversation Claude Code is in now, or null when it does not say so. */
async function currentId(path: string, pid: number): Promise<string | null> {
  try {
    // <config dir>/projects/<folder of the work>/<id>.jsonl
    const configDir = dirname(dirname(dirname(path)));
    const now = JSON.parse(await readFile(join(configDir, 'sessions', `${pid}.json`), 'utf8')) as { pid?: unknown; sessionId?: unknown };
    return now.pid === pid && typeof now.sessionId === 'string' && ID.test(now.sessionId) ? now.sessionId : null;
  } catch {
    return null;
  }
}

/** The files of a session's conversations, oldest first. `path` is the one its row names. */
export async function conversationChain(path: string, { sessionId, dataDir, pid }: ConversationChainOptions): Promise<string[]> {
  // Only Claude Code's files are named so, and only it is known to do this.
  if (!ID.test(idOf(path)) || !path.endsWith('.jsonl') || basename(dirname(dirname(path))) !== 'projects') return [path];
  const note = dataDir === undefined ? null : join(dataDir, 'conversations', `${sessionId}.json`);
  let ids = [idOf(path)];
  try {
    const noted: unknown = note === null ? null : JSON.parse(await readFile(note, 'utf8'));
    if (Array.isArray(noted) && noted.length > 0 && noted.every((id) => typeof id === 'string' && ID.test(id))) ids = noted as string[];
  } catch { /* there was only ever one */ }

  const file = (id: string): string => join(dirname(path), `${id}.jsonl`);
  const now = pid === null ? null : await currentId(path, pid);
  if (now !== null && now !== ids[ids.length - 1] && await isThere(file(now))) {
    ids = [...ids.filter((id) => id !== now), now];
    if (note !== null) await keep(note, ids).catch(() => undefined);
  }
  return ids.map(file);
}

async function keep(note: string, ids: string[]): Promise<void> {
  await mkdir(dirname(note), { recursive: true });
  // In one step, so that nobody reads half of it.
  const next = `${note}.${process.pid}`;
  await writeFile(next, JSON.stringify(ids));
  await rename(next, note);
}

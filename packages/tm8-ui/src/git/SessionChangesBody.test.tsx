// @vitest-environment jsdom
/**
 * CHANGES, WHAT IT IS FOR: every file an agent changed, committed or not, with its lines. The three cases it has to answer are
 * an agent that changed nothing, one that committed all of its work, and one that has some of it still open. Until 28 December
 * 2026 the second one was answered with "No uncommitted changes in this worktree" and an empty page.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EntityId, SessionGitDiff, SessionGitFile, SessionGitStatus } from '@tm8/contract';
import type { GitDiffOpts, Seam } from '../data/seam';
import { retiredWordsIn } from '../domain/words';
import { MobileSurfaceProvider } from '../mobile';
import { SessionChangesBody } from './SessionChangesBody';

afterEach(() => { cleanup(); vi.useRealTimers(); });
const ID = '01900000-0000-7000-8000-0000000000c0' as EntityId;
type Row = readonly [path: string, added: number | null, removed: number | null];

/** What git answers. `changed`: since the branch began, committed or not. `open`: what of it is not committed, and what git does not know. */
function git(changed: readonly Row[], open: SessionGitFile[] = [], some: Partial<SessionGitStatus> = {}) {
  const state = { changed, asked: [] as GitDiffOpts[] };
  const lines = vi.fn(async (path: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old line of ${path}\n+new line of ${path}\n`);
  const seam = {
    gitStatus: vi.fn(async (): Promise<SessionGitStatus> => ({
      sessionId: ID, available: true, unavailableReason: null, worktreeId: ID, branch: 'agent/checkout-copy', baseRef: 'main', baseOid: 'b', headOid: 'h', ahead: 3, behind: 0, files: open, filesTruncated: false, checkedAt: '',
      dirty: { staged: 0, unstaged: open.filter((f) => f.status !== '??').length, untracked: open.filter((f) => f.status === '??').length, total: open.length }, ...some,
    })),
    gitDiff: vi.fn(async (_id: EntityId, opts?: GitDiffOpts): Promise<SessionGitDiff> => {
      state.asked.push(opts ?? {});
      const files = state.changed.filter(([path]) => !opts?.path || path === opts.path).map(([path, additions, deletions]) => ({ path, additions, deletions }));
      const sum = (of: 'additions' | 'deletions') => files.reduce((all, f) => all + (f[of] ?? 0), 0);
      return {
        sessionId: ID, available: true, unavailableReason: null, branch: null, baseRef: null, baseOid: null, mergeBaseOid: null, headOid: null, stat: { filesChanged: files.length, additions: sum('additions'), deletions: sum('deletions') },
        files, filesTruncated: false, diff: opts?.path ? await lines(opts.path) : '', diffTruncated: false, scope: opts?.scope ?? 'session', path: opts?.path ?? null, hunks: null, hunkDigest: null, untracked: false, checkedAt: '',
      };
    }),
  };
  return { seam: seam as unknown as Seam, state, lines, ...seam };
}
const COPY: readonly Row[] = [['shop/checkout/texts.en.json', 31, 31], ['shop/checkout/Step.tsx', 6, 18], ['shop/list/row.tsx', 1, 0]];
const show = (seam: Seam, { live = false, phone = false } = {}) => {
  const view = <SessionChangesBody seam={seam} sessionId={ID} live={live} />;
  return render(phone ? <MobileSurfaceProvider sheetHost={null}>{view}</MobileSurfaceProvider> : view);
};
const body = () => screen.getByTestId('session-changes-body');
const paths = () => screen.getAllByTestId('session-changes-file').map((li) => li.dataset.path);
const totals = async () => (await screen.findByTestId('session-changes-totals')).textContent;
const openWork = () => screen.queryByTestId('session-changes-open-work');
const press = (path: string) => fireEvent.click(screen.getAllByTestId('session-changes-open').find((b) => b.dataset.path === path)!);

describe('what an agent changed', () => {
  it('nothing: one line says so, and there is no list and nothing to commit', async () => {
    show(git([]).seam);
    expect(await totals()).toBe('It has not changed any file.');
    expect(screen.queryByTestId('session-changes-files')).toBeNull();
    expect(openWork()).toBeNull();
  });

  it('all of it is committed: every file stands there, and the first is open with its lines', async () => {
    show(git(COPY).seam);
    expect(await totals()).toBe('3 files, 38 lines added, 49 removed');
    expect(paths()).toEqual(['shop/checkout/Step.tsx', 'shop/checkout/texts.en.json', 'shop/list/row.tsx']);
    await waitFor(() => expect(screen.getByTestId('session-changes-diff-pane').textContent).toContain('new line of shop/checkout/Step.tsx'));
    expect(openWork()).toBeNull();
    expect(body().textContent).toContain('On the branch agent/checkout-copy, which began at main');
    expect(retiredWordsIn(body().textContent!)).toEqual([]);
  });

  it('some of it is not committed: all of it stands there the same, with how much is open under it, and the way to commit it', async () => {
    show(git(COPY, [{ status: ' M', path: 'shop/list/row.tsx' }, { status: '??', path: 'shop/list/new.tsx' }]).seam);
    expect(await totals()).toBe('3 files, 38 lines added, 49 removed, and 1 new file');
    expect(paths()).toEqual(['shop/checkout/Step.tsx', 'shop/checkout/texts.en.json', 'shop/list/new.tsx', 'shop/list/row.tsx']);
    expect(within(openWork()!).getByRole('heading').textContent).toBe('Not committed yet 2');
    fireEvent.click(within(openWork()!).getByRole('button', { name: 'Choose and commit' }));
    // Now only those, each with its tick, and a way back to all.
    await waitFor(() => expect(screen.getAllByTestId('session-changes-check')).toHaveLength(2));
    expect(paths()).toEqual(['shop/list/new.tsx', 'shop/list/row.tsx']);
    fireEvent.click(screen.getByRole('button', { name: 'All changes' }));
    expect(await totals()).toContain('3 files');
    expect(paths()).toHaveLength(4);
  });
});

describe('its lines', () => {
  it('a press opens another file, against the beginning of the branch, and a late answer about the one before does not come over it', async () => {
    const { seam, state, lines } = git(COPY);
    show(seam);
    await waitFor(() => expect(screen.getByTestId('session-changes-diff-pane').textContent).toContain('new line of shop/checkout/Step.tsx'));
    let late!: (text: string) => void;
    lines.mockImplementationOnce(() => new Promise((done) => { late = done; }));
    press('shop/checkout/texts.en.json');
    press('shop/list/row.tsx');
    await waitFor(() => expect(screen.getByTestId('session-changes-diff-pane').textContent).toContain('new line of shop/list/row.tsx'));
    late('--- a/x\n+++ b/x\n@@ -1 +1 @@\n+too late\n');
    await new Promise((done) => setTimeout(done, 0));
    expect(screen.getByTestId('session-changes-diff-pane').textContent).not.toContain('too late');
    expect(state.asked.filter(({ path }) => path).map(({ scope }) => scope)).toEqual(['session', 'session', 'session']);
  });

  it('that cannot be read are said to be, and the list stays', async () => {
    const { seam, lines } = git(COPY);
    lines.mockRejectedValue(new Error('the copy is gone'));
    show(seam);
    expect((await screen.findByTestId('session-changes-diff-error')).textContent).toBe('The lines of shop/checkout/Step.tsx could not be read. the copy is gone');
    expect(paths()).toHaveLength(3);
  });

  it('a file that is not text says so in place of numbers', async () => {
    show(git([['shop/logo.png', null, null]]).seam);
    await totals();
    expect(screen.getByTestId('session-changes-file').textContent).toBe('logo.pngnot text');
  });
});

describe('while it works', () => {
  it('git is asked every five seconds, the file that moved says so, and its lines are read again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { seam, state, gitStatus, lines } = git(COPY);
    show(seam, { live: true });
    await totals();
    expect(screen.queryByTestId('session-changes-just-changed')).toBeNull();
    await waitFor(() => expect(lines).toHaveBeenCalledTimes(1));
    state.changed = [['shop/checkout/Step.tsx', 9, 18], ...COPY.filter(([path]) => !path.endsWith('Step.tsx'))];
    await vi.advanceTimersByTimeAsync(5_000);
    await waitFor(() => expect(screen.getAllByTestId('session-changes-just-changed')).toHaveLength(1));
    expect(screen.getAllByTestId('session-changes-file').find((li) => li.dataset.justChanged)!.dataset.path).toBe('shop/checkout/Step.tsx');
    await waitFor(() => expect(lines).toHaveBeenCalledTimes(2));
    expect(gitStatus).toHaveBeenCalledTimes(2);
  });

  it('one that has ended is asked for once', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { seam, gitStatus } = git(COPY);
    show(seam);
    await totals();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(gitStatus).toHaveBeenCalledTimes(1);
  });
});

describe('when something is in the way', () => {
  it('a merge that is not finished is said before the list, with its files', async () => {
    show(git(COPY, [{ status: 'UU', path: 'shop/list/row.tsx' }]).seam);
    await totals();
    expect(screen.getByTestId('session-changes-conflict').textContent).toContain('A merge is not finished');
    expect(screen.getByTestId('session-changes-conflict').textContent).toContain('shop/list/row.tsx');
  });

  it('a read that fails says what the server said, and asks again on a press', async () => {
    const { seam, gitStatus } = git(COPY);
    gitStatus.mockRejectedValueOnce(new Error('upstream timeout'));
    show(seam);
    expect((await screen.findByRole('alert')).textContent).toContain('Its changes could not be read');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await totals()).toContain('3 files');
  });

  it('an agent without a copy of its own is answered by the folders it cloned, and else by its record, which says what it is', async () => {
    const { seam } = git([], [], { available: false, unavailableReason: 'no_worktree' });
    Object.assign(seam, {
      gitCheckouts: async () => ({ available: false, unavailableReason: 'no_workdir', checkouts: [], checkoutsTruncated: false }),
      transcript: async () => ({ available: true, fileChanges: { files: [{ path: 'shop/a.ts', edits: 1, linesAdded: 2, linesRemoved: 1, hunks: [{ tool: 'Edit', oldText: 'x', newText: 'y\nz', linesAdded: 2, linesRemoved: 1 }], hunksTruncated: false, lastTurn: true }], totalAdded: 2, totalRemoved: 1, filesTruncated: false, source: 'transcript', turns: 1 } }),
    });
    show(seam);
    expect((await screen.findByTestId('session-changes-provenance')).textContent).toBe('It works in a shared folder, so git cannot tell its changes from those of others. These are the files it wrote by its own record. What it changed with a command is not among them.');
    expect(await totals()).toBe('1 file, 2 lines added, 1 removed');
    expect(screen.getByTestId('session-changes-diff-pane').textContent).toContain('z');
  });
});

it('on a phone the list stands alone, and a press opens the lines of one file, with the way back', async () => {
  show(git(COPY).seam, { phone: true });
  await totals();
  expect(screen.queryByTestId('session-changes-diff-pane')).toBeNull();
  press('shop/list/row.tsx');
  await waitFor(() => expect(screen.getByTestId('session-changes-diff-pane').textContent).toContain('new line of shop/list/row.tsx'));
  expect(screen.queryByTestId('session-changes-files')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'All files' }));
  expect(paths()).toHaveLength(3);
});

it('in a long list a file is found by its name', async () => {
  show(git(Array.from({ length: 40 }, (_, i): Row => [`shop/part-${i % 4}/file-${i}.ts`, 1, 0])).seam);
  await totals();
  expect(paths()).toHaveLength(40);
  fireEvent.change(screen.getByPlaceholderText('Find one of 40 files'), { target: { value: 'FILE-17' } });
  expect(paths()).toEqual(['shop/part-1/file-17.ts']);
});

// @vitest-environment jsdom
/** WHAT THE PAGE OF A PULL REQUEST SHOWS FROM GITHUB: its files and their edits, each review comment at its line, the conversation, and one line where that does not come. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { PullRequestNotRead } from '@tm8/contract';
import { PullRequestPage } from './PullRequestPage';
import { FILES_AT_FIRST, LONG_FILE } from './PullRequestFiles';
import { NOW, back, check, file, filesPage, neverRead, page, row, talk, thread, workPort } from './work-board.testkit';

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); Element.prototype.scrollIntoView = vi.fn(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

type Port = Parameters<typeof workPort>[0];
const open = (answers: Port, some: Partial<Parameters<typeof PullRequestPage>[0]> = {}) => {
  const port = workPort({ pullRequest: async () => page(row(1)), conversation: async () => talk(), files: async () => filesPage([file('src/map.ts')]), ...answers });
  render(<PullRequestPage id={row(1).id} port={port} stored={<p>What is stored on it</p>} {...some} />);
  return port;
};
const region = (name: string) => screen.findByRole('region', { name });
const edits = (path: string) => screen.findByRole('article', { name: path });
const rows = (el: HTMLElement) => [...el.querySelectorAll('.kit-diff__row')].map((r) => r.textContent);

describe('the edits', () => {
  it('stand file by file under a list of them, each with its counts', async () => {
    open({ conversation: async () => talk({ files: 3 }), files: async () => filesPage([file('src/map.ts'), file('new.ts', { status: 'added', deletions: 0 }), file('art/a.png', { additions: 0, deletions: 0, patch: null, noEdits: 'binary' })]) });
    expect(rows(await edits('src/map.ts'))).toEqual(['1010 const gap = 1;', '11-  line(old);', '11+  line(first);', '12+  line(second);', '1213 end();'].map((t, i) => (i === 0 ? '1010   const gap = 1;' : i === 4 ? '1213   end();' : t)));
    const list = screen.getByRole('list', { name: 'The changed files' });
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['src/map.ts+2 −1', 'new.tsNew+2', 'art/a.png']);
    // A picture has no lines, and says so once somebody opens it.
    const picture = await edits('art/a.png');
    expect(picture.textContent).toBe('art/a.png');
    fireEvent.click(within(picture).getByRole('button'));
    expect(picture.textContent).toContain('It has no lines to show');
  });

  it('a press on a file in the list opens it and goes there', async () => {
    open({ files: async () => filesPage([file('src/long.ts', { additions: LONG_FILE + 1 })]) });
    const long = await edits('src/long.ts');
    expect(rows(long)).toEqual([]);
    fireEvent.click(within(screen.getByRole('list', { name: 'The changed files' })).getByRole('button'));
    expect(rows(long)).toHaveLength(5);
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts[0]).toBe(long);
    fireEvent.click(within(long).getByRole('button', { expanded: true }));
    expect(rows(long)).toEqual([]);
  });

  it('of many files the first come at once, all of them on a press, and one by its name', async () => {
    const many = Array.from({ length: 250 }, (_, i) => file(`src/f${i}.ts`));
    const files = vi.fn(async (_id: string, n: number) => filesPage(many.slice((n - 1) * 100, n * 100), n, n < 3));
    open({ conversation: async () => talk({ files: 250 }), files });
    await waitFor(() => expect(document.querySelectorAll('.ab-file')).toHaveLength(250));
    expect(files.mock.calls.map(([, n]) => n).sort()).toEqual([1, 2, 3]);
    const listed = () => [...screen.getByRole('list', { name: 'The changed files' }).children].map((li) => li.querySelector('.ab-path')!.textContent);
    expect(listed()).toHaveLength(FILES_AT_FIRST);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a file' }), { target: { value: 'F249' } });
    expect(listed()).toEqual(['src/f249.ts']);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a file' }), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show all 250' }));
    expect(listed()).toHaveLength(250);
    expect(screen.queryByTestId('pr-files-cut')).toBeNull();
  });

  it('says it when GitHub gives no more, and when a page of them does not come', async () => {
    open({ conversation: async () => talk({ files: 4000 }), files: async (_, n) => filesPage(Array.from({ length: 100 }, (_x, i) => file(`p${n}/${i}.md`, { additions: 999 })), n, true) });
    expect((await screen.findByTestId('pr-files-cut', undefined, { timeout: 8000 })).textContent).toBe('These are the first 3,000 of 4,000 files. GitHub gives no more than 3,000. The rest is on GitHub.');
    cleanup();
    open({ conversation: async () => talk({ files: 150 }), files: async (_, n) => (n === 1 ? filesPage(Array.from({ length: 100 }, (_x, i) => file(`${i}.ts`)), 1, true) : { read: false, why: 'silent', ownLogin: true, again: null }) });
    await waitFor(() => expect(screen.getByTestId('pr-not-read').textContent).toBe('Only 100 of 150 files came. GitHub gave no answer.Try again'));
  }, 15_000);
});

describe('review comments', () => {
  const said = (items: Parameters<typeof thread>[0][]) => async () => talk({ threads: { items: items.map((some) => thread(some)), more: false } });

  it('stand under their line with their answers, and the file in the list says how many it has', async () => {
    open({ conversation: said([{ comments: [...thread().comments, { author: 'mira', text: 'Done.', at: back(20), url: null }] }, { side: 'old', line: 11 }]) });
    const of = await edits('src/map.ts');
    const [first, second] = within(of).getAllByTestId('pr-thread');
    // The line that went away has 11 only on the old side. Line 11 on the new side is another one.
    expect(first!.parentElement!.previousElementSibling!.textContent).toBe('11-  line(old);');
    expect(second!.parentElement!.previousElementSibling!.textContent).toBe('12+  line(second);');
    expect(second!.textContent).toBe('noor50 min agoDraw a gap as a gap.mira20 min agoDone.');
    expect(within(screen.getByRole('list', { name: 'The changed files' })).getByText('2 review comments, 2 open')).toBeTruthy();
  });

  it('that are settled are one line, and one whose line is gone stands above the edits with what it was about', async () => {
    open({ conversation: said([{ resolved: true }, { line: null, firstLine: 7, outdated: true, resolved: null }]) });
    const [gone, done] = within(await edits('src/map.ts')).getAllByTestId('pr-thread');
    expect(done!.textContent).toBe('Resolvednoor: Draw a gap as a gap.');
    expect(gone!.textContent).toBe('The lines have changed sincenoor: Draw a gap as a gap.');
    fireEvent.click(within(gone!).getByRole('button'));
    expect(gone!.textContent).toContain('At line 7 when it was written+  line(second);');
    expect(screen.getByText('2 review comments, 0 open', { selector: 'li .ab-sr' })).toBeTruthy();
  });

  it('on a file that it does not change any more are not lost', async () => {
    open({ conversation: said([{ path: 'src/gone.ts' }]) });
    await waitFor(() => expect(screen.getByRole('region', { name: 'Files' }).textContent).toContain('src/gone.ts, line 12 when it was written'));
  });
});

it('the conversation has the reviews among the comments, oldest first', async () => {
  open({ conversation: async () => talk({
    comments: { items: [{ author: 'mira', text: '<!-- hidden -->Ready?', at: back(60), url: null }, { author: 'mira', text: 'Thanks', at: back(10), url: null }], more: false },
    reviews: { items: [{ author: 'noor', text: '', at: back(40), url: null, verdict: 'changes' }, { author: 'noor', text: 'Good', at: back(20), url: null, verdict: 'approved' }], more: true },
  }) });
  const comments = await region('Comments');
  expect([...comments.querySelectorAll('.ab-talk > li')].map((li) => li.textContent)).toEqual(['mira1 h agoReady?', 'noorAsked for changes40 min ago', 'noorApproved20 min agoGood', 'mira10 min agoThanks']);
  expect(comments.textContent).toContain('These are the first 300 of its reviews.');
});

it('the parts stand in the order they are read in, the checks last, and the head says how those stand', async () => {
  open({ pullRequest: async () => page(row(1), { checks: [check('lint', { result: 'failed', conclusion: 'failure' }), check('test')] }) });
  await region('Files');
  expect([...document.querySelectorAll('.ab-pr__parts > section')].map((s) => s.getAttribute('aria-label'))).toEqual(['Description', 'Files', 'Comments', 'In tm8', 'Checks']);
  const head = document.querySelector('.ab-pr__line')!;
  expect(head.textContent).toBe('#1Ready to mergechange-1 into main+2 −11 of 2 checks failedOn GitHub');
  fireEvent.click(screen.getByRole('button', { name: '1 of 2 checks failed' }));
  expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(screen.getByRole('region', { name: 'Checks' }));
});

it('one that only this person can read has its state and its checks from GitHub', async () => {
  open({ pullRequest: async () => page(row(1, { ...neverRead })), conversation: async () => talk({ checks: { items: [check('test')], more: false } }) });
  expect(await screen.findByText('Open')).toBeTruthy();
  expect(document.querySelector('.ab-pr__why')!.textContent).toContain('You can see it, and tm8 itself has not read it. GitHub does not show it to tm8');
  expect(screen.getByRole('region', { name: 'Checks' }).textContent).toBe('Checks1testPassed4 min');
});

it('a newer commit on GitHub is told apart from the one tm8 judges', async () => {
  open({ conversation: async () => talk({ headSha: 'a'.repeat(40) }) });
  expect((await screen.findByText(/GitHub has a newer commit/)).textContent).toBe('GitHub has a newer commit, aaaaaaa. What tm8 says about the merge is about 5e0b3aa, which it read last.');
});

describe('when they do not come', () => {
  const not = (why: PullRequestNotRead['why'], ownLogin: boolean, again: string | null = null) => async () => ({ read: false as const, why, ownLogin, again });

  it('an older server says so in one line, and shows what it has', async () => {
    const unknown = async () => { throw Object.assign(new Error('x'), { code: 'not_found' }); };
    open({ conversation: unknown, files: unknown, pullRequest: async () => page(row(1), { checks: [check('test')], threads: [{ path: 'src/map.ts', line: 12, author: 'noor', text: 'Draw it.', comments: 1, resolved: false, outdated: false }] }) });
    expect((await screen.findByTestId('pr-not-read')).textContent).toBe('This tm8 server is older than this page and cannot read its edits and comments. They are on GitHub, and below is what tm8 has.');
    expect(screen.getByRole('region', { name: 'Review comments' }).textContent).toContain('noor on src/map.ts:12');
    expect(screen.getByRole('region', { name: 'Checks' }).textContent).toContain('testPassed');
    expect(screen.queryByRole('region', { name: 'Files' })).toBeNull();
  });

  it.each([
    [not('hidden', false), 'GitHub does not show its edits and comments to everybody. To see those of a private repository, connect your GitHub login under Settings, Agent logins.'],
    [not('hidden', true), 'GitHub does not show its edits and comments to your login. It is gone, or you have no access to its repository.'],
    [not('refused', true), 'GitHub does not take your login any more. Connect it again under Settings, Agent logins.'],
    [not('silent', true), 'GitHub gave no answer.'],
  ])('GitHub says why: %#', async (conversation, words) => {
    open({ conversation });
    expect((await screen.findByTestId('pr-not-read')).textContent).toBe(`${words}Try again`);
  });

  it('a press asks again', async () => {
    const conversation = vi.fn<NonNullable<Port['conversation']>>().mockRejectedValueOnce(new Error('x')).mockResolvedValue(talk());
    open({ conversation });
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await edits('src/map.ts')).toBeTruthy();
    expect(screen.queryByTestId('pr-not-read')).toBeNull();
    expect(conversation).toHaveBeenCalledTimes(2);
  });
});

it('GitHub is not asked again by the minute, and is when tm8 hears of a new commit', async () => {
  let head = 'b'.repeat(40);
  const conversation = vi.fn(async () => talk({ headSha: head }));
  const port = open({ conversation, pullRequest: async () => page(row(1, { headSha: head })) }) as ReturnType<typeof workPort>;
  await edits('src/map.ts');
  vi.setSystemTime(NOW + 20_000);
  port.move();
  await new Promise((done) => setTimeout(done, 1_800));
  expect(conversation).toHaveBeenCalledTimes(1);
  head = 'c'.repeat(40);
  vi.setSystemTime(NOW + 40_000);
  port.move();
  await waitFor(() => expect(conversation).toHaveBeenCalledTimes(2), { timeout: 4_000 });
}, 10_000);

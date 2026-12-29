// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IdentityView, Seam } from '../data/seam';
import { NodeAdminPage, type NodeAdminSection } from './NodeAdminPage';
import { filesystemAccessPortFromSeam } from '../settings-credentials/filesystem-access-port';
import { spaceCredentialsPortFromSeam } from '../settings-credentials/space-port';
import type { ComeBackEntry, ComeBackView, SpaceId } from '@tm8/contract';

afterEach(cleanup);
function fixture(admin = false, owner = false) {
  const identity = {
    isNodeAdmin: admin,
    isOwner: owner,
    accountId: 'me',
    memberships: [{ spaceId: 'space', memberId: 'me', role: 'member' }],
  } as IdentityView;
  const node = {
    status: vi.fn(async () => ({
      providers: [{ provider: 'openai', allowNode: true, envKeyPresent: true }],
    })),
    setPolicy: vi.fn(async (provider, allowNode) => ({ provider, allowNode })),
  };
  const seam = {
    identity: vi.fn(async () => identity),
    onResync: vi.fn(() => () => {}),
    credentials: { node, space: { policy: vi.fn() } },
    pathGrants: {
      accounts: vi.fn(async () => ({
        accounts: [{ accountId: 'me', username: 'ada', status: 'active' }],
      })),
      list: vi.fn(async () => ({ grants: [] })),
      mine: vi.fn(),
      create: vi.fn(),
      revoke: vi.fn(),
    },
    comeBack: { read: vi.fn(async (): Promise<ComeBackView> => ({ on: true, entries: [] })), set: vi.fn(async (on: boolean) => ({ on })) },
    spaceConfigs: vi.fn(async () => ({
      node: {
        visible: true,
        knobs: [
          {
            name: 'TM8_PORT',
            summary: 'Listening port',
            value: { kind: 'value', text: '17777' },
            source: 'env',
            default: '3000',
            change: 'env',
          },
        ],
      },
      code: [],
      teammates: [],
      profiles: [],
      cli: [],
    })),
  };
  return { seam: seam as unknown as Seam, mocks: seam, identity, node };
}
describe('NodeAdminPage', () => {
  it.each([
    [true, false],
    [false, true],
  ])(
    'allows admin=%s owner=%s with only member standing',
    async (admin, owner) => {
      const { seam, mocks, node } = fixture(admin, owner);
      render(<NodeAdminPage seam={seam} spaceId="space" />);
      await screen.findByText('The server holds a key for this provider.');
      fireEvent.click(
        screen.getByRole('checkbox', {
          name: 'Allow node fallback for Codex (OpenAI)',
        }),
      );
      await waitFor(() =>
        expect(node.setPolicy).toHaveBeenCalledWith('openai', false),
      );
      expect(mocks.credentials.space.policy).not.toHaveBeenCalled();
    },
  );
  it.each([
    'credentials',
    'filesystem',
    'accounts',
    'restarts',
    'configuration',
  ] as NodeAdminSection[])(
    'denies ordinary accounts without loading %s',
    async (section) => {
      const { seam, mocks, node } = fixture();
      render(
        <NodeAdminPage seam={seam} spaceId="space" initialSection={section} />,
      );
      await screen.findByText(/Only node admins and node owners/);
      expect(node.status).not.toHaveBeenCalled();
      expect(mocks.spaceConfigs).not.toHaveBeenCalled();
      expect(mocks.pathGrants.accounts).not.toHaveBeenCalled();
      expect(mocks.pathGrants.list).not.toHaveBeenCalled();
      expect(mocks.comeBack.read).not.toHaveBeenCalled();
    },
  );
  it('After a restart: says what became of each session and why, and switches it off for those that wait too', async () => {
    const { seam, mocks } = fixture(true);
    const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
    const entry = (n: number, over: Partial<ComeBackEntry>): ComeBackEntry => ({
      sessionId: `0000000${n}-0000-4000-8000-000000000000`, title: `Session ${n}`, endedAt: minutesAgo(10), state: 'waiting', reason: null, settledAt: null, endedAgainAt: null, ...over });
    const entries = [
      entry(1, { reason: 'This server is busy: the load is 12.0 on 8 cores.' }),
      entry(2, { state: 'back', settledAt: minutesAgo(8) }),
      entry(3, { state: 'back', settledAt: minutesAgo(8), endedAgainAt: minutesAgo(7) }),
      entry(4, { state: 'not_back', settledAt: minutesAgo(8), reason: 'Its folder is gone.', title: null }),
    ];
    mocks.comeBack.read.mockResolvedValueOnce({ on: true, entries });
    render(<NodeAdminPage seam={seam} spaceId="space" initialSection="restarts" />);
    const list = await screen.findByRole('list', { name: 'Sessions the last restarts ended' });
    expect([...list.children].map((li) => [...li.querySelectorAll('span, p')].map((part) => part.textContent))).toEqual([
      ['Session 1', 'Waits', 'Ended 10 min ago', 'This server is busy: the load is 12.0 on 8 cores.'],
      ['Session 2', 'Back', 'Ended 10 min ago, back 8 min ago'],
      ['Session 3', 'Ended again', 'Ended 10 min ago, back 8 min ago, ended again 7 min ago'],
      ['A session in a Space you are not in', 'Not back', 'Ended 10 min ago', 'Its folder is gone.'],
    ]);
    const off = entry(1, { state: 'not_back', settledAt: minutesAgo(0), reason: 'Coming back by itself is switched off on this server.' });
    mocks.comeBack.read.mockResolvedValueOnce({ on: false, entries: [off] });
    const box = screen.getByRole('checkbox', { name: 'Bring sessions back after a restart' }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    await screen.findByText('Coming back by itself is switched off on this server.');
    expect(mocks.comeBack.set).toHaveBeenCalledWith(false);
    expect(box.checked).toBe(false);
  });
  it('After a restart: a change the server refuses is said, and the switch stays as it was', async () => {
    const { seam, mocks } = fixture(true);
    mocks.comeBack.set.mockRejectedValueOnce(new Error('for a server admin'));
    render(<NodeAdminPage seam={seam} spaceId="space" initialSection="restarts" />);
    expect(await screen.findByText('No restart has ended a session yet.')).toBeTruthy();
    const box = screen.getByRole('checkbox', { name: 'Bring sessions back after a restart' }) as HTMLInputElement;
    fireEvent.click(box);
    expect((await screen.findByRole('alert')).textContent).toBe('for a server admin');
    expect(box.checked).toBe(true);
  });
  it('waits for identity before any privileged read', async () => {
    const { seam, mocks, identity } = fixture(true);
    let resolve!: (identity: IdentityView) => void;
    mocks.identity.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    render(
      <NodeAdminPage seam={seam} spaceId="space" initialSection="accounts" />,
    );
    expect(screen.getByRole('status').textContent).toContain('Checking');
    expect(mocks.pathGrants.accounts).not.toHaveBeenCalled();
    await act(async () => resolve(identity));
    await screen.findByText('ada');
  });
  it('shows read-only environment values and server denial, with refresh retry', async () => {
    const { seam, mocks } = fixture(false, true);
    mocks.spaceConfigs.mockRejectedValueOnce(new Error('Server unavailable'));
    render(
      <NodeAdminPage
        seam={seam}
        spaceId="space"
        initialSection="configuration"
      />,
    );
    await screen.findByText(/Server unavailable/);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh section' }));
    await screen.findByText('17777');
    expect(
      screen.getByText('Set TM8_PORT in the server environment and restart.'),
    ).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
  it('shows account errors and retries the roster', async () => {
    const { seam, mocks } = fixture(true);
    mocks.pathGrants.accounts.mockRejectedValueOnce(new Error('forbidden'));
    render(
      <NodeAdminPage seam={seam} spaceId="space" initialSection="accounts" />,
    );
    await screen.findByText(/Accounts could not be read: forbidden/);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh section' }));
    await screen.findByText('ada');
  });
  it('retries identity errors without privileged loads', async () => {
    const { seam, mocks } = fixture(true);
    mocks.identity.mockRejectedValueOnce(new Error('offline'));
    render(
      <NodeAdminPage seam={seam} spaceId="space" initialSection="accounts" />,
    );
    await screen.findByText(/offline/);
    expect(mocks.pathGrants.accounts).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('ada');
  });
  it('removes prior data immediately when the seam changes', async () => {
    const first = fixture(true);
    const second = fixture();
    const view = render(
      <NodeAdminPage
        seam={first.seam}
        spaceId="space"
        initialSection="accounts"
      />,
    );
    await screen.findByText('ada');
    view.rerender(
      <NodeAdminPage
        seam={second.seam}
        spaceId="space"
        initialSection="accounts"
      />,
    );
    expect(screen.queryByText('ada')).toBeNull();
    await screen.findByText(/Only node admins/);
    expect(second.mocks.pathGrants.accounts).not.toHaveBeenCalled();
  });
  it('removes content on identity changes and refuses stale credential writes', async () => {
    const { seam, mocks, node, identity } = fixture(true);
    const view = render(
      <NodeAdminPage seam={seam} spaceId="space" identity={identity} />,
    );
    await screen.findByText('The server holds a key for this provider.');
    const denied = { ...identity, isNodeAdmin: false };
    mocks.identity.mockResolvedValue(denied);
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Allow node fallback for Codex (OpenAI)',
      }),
    );
    await screen.findByText(/Only node admins/);
    expect(node.setPolicy).not.toHaveBeenCalled();
    view.rerender(
      <NodeAdminPage seam={seam} spaceId="space" identity={denied} />,
    );
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
  it('invalidates mounted data immediately on host identity changes', async () => {
    const { seam, identity, mocks } = fixture(false, true);
    const view = render(
      <NodeAdminPage
        seam={seam}
        identity={identity}
        spaceId="space"
        initialSection="accounts"
      />,
    );
    await screen.findByText('ada');
    view.rerender(
      <NodeAdminPage
        seam={seam}
        identity={null}
        spaceId="space"
        initialSection="accounts"
      />,
    );
    expect(screen.queryByText('ada')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('Checking');
    const denied = { ...identity, isOwner: false };
    mocks.identity.mockResolvedValue(denied);
    view.rerender(
      <NodeAdminPage
        seam={seam}
        identity={denied}
        spaceId="space"
        initialSection="accounts"
      />,
    );
    await screen.findByText(/Only node admins/);
    expect(mocks.pathGrants.accounts).toHaveBeenCalledTimes(1);
  });

  it('loads filesystem administration for owner-only accounts', async () => {
    const { seam, mocks } = fixture(false, true);
    render(
      <NodeAdminPage seam={seam} spaceId="space" initialSection="filesystem" />,
    );
    await screen.findByTestId('fs-access-form');
    await waitFor(() => expect(mocks.pathGrants.list).toHaveBeenCalled());
    expect(mocks.pathGrants.mine).not.toHaveBeenCalled();
    expect(await filesystemAccessPortFromSeam(seam)!.viewer()).toEqual({
      isNodeAdmin: true,
    });
    expect(
      await spaceCredentialsPortFromSeam(
        seam,
        'space' as SpaceId,
        null,
      ).viewer(),
    ).toMatchObject({ isNodeAdmin: true, isSpaceAdmin: false });
  });
});

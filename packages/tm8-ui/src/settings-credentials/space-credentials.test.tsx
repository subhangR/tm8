// @vitest-environment jsdom
/**
 * SC-5 — Settings → Space credentials and Settings → Node credentials.
 *
 * Held here, each with a control that goes red without it:
 * - grouped by provider, default badge, creator, last used (t5-1)
 * - D11: manage controls only for the creator and space admins (t5-1)
 * - D5 policy toggles: live for a space admin, greyed out WITH a reason for
 *   everyone else; node-forbidden shown (t5-1)
 * - D6a: no default is said wherever it is true, and plainly after deleting
 *   the default
 * - A7: a label held by a pending login is explained, and blocks the save
 * - #681 D: a 403 reads as a refusal, with no probe spinner left behind
 * - I5 / t5-2: the key is never rendered or logged, and the field is emptied
 *   on save — and on failure
 * - login_open with a past expires_at reads "expired: close it"
 * - add by login (SC-4): a label first, the terminal, the result read from the
 *   probed row (I6); "Log in again" is the only close (N1); Delete stays
 * - Node: env-key presence and the fallback toggle for a node admin only
 * - W10d (doc 13 §7): owner, visibility, claim, my default, usage and "add to
 *   this space as private" each have a path, refusals carry the server's
 *   reason, and the §6b warning is verbatim on a shared server only
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollabError } from '@tm8/contract';
import type {
  SpaceCredentialShareView,
  CredentialPolicySource,
  CredentialsSpacePolicyView,
  CredentialsSpaceReadinessView,
  NodeCredentialsStatusView,
  SpaceCredentialView,
} from '@tm8/contract';
import { SpaceCredentialsSection } from './SpaceCredentialsSection';
import { NodeCredentialsSection, NODE_POLICY_ADMIN_ONLY } from './NodeCredentialsSection';
import type { SpaceCredentialsPort, SpaceCredentialsViewer, SpaceLoginTarget } from './space-port';
import { isSharedServer, isSpaceAdminRole, spaceCredentialsPortFromSeam } from './space-port';
import {
  SHARED_SERVER_WARNING,
  SPACE_CREDENTIAL_PROVIDERS,
  afterDeleteNotice,
  canClaim,
  canLaunchSentence,
  canPollSentence,
  seedingSentence,
  canManage,
  canMyDefault,
  canRevoke,
  canSeeUsage,
  canSetVisibility,
  failureOf,
  groupByProvider,
  labelTakenReason,
  loginOpenNoticeOf,
  noDefaultNotice,
  pasteShapeOf,
  spaceLoginOutcome,
  spaceLoginStartFailureOf,
  toggleSource,
  validateSecret,
} from './space-credentials-model';
import { launchableSpaceCredentials } from '../domain/launch-sources';

const KEY = 'sk-ant-api03-SECRETVALUE0123456789abcdWXYZ';
const ME = 'acct-me';
const OTHER = 'acct-other';
/** 992: the members the owner may share with (the viewer excluded by the port). */
const CANDIDATES = [{ memberId: 'm-rakesh', name: 'Rakesh' }, { memberId: 'm-harish', name: 'Harish' }];

function row(over: Partial<SpaceCredentialView>): SpaceCredentialView {
  return {
    id: 'c-x',
    spaceId: 'space-1',
    provider: 'anthropic',
    shape: 'api_key',
    label: 'Row',
    isDefault: false,
    status: 'active',
    createdByAccountId: ME,
    displayLogin: null,
    keyHint: 'abcd',
    createdAt: '2026-09-20T10:00:00.000Z',
    updatedAt: '2026-09-20T10:00:00.000Z',
    lastUsedAt: null,
    lastProbeAt: null,
    ...over,
  };
}

const MINE_DEFAULT = row({ id: 'c-mine', label: 'Team Claude', isDefault: true, lastUsedAt: '2026-09-22T08:30:00.000Z' });
const THEIRS = row({ id: 'c-theirs', label: 'Research budget', createdByAccountId: OTHER, status: 'stale', keyHint: 'wxyz' });
const ORPHAN_OPENAI = row({ id: 'c-openai', provider: 'openai', label: 'Codex shared', createdByAccountId: null });
const GITHUB = row({ id: 'c-gh', provider: 'github', shape: 'token', label: 'tm8-bot', isDefault: true, displayLogin: 'tm8-bot' });
const PENDING = row({ id: 'c-pending', label: 'Held label', status: 'pending', shape: 'login', keyHint: null, createdByAccountId: OTHER });

const POLICY: CredentialsSpacePolicyView = {
  spaceId: 'space-1',
  providers: [
    { provider: 'anthropic', allowedSources: null },
    { provider: 'openai', allowedSources: ['space'] },
    { provider: 'github', allowedSources: null },
  ],
  node: [{ provider: 'github', allowNode: false }],
};

const NODE_STATUS: NodeCredentialsStatusView = {
  providers: [
    { provider: 'anthropic', allowNode: null, envKeyPresent: true },
    { provider: 'openai', allowNode: null, envKeyPresent: false },
    { provider: 'github', allowNode: false, envKeyPresent: true },
  ],
};

type Provider = SpaceCredentialView['provider'];

/** A readiness answer: `launchMissing` per provider (with a reason), and whether can-poll is green. */
function readinessView(opts: {
  launchMissing?: Partial<Record<Provider, 'no_credential' | 'stale' | 'policy_excludes_space'>>;
  poll?: boolean;
  pollReason?: 'no_space_owned_credential' | 'stale';
  seeding?: CredentialsSpaceReadinessView['seeding'];
} = {}): CredentialsSpaceReadinessView {
  const missingOf = opts.launchMissing ?? {};
  const entry = (p: Provider) => {
    const reason = missingOf[p] ?? null;
    return {
      ready: reason === null, via: reason === null ? 'space_default' as const : null,
      credentialId: reason === null ? `c-${p}` : null, myDefaultId: null, spaceDefaultId: reason === null ? `c-${p}` : null,
      spaceSourceAllowed: reason !== 'policy_excludes_space', activeCredentials: reason === null ? 1 : 0, reason,
    };
  };
  const missing = (['anthropic', 'openai', 'github'] as const).filter((p) => missingOf[p]);
  const poll = opts.poll ?? true;
  return {
    spaceId: 'space-1',
    canLaunch: { ready: missing.length === 0, missing, providers: { anthropic: entry('anthropic'), openai: entry('openai'), github: entry('github') } },
    canPoll: {
      ready: poll, missing: poll ? [] : ['github'], credentialId: poll ? 'c-gh' : null,
      activeSpaceOwnedCredentials: poll ? 1 : 0, reason: poll ? null : opts.pollReason ?? 'no_space_owned_credential',
    },
    seeding: opts.seeding ?? {
      window: '30 days', agentSessions: 0, sessionsWithoutRecord: 0, githubProjects: 0,
      usedProviders: [], providers: {}, missing: [], state: 'idle', readyForCut: true,
    },
  };
}

/** S7b: a claude-with-git space (anthropic + github used, openai never), github also polled. */
const CLAUDE_SEEDING: CredentialsSpaceReadinessView['seeding'] = {
  window: '30 days', agentSessions: 7, sessionsWithoutRecord: 0, githubProjects: 1,
  usedProviders: ['anthropic', 'github'],
  providers: {
    anthropic: { ready: true, needs: ['launch'], launchReason: null, pollReason: null, reason: null },
    github: { ready: false, needs: ['launch', 'poll'], launchReason: null, pollReason: 'no_space_owned_credential', reason: 'no_space_owned_credential' },
  },
  missing: ['github'], state: 'red', readyForCut: false,
};

function fakePort(opts: {
  viewer?: SpaceCredentialsViewer;
  rows?: SpaceCredentialView[];
  policy?: CredentialsSpacePolicyView;
  readiness?: CredentialsSpaceReadinessView | Error;
  grants?: SpaceCredentialShareView[];
} = {}) {
  let rows = [...(opts.rows ?? [MINE_DEFAULT, THEIRS, ORPHAN_OPENAI, GITHUB])];
  let grants = structuredClone(opts.grants ?? []);
  let policy = structuredClone(opts.policy ?? POLICY);
  const viewer = opts.viewer ?? { accountId: ME, isSpaceAdmin: false, isNodeAdmin: false, sharedServer: false };
  const patch = (id: string, over: Partial<SpaceCredentialView>) => {
    rows = rows.map((r) => (r.id === id ? { ...r, ...over } : r));
    return rows.find((r) => r.id === id)!;
  };
  const port = {
    viewer: vi.fn(async () => viewer),
    list: vi.fn(async () => rows.map((r) => ({ ...r }))),
    create: vi.fn(async (input: { provider: SpaceCredentialView['provider']; shape: 'api_key' | 'token'; label: string; secret: string; visibility?: 'private' | 'public' }) => {
      const created = row({
        id: `c-${rows.length + 1}`, provider: input.provider, shape: input.shape, label: input.label, keyHint: input.secret.slice(-4),
        ...(input.visibility ? { ownerAccountId: ME, visibility: input.visibility } : {}),
      });
      rows = [...rows, created];
      return created;
    }),
    rekey: vi.fn(async (id: string, secret: string) => {
      rows = rows.map((r) => (r.id === id ? { ...r, keyHint: secret.slice(-4), status: 'active' as const } : r));
      return rows.find((r) => r.id === id)!;
    }),
    rename: vi.fn(async (id: string, label: string) => {
      rows = rows.map((r) => (r.id === id ? { ...r, label } : r));
      return rows.find((r) => r.id === id)!;
    }),
    setDefault: vi.fn(async (id: string) => {
      const target = rows.find((r) => r.id === id)!;
      rows = rows.map((r) => (r.provider === target.provider ? { ...r, isDefault: r.id === id } : r));
      return rows.find((r) => r.id === id)!;
    }),
    remove: vi.fn(async (id: string) => {
      rows = rows.filter((r) => r.id !== id);
      return { credentialId: id, revoked: true, terminatedLoginSessionIds: [], terminatedAgentSessionIds: ['s-1', 's-2'], failures: [] };
    }),
    policy: vi.fn(async () => structuredClone(policy)),
    readiness: vi.fn(async () => {
      if (opts.readiness instanceof Error) throw opts.readiness;
      return structuredClone(opts.readiness ?? readinessView());
    }),
    setPolicy: vi.fn(async (provider: SpaceCredentialView['provider'], allowedSources: CredentialPolicySource[] | null) => {
      policy = { ...policy, providers: policy.providers.map((p) => (p.provider === provider ? { provider, allowedSources } : p)) };
      return { spaceId: 'space-1', provider, allowedSources };
    }),
    nodeStatus: vi.fn(async () => structuredClone(NODE_STATUS)),
    setNodePolicy: vi.fn(async (provider: SpaceCredentialView['provider'], allowNode: boolean | null) => ({ provider, allowNode })),
    startLogin: vi.fn(async (provider: 'anthropic' | 'openai', target: SpaceLoginTarget) => {
      let cred: SpaceCredentialView;
      if (target.credentialId) {
        cred = rows.find((r) => r.id === target.credentialId)!;
      } else {
        cred = row({ id: `l-${rows.length + 1}`, provider, shape: 'login', label: target.label!, status: 'pending', keyHint: null });
        rows = [...rows, cred];
      }
      openLogin = cred.id;
      return { workSessionId: 'ws-1', spaceId: 'space-1', provider, expiresAt: '2026-09-24T12:15:00.000Z', command: 'claude auth login', spaceCredential: cred };
    }),
    setVisibility: vi.fn(async (id: string, visibility: 'private' | 'public') => ({
      credential: patch(id, { visibility, ...(visibility === 'private' ? { isDefault: false, mayBeSpaceDefault: false } : {}) }),
      terminatedAgentSessionIds: visibility === 'private' ? ['s-9'] : [],
      failures: [],
    })),
    spaceDefaultConsent: vi.fn(async (id: string, allowed: boolean) => patch(id, { mayBeSpaceDefault: allowed })),
    claim: vi.fn(async (id: string) => patch(id, { ownerAccountId: ME })),
    setMyDefault: vi.fn(async (id: string) => ({ spaceId: 'space-1', provider: rows.find((r) => r.id === id)!.provider, credentialId: id as string | null })),
    clearMyDefault: vi.fn(async (provider: SpaceCredentialView['provider']) => ({ spaceId: 'space-1', provider, credentialId: null as string | null })),
    usage: vi.fn(async (id: string) => ({
      credentialId: id,
      sessions: [{
        workSessionId: 'ws-u', provider: 'anthropic' as const, source: 'space_default' as const, credentialId: id, ownerAccountId: ME,
        launcherAccountId: OTHER, agentSessionId: 'ag-1', status: 'running', recordedAt: '2026-09-25T08:00:00.000Z', updatedAt: '2026-09-25T08:00:00.000Z',
      }],
    })),
    addMine: vi.fn(async (provider: 'github', label: string) => {
      const created = row({ id: `m-${rows.length + 1}`, provider, shape: 'token', label, keyHint: 'mIn3', ownerAccountId: ME, visibility: 'private' });
      rows = [...rows, created];
      return created;
    }),
    share: vi.fn(async (id: string, memberId: string) => {
      const name = CANDIDATES.find((c) => c.memberId === memberId)?.name ?? null;
      const already = grants.some((g) => g.granteeMemberId === memberId);
      if (!already) grants = [...grants, { granteeAccountId: `acct-${memberId}`, granteeMemberId: memberId, granteeDisplayName: name, grantedByAccountId: ME, createdAt: '2026-10-03T10:00:00.000Z' }];
      return { credentialId: id, spaceId: 'space-1', granteeAccountId: `acct-${memberId}`, grantedByAccountId: ME, createdAt: '2026-10-03T10:00:00.000Z', shared: !already };
    }),
    unshare: vi.fn(async (id: string, granteeAccountId: string) => {
      grants = grants.filter((g) => g.granteeAccountId !== granteeAccountId);
      return { credentialId: id, granteeAccountId, unshared: true, terminatedAgentSessionIds: ['s-grantee'], failures: [] };
    }),
    shares: vi.fn(async (id: string) => ({ credentialId: id, shares: structuredClone(grants) })),
    shareCandidates: vi.fn(async () => structuredClone(CANDIDATES)),
    finishLogin: vi.fn(async (workSessionId: string) => {
      rows = rows.map((r) => (r.id === openLogin ? { ...r, status: 'active' as const, displayLogin: 'team@example.com' } : r));
      const cred = rows.find((r) => r.id === openLogin)!;
      return { workSessionId, provider: cred.provider, connected: true, login: 'team@example.com', authMethod: 'oauth', status: 'active' as const, stored: true, terminated: true, spaceCredential: cred };
    }),
  } satisfies SpaceCredentialsPort;
  let openLogin: string | null = null;
  return port;
}

async function mount(port: SpaceCredentialsPort) {
  render(<SpaceCredentialsSection port={port} />);
  await screen.findByTestId('space-cred-group-anthropic');
  // Let the viewer read settle too.
  await act(async () => {});
}

afterEach(() => vi.restoreAllMocks());

describe('Space credentials — the list (t5-1)', () => {
  it('groups by provider with default badge, creator and last used, and hides revoked rows', async () => {
    const revoked = row({ id: 'c-revoked', label: 'Gone', status: 'revoked' });
    await mount(fakePort({ rows: [MINE_DEFAULT, THEIRS, ORPHAN_OPENAI, GITHUB, revoked] }));

    const anthropic = screen.getByTestId('space-cred-group-anthropic');
    const mine = within(anthropic).getByTestId('space-cred-row-c-mine');
    expect(within(mine).getByText('default')).toBeTruthy();
    expect(mine.textContent).toContain('added by you');
    expect(mine.textContent).toContain('last used 2026-09-22 08:30 UTC');
    expect(mine.textContent).toContain('ends …abcd');
    const theirs = within(anthropic).getByTestId('space-cred-row-c-theirs');
    expect(theirs.textContent).toContain('added by another member');
    expect(theirs.textContent).toContain('last used never');
    expect(theirs.textContent).toContain('failed its last check');

    const openai = screen.getByTestId('space-cred-group-openai');
    expect(within(openai).getByTestId('space-cred-row-c-openai').textContent)
      .toContain('added by the space (its creator has left; admins manage it)');
    expect(within(screen.getByTestId('space-cred-group-github')).getByText('as tm8-bot')).toBeTruthy();

    expect(screen.queryByText('Gone')).toBeNull();
  });

  it('each provider card says its state in one word: connected, needs attention, or not connected', async () => {
    await mount(fakePort({ rows: [MINE_DEFAULT, row({ id: 'c-stale-only', provider: 'openai', label: 'Old key', status: 'stale' })] }));
    expect(screen.getByTestId('space-cred-state-anthropic').textContent).toBe('Connected');
    expect(screen.getByTestId('space-cred-state-openai').textContent).toBe('Needs attention');
    expect(screen.getByTestId('space-cred-state-github').textContent).toBe('Not connected');
  });

  it('a row keeps its repair action beside it and its rarer actions under More, which closes on Escape', async () => {
    await mount(fakePort({ rows: [MINE_DEFAULT], viewer: { accountId: ME, isSpaceAdmin: true, isNodeAdmin: false, sharedServer: false } }));
    const mine = screen.getByTestId('space-cred-row-c-mine');
    const menu = within(mine).getByTestId('space-cred-menu-c-mine') as HTMLDetailsElement;
    expect(within(menu).getByText('More')).toBeTruthy();
    // Rare: inside the menu. Repair: outside it.
    expect(within(menu).getByRole('button', { name: 'Rename Team Claude' })).toBeTruthy();
    expect(within(menu).getByRole('button', { name: 'Delete Team Claude' })).toBeTruthy();
    expect(within(menu).queryByRole('button', { name: 'Replace API key Team Claude' })).toBeNull();
    expect(within(mine).getByRole('button', { name: 'Replace API key Team Claude' })).toBeTruthy();
    menu.open = true;
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(menu.open).toBe(false);
    // Choosing an action closes the menu and asks before deleting.
    menu.open = true;
    fireEvent.click(within(menu).getByRole('button', { name: 'Delete Team Claude' }));
    expect(menu.open).toBe(false);
    expect(within(mine).getByTestId('space-cred-delete-confirm-c-mine').textContent).toMatch(/ends every live session/);
  });

  it('a member who may change nothing on a row gets no More menu for it', async () => {
    await mount(fakePort({ rows: [THEIRS] }));
    expect(screen.queryByTestId('space-cred-menu-c-theirs')).toBeNull();
  });
});

describe('D11 — who sees edit and delete (t5-1)', () => {
  it('a plain member manages their own credential and only reads someone else’s', async () => {
    await mount(fakePort({ viewer: { accountId: ME, isSpaceAdmin: false, isNodeAdmin: false } }));
    expect(screen.getByRole('button', { name: 'Delete Team Claude' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rename Team Claude' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete Research budget' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Rename Research budget' })).toBeNull();
    expect(screen.getByTestId('space-cred-readonly-c-theirs').textContent)
      .toMatch(/Only its creator or a space admin can change it/);
    // Creator gone (D12): only admins manage it.
    expect(screen.queryByRole('button', { name: 'Delete Codex shared' })).toBeNull();
  });

  it('a space admin manages every credential, including one whose creator has left', async () => {
    await mount(fakePort({ viewer: { accountId: 'acct-admin', isSpaceAdmin: true, isNodeAdmin: false } }));
    for (const label of ['Team Claude', 'Research budget', 'Codex shared', 'tm8-bot']) {
      expect(screen.getByRole('button', { name: `Delete ${label}` })).toBeTruthy();
    }
  });

  it('an unknown viewer (identity read failed) manages nothing', () => {
    expect(canManage(MINE_DEFAULT, null)).toBe(false);
    expect(canManage(ORPHAN_OPENAI, { accountId: ME, isSpaceAdmin: false, isNodeAdmin: false })).toBe(false);
  });

  it('the space-admin word mirrors the server: owner and admin, nobody else', () => {
    expect(isSpaceAdminRole('owner', 'owner')).toBe(true);
    expect(isSpaceAdminRole('admin', 'owner')).toBe(true);
    expect(isSpaceAdminRole('member', 'owner')).toBe(false);
    expect(isSpaceAdminRole(null, 'owner')).toBe(false);
  });
});

describe('D5 policy toggles — greyed out with a reason (t5-1)', () => {
  it('for a plain member every toggle is aria-disabled with the reason, and a click writes nothing', async () => {
    const port = fakePort();
    await mount(port);
    const toggle = screen.getByRole('checkbox', { name: 'Claude (Anthropic) allows Node' });
    expect(toggle.getAttribute('aria-disabled')).toBe('true');
    expect(toggle.getAttribute('title')).toBe('Only a space admin changes this policy.');
    fireEvent.click(toggle);
    expect(port.setPolicy).not.toHaveBeenCalled();
    expect(within(screen.getByTestId('space-cred-policy-anthropic')).getByText('Only a space admin changes this policy.')).toBeTruthy();
  });

  it('shows the current policy: openai requires the space source', async () => {
    await mount(fakePort());
    expect((screen.getByRole('checkbox', { name: 'Codex (OpenAI) allows Space' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: 'Codex (OpenAI) allows Yours' }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('checkbox', { name: 'Codex (OpenAI) allows Node' }) as HTMLInputElement).checked).toBe(false);
  });

  it('a space admin switches a source off, and the last allowed source is greyed with its reason', async () => {
    const port = fakePort({ viewer: { accountId: ME, isSpaceAdmin: true, isNodeAdmin: false } });
    await mount(port);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Claude (Anthropic) allows Node' }));
    await waitFor(() => expect(port.setPolicy).toHaveBeenCalledWith('anthropic', ['member', 'space']));
    const last = screen.getByRole('checkbox', { name: 'Codex (OpenAI) allows Space' });
    expect(last.getAttribute('aria-disabled')).toBe('true');
    expect(last.getAttribute('title')).toBe('At least one source must stay allowed.');
  });

  it('says when the node admin has forbidden node fallback', async () => {
    await mount(fakePort());
    expect(screen.getByTestId('space-cred-node-forbidden-github').textContent).toMatch(/node admin has turned node fallback off/);
    expect(screen.queryByTestId('space-cred-node-forbidden-anthropic')).toBeNull();
  });

  it('all three on is stored as no policy', () => {
    expect(toggleSource(['member', 'space'], 'node')).toBeNull();
    expect(toggleSource(['member', 'space', 'node'], 'member')).toEqual(['space', 'node']);
  });
});

describe('D6a — no default', () => {
  it('says so wherever a provider has credentials and no default', async () => {
    await mount(fakePort());
    expect(screen.getByTestId('space-cred-no-default-openai').textContent).toMatch(/Codex \(OpenAI\) has no space default/);
    expect(screen.queryByTestId('space-cred-no-default-anthropic')).toBeNull();
    // No credentials at all is "none yet", not "no default".
    expect(noDefaultNotice('openai', [])).toBeNull();
  });

  it('after deleting the default, says plainly that nothing was promoted, and keeps saying it', async () => {
    const port = fakePort();
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Delete Team Claude' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete Team Claude' }));
    const notice = await screen.findByTestId('space-cred-notice');
    expect(notice.textContent).toMatch(/It was the default, so Claude \(Anthropic\) now has NO default: nothing was promoted/);
    expect(notice.textContent).toMatch(/2 live sessions using it were ended/);
    expect(port.remove).toHaveBeenCalledWith('c-mine');
    // The stale row that remains is NOT made the default by the screen either.
    expect(await screen.findByTestId('space-cred-no-default-anthropic')).toBeTruthy();
    expect(port.setDefault).not.toHaveBeenCalled();
  });

  it('deleting a non-default says nothing about defaults', () => {
    expect(afterDeleteNotice(THEIRS, 0)).toBe('Deleted “Research budget”.');
  });
});

describe('A7 — why a label is taken', () => {
  it('a pending login holds its label until it finishes or expires, and the save is blocked', async () => {
    const port = fakePort({ rows: [MINE_DEFAULT, PENDING] });
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) API key' }));
    fireEvent.change(screen.getByLabelText('Label for the new Claude (Anthropic) API key'), { target: { value: 'Held label' } });
    fireEvent.change(screen.getByLabelText('Claude (Anthropic) API key'), { target: { value: KEY } });
    expect(screen.getByTestId('space-cred-label-taken').textContent)
      .toMatch(/a login that has not finished is holding it\. A pending login keeps its label until it completes or expires/);
    expect((screen.getByRole('button', { name: 'Save new Claude (Anthropic) API key' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a pending login row offers no key replacement: a login is renewed by logging in', async () => {
    // 206 forbids a pending row that is not a login, and the server refuses a
    // rekey on a login; the screen must not offer the paste either.
    await mount(fakePort({ viewer: { accountId: 'acct-admin', isSpaceAdmin: true, isNodeAdmin: false }, rows: [MINE_DEFAULT, PENDING] }));
    expect(screen.getByRole('button', { name: 'Delete Held label' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Replace API key Held label' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Set default Held label' })).toBeNull();
    expect(screen.getByTestId('space-cred-row-c-pending').textContent).toContain('login not finished');
  });

  it('an active clash names the other credential; another provider’s label is free', () => {
    expect(labelTakenReason('anthropic', 'Team Claude', [MINE_DEFAULT])).toMatch(/another Claude \(Anthropic\) credential/);
    expect(labelTakenReason('openai', 'Team Claude', [MINE_DEFAULT])).toBeNull();
    expect(labelTakenReason('anthropic', 'Team Claude', [MINE_DEFAULT], 'c-mine')).toBeNull();
  });
});

describe('I5 / t5-2 — the key is never rendered and the field is cleared', () => {
  it('adds by key: the field is a password field, emptied on save, and the key appears nowhere', async () => {
    const logs: unknown[][] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logs.push(args); });
    }
    const port = fakePort();
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) API key' }));
    fireEvent.change(screen.getByLabelText('Label for the new Claude (Anthropic) API key'), { target: { value: 'Night shift' } });
    const field = screen.getByLabelText('Claude (Anthropic) API key') as HTMLInputElement;
    expect(field.type).toBe('password');
    fireEvent.change(field, { target: { value: KEY } });
    fireEvent.click(screen.getByRole('button', { name: 'Save new Claude (Anthropic) API key' }));
    await screen.findByText('Added “Night shift”.');
    expect(port.create).toHaveBeenCalledWith({ provider: 'anthropic', shape: 'api_key', label: 'Night shift', secret: KEY });
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(document.body.innerHTML).not.toContain('SECRETVALUE');
    expect(JSON.stringify(logs)).not.toContain('SECRETVALUE');
    // Re-opened, the field starts empty.
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) API key' }));
    expect((screen.getByLabelText('Claude (Anthropic) API key') as HTMLInputElement).value).toBe('');
  });

  it('a vendor rejection empties the field too, and says nothing was stored', async () => {
    const port = fakePort();
    port.create.mockRejectedValueOnce(new CollabError('invalid_input', 'the vendor rejected the key', { details: { reason: 'credential_rejected' } }));
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) API key' }));
    fireEvent.change(screen.getByLabelText('Label for the new Claude (Anthropic) API key'), { target: { value: 'Bad' } });
    fireEvent.change(screen.getByLabelText('Claude (Anthropic) API key'), { target: { value: KEY } });
    fireEvent.click(screen.getByRole('button', { name: 'Save new Claude (Anthropic) API key' }));
    expect((await screen.findByTestId('space-cred-failure-rejected')).textContent).toMatch(/rejected this key, so nothing was stored/);
    expect((screen.getByLabelText('Claude (Anthropic) API key') as HTMLInputElement).value).toBe('');
    expect(document.body.innerHTML).not.toContain('SECRETVALUE');
  });

  it('replacing a key is write-only and cleared on save', async () => {
    const port = fakePort();
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Replace API key Team Claude' }));
    const field = screen.getByLabelText('New API key for Team Claude') as HTMLInputElement;
    expect(field.type).toBe('password');
    expect(field.value).toBe('');
    fireEvent.change(field, { target: { value: KEY } });
    fireEvent.click(screen.getByRole('button', { name: 'Save API key Team Claude' }));
    await screen.findByText(/Replaced the API key on “Team Claude”/);
    expect(port.rekey).toHaveBeenCalledWith('c-mine', KEY);
    expect(screen.queryByLabelText('New API key for Team Claude')).toBeNull();
    expect(document.body.innerHTML).not.toContain('SECRETVALUE');
  });

  it('a key replacement the vendor rejects empties the still-open field, and the key appears nowhere', async () => {
    const port = fakePort();
    port.rekey.mockRejectedValueOnce(new CollabError('invalid_input', 'the anthropic key was refused by the vendor; nothing was stored', { details: { reason: 'credential_rejected' } }));
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Replace API key Team Claude' }));
    fireEvent.change(screen.getByLabelText('New API key for Team Claude'), { target: { value: KEY } });
    fireEvent.click(screen.getByRole('button', { name: 'Save API key Team Claude' }));
    expect((await screen.findByTestId('space-cred-failure-rejected')).textContent).toMatch(/rejected this key, so nothing was stored/);
    expect((screen.getByLabelText('New API key for Team Claude') as HTMLInputElement).value).toBe('');
    expect(document.body.innerHTML).not.toContain('SECRETVALUE');
  });

  it('secret validation never quotes the draft', () => {
    for (const bad of ['Qz9k', 'Qz9kPw has space', 'Qz9k'.repeat(1300)]) {
      const reason = validateSecret(bad);
      expect(reason).not.toBeNull();
      expect(reason).not.toContain(bad);
    }
    expect(validateSecret(KEY)).toBeNull();
  });
});

describe('#681 D — a 403 is a refusal, not a probe', () => {
  it('shows the refusal reason and leaves no probe spinner', async () => {
    const port = fakePort();
    let reject: (err: unknown) => void = () => {};
    port.rekey.mockImplementationOnce(() => new Promise((_, r) => { reject = r; }));
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Replace API key Team Claude' }));
    fireEvent.change(screen.getByLabelText('New API key for Team Claude'), { target: { value: KEY } });
    fireEvent.click(screen.getByRole('button', { name: 'Save API key Team Claude' }));
    await act(async () => { reject(new CollabError('forbidden', 'only the creator or a space admin can rekey this credential')); });
    const refusal = await screen.findByTestId('space-cred-failure-refused');
    expect(refusal.textContent).toBe('Refused: only the creator or a space admin can rekey this credential');
    expect(screen.queryByTestId('space-cred-probe')).toBeNull();
    expect(screen.queryByTestId('space-cred-failure-rejected')).toBeNull();
    // I5: a refused key does not sit in the still-open field waiting to be re-sent.
    expect((screen.getByLabelText('New API key for Team Claude') as HTMLInputElement).value).toBe('');
    expect(document.body.innerHTML).not.toContain('SECRETVALUE');
  });

  it('a policy write refused for a non-manager surfaces its reason', async () => {
    const port = fakePort({ viewer: { accountId: ME, isSpaceAdmin: true, isNodeAdmin: false } });
    port.setPolicy.mockRejectedValueOnce(new CollabError('forbidden', 'space admin required'));
    await mount(port);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Claude (Anthropic) allows Node' }));
    expect((await screen.findByTestId('space-cred-failure-refused')).textContent).toBe('Refused: space admin required');
  });

  it('classifies probe answers apart from refusals', () => {
    expect(failureOf(new CollabError('forbidden', 'no')).kind).toBe('refused');
    expect(failureOf(new CollabError('upstream_unavailable', 'x', { details: { reason: 'credential_probe_unreachable' } })).kind).toBe('unreachable');
  });
});

describe('login_open — an expired terminal reads "expired: close it"', () => {
  const now = new Date('2026-09-23T12:00:00.000Z');
  it('a past expires_at is expired, not "wait until"', () => {
    const err = new CollabError('conflict', 'a login onto this credential is open until 2026-09-23 11:00:00+00', {
      details: { reason: 'login_open', expiresAt: '2026-09-23T11:00:00.000Z' },
    });
    const notice = loginOpenNoticeOf(err, now)!;
    expect(notice.expired).toBe(true);
    expect(notice.text).toMatch(/expired at 2026-09-23 11:00 UTC but was never closed: close it/);
  });

  it('a future expires_at is still open', () => {
    const notice = loginOpenNoticeOf({ details: { reason: 'login_open', expiresAt: '2026-09-23T12:10:00.000Z' } }, now)!;
    expect(notice.expired).toBe(false);
    expect(notice.text).toMatch(/already open until 2026-09-23 12:10 UTC/);
  });

  it('anything else is not a login_open', () => {
    expect(loginOpenNoticeOf(new CollabError('forbidden', 'no'), now)).toBeNull();
  });
});

describe('Add by login (SC-4) — label first, terminal, result from the probed row', () => {
  const ADMIN: SpaceCredentialsViewer = { accountId: ME, isSpaceAdmin: true, isNodeAdmin: false };
  const loginOpen = (expiresAt: string, credentialId = 'c-pending') =>
    new CollabError('conflict', 'a login onto this credential is already open', { details: { reason: 'login_open', expiresAt, credentialId } });

  it('needs a label, starts a SPACE login with only that label, opens the terminal and shows the held row (A7)', async () => {
    const port = fakePort();
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) by login' }));
    const open = screen.getByRole('button', { name: 'Open Claude (Anthropic) login terminal' }) as HTMLButtonElement;
    expect(open.disabled).toBe(true);
    expect(screen.getByTestId('space-cred-login-form-anthropic').textContent).toMatch(/needs its label first/);
    fireEvent.change(screen.getByLabelText('Label for the new Claude (Anthropic) login'), { target: { value: 'Max plan' } });
    fireEvent.click(open);
    await screen.findByTestId('credential-login-terminal');
    // I1: the target is the label alone — no account id rides along.
    expect(port.startLogin).toHaveBeenCalledWith('anthropic', { label: 'Max plan' });
    expect(screen.getByTestId('credential-login-terminal').textContent).toMatch(/new space credential “Max plan”\. It belongs to the space, not your account/);
    expect((await screen.findByTestId('space-cred-row-l-5')).textContent).toContain('login not finished');
  });

  it('finishing reads the outcome from the returned credential row', async () => {
    const port = fakePort();
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) by login' }));
    fireEvent.change(screen.getByLabelText('Label for the new Claude (Anthropic) login'), { target: { value: 'Max plan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open Claude (Anthropic) login terminal' }));
    fireEvent.click(await screen.findByTestId('credential-finish-login'));
    expect((await screen.findByTestId('space-cred-notice')).textContent).toBe('Logged in as team@example.com: “Max plan” is ready to launch with.');
    expect(port.finishLogin).toHaveBeenCalledWith('ws-1');
    expect(screen.queryByTestId('credential-login-terminal')).toBeNull();
    expect(screen.getByTestId('space-cred-row-l-5').textContent).toContain('active');
  });

  it('a label a pending login holds is refused before the call, with the A7 reason', async () => {
    const port = fakePort({ rows: [MINE_DEFAULT, PENDING] });
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) by login' }));
    fireEvent.change(screen.getByLabelText('Label for the new Claude (Anthropic) login'), { target: { value: 'Held label' } });
    expect((screen.getByRole('button', { name: 'Open Claude (Anthropic) login terminal' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('space-cred-login-form-anthropic').textContent).toMatch(/a login that has not finished is holding it/);
    expect(port.startLogin).not.toHaveBeenCalled();
  });

  it('conflict is split by details.reason: label_taken gets the A7 copy, never the login_open copy', async () => {
    const port = fakePort();
    port.startLogin.mockRejectedValueOnce(new CollabError('conflict', 'that label is taken', { details: { reason: 'label_taken', label: 'Raced' } }));
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) by login' }));
    fireEvent.change(screen.getByLabelText('Label for the new Claude (Anthropic) login'), { target: { value: 'Raced' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open Claude (Anthropic) login terminal' }));
    const taken = await screen.findByTestId('space-login-label-taken');
    expect(taken.textContent).toMatch(/“Raced” is taken/);
    expect(screen.queryByTestId('space-login-open-anthropic')).toBeNull();
    expect(screen.queryByTestId('credential-login-terminal')).toBeNull();
    // F2: a field error — the form stays open, the typed label kept, the reason beside it.
    const form = screen.getByTestId('space-cred-login-form-anthropic');
    expect(within(form).getByTestId('space-login-label-taken')).toBe(taken);
    expect((screen.getByLabelText('Label for the new Claude (Anthropic) login') as HTMLInputElement).value).toBe('Raced');
    expect((screen.getByRole('button', { name: 'Open Claude (Anthropic) login terminal' }) as HTMLButtonElement).disabled).toBe(true);
    // Editing the label lifts the server's refusal.
    fireEvent.change(screen.getByLabelText('Label for the new Claude (Anthropic) login'), { target: { value: 'Raced 2' } });
    expect(screen.queryByTestId('space-login-label-taken')).toBeNull();
    expect((screen.getByRole('button', { name: 'Open Claude (Anthropic) login terminal' }) as HTMLButtonElement).disabled).toBe(false);
  });

  async function openNewLogin(port: ReturnType<typeof fakePort>, label = 'Max plan') {
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) by login' }));
    fireEvent.change(screen.getByLabelText('Label for the new Claude (Anthropic) login'), { target: { value: label } });
    fireEvent.click(screen.getByRole('button', { name: 'Open Claude (Anthropic) login terminal' }));
    await screen.findByTestId('credential-login-terminal');
    expect(port.startLogin).toHaveBeenCalled();
  }
  function openTerminalEnabled(): boolean {
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) by login' }));
    fireEvent.change(screen.getByLabelText('Label for the new Claude (Anthropic) login'), { target: { value: 'Second' } });
    return !(screen.getByRole('button', { name: 'Open Claude (Anthropic) login terminal' }) as HTMLButtonElement).disabled;
  }

  it('P1a: deleting the pending row of an open login closes its terminal at once and frees the controls — no finish needed', async () => {
    const port = fakePort({ rows: [MINE_DEFAULT] });
    await mount(port);
    await openNewLogin(port);
    await screen.findByTestId('space-cred-row-l-2');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Max plan' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete Max plan' }));
    await waitFor(() => expect(screen.queryByTestId('space-cred-row-l-2')).toBeNull());
    await waitFor(() => expect(screen.queryByTestId('credential-login-terminal')).toBeNull());
    expect(port.finishLogin).not.toHaveBeenCalled();
    expect(openTerminalEnabled()).toBe(true);
  });

  it('a NEW login whose pending row has not been listed yet keeps its terminal: not yet listed is not deleted', async () => {
    const port = fakePort({ rows: [MINE_DEFAULT] });
    await mount(port);
    // The re-read after start lands a real network turn later, so a render
    // with the login open and the row still absent comes first.
    const list = port.list.getMockImplementation()!;
    port.list.mockImplementationOnce(async () => {
      await new Promise((r) => setTimeout(r, 30));
      return list();
    });
    await openNewLogin(port);
    await screen.findByTestId('space-cred-row-l-2');
    expect(screen.getByTestId('credential-login-terminal')).toBeTruthy();
  });

  it('P1b: the owner probe — delete, then a finish refused not_found still leaves the group usable', async () => {
    const port = fakePort({ rows: [MINE_DEFAULT] });
    await mount(port);
    await openNewLogin(port);
    await screen.findByTestId('space-cred-row-l-2');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Max plan' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete Max plan' }));
    await waitFor(() => expect(screen.queryByTestId('space-cred-row-l-2')).toBeNull());
    port.finishLogin.mockRejectedValueOnce(new CollabError('not_found', 'no live credential session on this node for that work session'));
    if (screen.queryByTestId('credential-login-terminal')) {
      fireEvent.click(screen.getByTestId('credential-finish-login'));
      await act(async () => {});
    }
    expect(openTerminalEnabled()).toBe(true);
  });

  it('P1b (c): a finish refused not_found — no session left on the server (restart, another node) — closes the panel', async () => {
    const port = fakePort({ rows: [MINE_DEFAULT] });
    await mount(port);
    await openNewLogin(port);
    port.finishLogin.mockRejectedValueOnce(new CollabError('not_found', 'no live credential session on this node for that work session'));
    fireEvent.click(screen.getByTestId('credential-finish-login'));
    await waitFor(() => expect(screen.queryByTestId('credential-login-terminal')).toBeNull());
    expect(screen.getByTestId('space-cred-failure-failed').textContent).toMatch(/no longer open on the server, so there is nothing to finish/);
    expect(openTerminalEnabled()).toBe(true);
  });

  it('P1c: the server\'s real answer after a delete elsewhere — finish RESOLVES revoked, not connected — clears the panel', async () => {
    const port = fakePort({ rows: [MINE_DEFAULT] });
    await mount(port);
    await openNewLogin(port);
    const held = (await port.list()).find((r) => r.label === 'Max plan')!;
    // Deleted from another tab: this list has not reloaded, so the row is still drawn.
    port.finishLogin.mockResolvedValueOnce({
      workSessionId: 'ws-1', provider: 'anthropic', connected: false, login: null, authMethod: null, status: 'revoked', stored: false, terminated: true,
      spaceCredential: { ...held, status: 'revoked' },
    } as never);
    fireEvent.click(screen.getByTestId('credential-finish-login'));
    expect((await screen.findByTestId('space-cred-notice')).textContent).toMatch(/no longer usable/);
    expect(screen.queryByTestId('credential-login-terminal')).toBeNull();
    expect(openTerminalEnabled()).toBe(true);
  });

  it('P1c: … and when RLS hides the revoked row, the finish names that it cannot say which credential', async () => {
    const port = fakePort({ rows: [MINE_DEFAULT] });
    await mount(port);
    await openNewLogin(port);
    port.finishLogin.mockResolvedValueOnce({
      workSessionId: 'ws-1', provider: 'anthropic', connected: false, login: null, authMethod: null, status: 'revoked', stored: false, terminated: true,
    } as never);
    fireEvent.click(screen.getByTestId('credential-finish-login'));
    expect((await screen.findByTestId('space-cred-notice')).textContent).toMatch(/did not say which space credential/);
    expect(screen.queryByTestId('credential-login-terminal')).toBeNull();
  });

  it('I6-b: a finish that says connected but returns a still-PENDING row shows the pending copy, not success', async () => {
    const port = fakePort({ rows: [MINE_DEFAULT] });
    await mount(port);
    await openNewLogin(port);
    const held = (await port.list()).find((r) => r.label === 'Max plan')!;
    port.finishLogin.mockResolvedValueOnce({
      workSessionId: 'ws-1', provider: 'anthropic', connected: true, login: 'team@example.com', authMethod: 'oauth', status: 'active', stored: true, terminated: true,
      spaceCredential: held,
    } as never);
    fireEvent.click(screen.getByTestId('credential-finish-login'));
    const notice = await screen.findByTestId('space-cred-notice');
    expect(notice.textContent).toMatch(/“Max plan” is still pending and launches cannot use it/);
    expect(notice.textContent).not.toMatch(/Logged in/);
  });

  it('N1: an EXPIRED login_open is closed only by starting again onto that credential — never finish, never delete', async () => {
    const port = fakePort({ viewer: ADMIN, rows: [MINE_DEFAULT, PENDING] });
    port.startLogin.mockRejectedValueOnce(loginOpen('2026-01-01T00:00:00.000Z'));
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Log in again Held label' }));
    const refusal = await screen.findByTestId('space-login-open-anthropic');
    expect(refusal.textContent).toMatch(/expired at 2026-01-01 00:00 UTC but was never closed: close it/);
    // Abandoning stays possible: Delete is still on the pending row.
    expect(screen.getByRole('button', { name: 'Delete Held label' })).toBeTruthy();
    fireEvent.click(within(refusal).getByTestId('space-login-reclaim'));
    await screen.findByTestId('credential-login-terminal');
    expect(port.startLogin.mock.calls).toEqual([
      ['anthropic', { credentialId: 'c-pending' }],
      ['anthropic', { credentialId: 'c-pending' }],
    ]);
    expect(port.finishLogin).not.toHaveBeenCalled();
    expect(port.remove).not.toHaveBeenCalled();
    expect(screen.getByTestId('credential-login-terminal').textContent).toMatch(/Logging in again onto the space credential “Held label”/);
    expect(screen.getByRole('button', { name: 'Delete Held label' })).toBeTruthy();
  });

  it('a pending row whose login_open has expired keeps Delete as the way out, and Delete is a delete', async () => {
    const port = fakePort({ viewer: ADMIN, rows: [MINE_DEFAULT, PENDING] });
    port.startLogin.mockRejectedValueOnce(loginOpen('2026-01-01T00:00:00.000Z'));
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Log in again Held label' }));
    await screen.findByTestId('space-login-reclaim');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Held label' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete Held label' }));
    await waitFor(() => expect(port.remove).toHaveBeenCalledWith('c-pending'));
    expect(port.startLogin).toHaveBeenCalledTimes(1);
    expect(port.finishLogin).not.toHaveBeenCalled();
  });

  it('a LIVE login_open offers no close: it names when it ends', async () => {
    const port = fakePort({ viewer: ADMIN, rows: [MINE_DEFAULT, PENDING] });
    port.startLogin.mockRejectedValueOnce(loginOpen('2999-01-01T00:00:00.000Z'));
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Log in again Held label' }));
    expect((await screen.findByTestId('space-login-open-anthropic')).textContent).toMatch(/already open until 2999-01-01 00:00 UTC/);
    expect(screen.queryByTestId('space-login-reclaim')).toBeNull();
  });

  it('an expired login_open on a credential the viewer may not manage names who can close it', async () => {
    const port = fakePort({ rows: [MINE_DEFAULT, PENDING] });
    port.startLogin.mockRejectedValueOnce(loginOpen('2026-01-01T00:00:00.000Z'));
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) by login' }));
    fireEvent.change(screen.getByLabelText('Label for the new Claude (Anthropic) login'), { target: { value: 'Fresh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open Claude (Anthropic) login terminal' }));
    expect((await screen.findByTestId('space-login-open-anthropic')).textContent).toMatch(/Only its creator or a space admin can close it/);
    expect(screen.queryByTestId('space-login-reclaim')).toBeNull();
  });

  it('"Log in again" is drawn only for login credentials the viewer manages; GitHub has no login', async () => {
    await mount(fakePort({ rows: [MINE_DEFAULT, PENDING, row({ id: 'c-mylogin', label: 'My login', shape: 'login', keyHint: null }), GITHUB] }));
    expect(screen.getByRole('button', { name: 'Log in again My login' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Log in again Held label' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Log in again Team Claude' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add GitHub by login' })).toBeNull();
  });

  it('a re-login refused to a non-manager reads as a refusal, with no probe spinner', async () => {
    const port = fakePort({ rows: [row({ id: 'c-mylogin', label: 'My login', shape: 'login', keyHint: null })] });
    port.startLogin.mockRejectedValueOnce(new CollabError('forbidden', 'only the creator or a space admin can log in again onto this credential'));
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Log in again My login' }));
    expect((await screen.findByTestId('space-cred-failure-refused')).textContent).toBe('Refused: only the creator or a space admin can log in again onto this credential');
    expect(screen.queryByTestId('space-cred-probe')).toBeNull();
  });

  it('the outcome follows the probed row (I6), not `connected`', () => {
    const base = { workSessionId: 'ws', provider: 'anthropic' as const, login: null, authMethod: null, status: 'active' as const, stored: true, terminated: true };
    const cred = row({ label: 'L', shape: 'login' });
    expect(spaceLoginOutcome({ ...base, connected: true, spaceCredential: { ...cred, status: 'pending' } })).toMatch(/“L” is still pending/);
    expect(spaceLoginOutcome({ ...base, connected: false, spaceCredential: cred })).toMatch(/did not complete, so “L” keeps the login it already had/);
    expect(spaceLoginOutcome({ ...base, connected: true, spaceCredential: { ...cred, status: 'stale' } })).toMatch(/its check failed/);
    expect(spaceLoginOutcome({ ...base, connected: true, spaceCredential: { ...cred, isDefault: true } })).toMatch(/^Logged in: “L” is ready to launch with\. It is the Claude \(Anthropic\) default\.$/);
    expect(spaceLoginOutcome({ ...base, connected: true })).toMatch(/did not say which space credential/);
  });

  it('classifies start refusals by reason and code', () => {
    expect(spaceLoginStartFailureOf(new CollabError('conflict', 'x', { details: { reason: 'label_taken', label: 'Held label' } }), 'anthropic', [PENDING]))
      .toEqual({ kind: 'label_taken', text: expect.stringMatching(/a login that has not finished is holding it/) });
    expect(spaceLoginStartFailureOf(new CollabError('not_found', 'x'), 'anthropic', []).kind).toBe('failure');
    expect(spaceLoginStartFailureOf(loginOpen('2026-01-01T00:00:00.000Z'), 'anthropic', [])).toMatchObject({ kind: 'login_open', notice: { expired: true, credentialId: 'c-pending' } });
  });
});

describe('Node credentials (D9)', () => {
  it('a node admin sees key presence and switches node fallback off', async () => {
    const port = fakePort({ viewer: { accountId: ME, isSpaceAdmin: false, isNodeAdmin: true } });
    render(<NodeCredentialsSection port={port} />);
    expect((await screen.findByTestId('node-cred-env-anthropic')).textContent).toMatch(/holds a key/);
    expect(screen.getByTestId('node-cred-env-openai').textContent).toMatch(/holds no key/);
    const toggle = screen.getByRole('checkbox', { name: 'Allow node fallback for Claude (Anthropic)' }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    await waitFor(() => expect(port.setNodePolicy).toHaveBeenCalledWith('anthropic', false));
    await waitFor(() => expect(within(screen.getByTestId('node-cred-row-anthropic')).getByText('node fallback off')).toBeTruthy());
    // Turning it back on removes the policy rather than writing `true`.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Allow node fallback for GitHub' }));
    await waitFor(() => expect(port.setNodePolicy).toHaveBeenCalledWith('github', null));
  });

  it('a non-admin sees the fallback state greyed out with the reason, and no key presence', async () => {
    const port = fakePort();
    render(<NodeCredentialsSection port={port} />);
    await screen.findByTestId('node-cred-not-admin');
    await act(async () => {});
    expect(port.nodeStatus).not.toHaveBeenCalled();
    expect(screen.queryByTestId('node-cred-env-anthropic')).toBeNull();
    const toggle = screen.getByRole('checkbox', { name: 'Allow node fallback for GitHub' }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(toggle.getAttribute('aria-disabled')).toBe('true');
    expect(toggle.getAttribute('title')).toBe(NODE_POLICY_ADMIN_ONLY);
    fireEvent.click(toggle);
    expect(port.setNodePolicy).not.toHaveBeenCalled();
  });
});

describe('the seam adapter', () => {
  it('binds the space, reads the viewer role for THIS space, and passes no account id to any write', async () => {
    const calls: unknown[][] = [];
    const record = (name: string) => vi.fn(async (...args: unknown[]) => { calls.push([name, ...args]); return {} as never; });
    const seam = {
      identity: async () => ({
        accountId: ME,
        isNodeAdmin: true,
        memberships: [{ spaceId: 'other', memberId: 'm0', role: 'owner' }, { spaceId: 'space-1', memberId: 'm1', role: 'member' }],
      }),
      credentials: {
        space: {
          list: vi.fn(async () => ({ spaceId: 'space-1', credentials: [MINE_DEFAULT] })),
          create: record('create'), rekey: record('rekey'), rename: record('rename'), setDefault: record('setDefault'),
          remove: record('remove'), policy: record('policy'), readiness: record('readiness'), setPolicy: record('setPolicy'),
          setVisibility: record('setVisibility'), spaceDefaultConsent: record('spaceDefaultConsent'), claim: record('claim'),
          setMyDefault: record('setMyDefault'), clearMyDefault: record('clearMyDefault'), usage: record('usage'), addMine: record('addMine'),
        },
        node: { status: record('status'), setPolicy: record('nodeSetPolicy') },
        startLogin: record('startLogin'),
        finishLogin: record('finishLogin'),
      },
    } as unknown as Parameters<typeof spaceCredentialsPortFromSeam>[0];
    const port = spaceCredentialsPortFromSeam(seam, 'space-1' as never, 'owner');
    // No node mode known: shared, so the §6b warning is never hidden on a guess.
    expect(await port.viewer()).toEqual({ accountId: ME, isSpaceAdmin: false, isNodeAdmin: true, sharedServer: true });
    expect((await spaceCredentialsPortFromSeam(seam, 'space-1' as never, 'owner', async () => 'single').viewer()).sharedServer).toBe(false);
    expect((await spaceCredentialsPortFromSeam(seam, 'space-1' as never, 'owner', async () => 'multi').viewer()).sharedServer).toBe(true);
    expect(await port.list()).toEqual([MINE_DEFAULT]);
    await port.create({ provider: 'anthropic', shape: 'api_key', label: 'L', secret: KEY });
    await port.setPolicy('openai', ['space']);
    expect(calls[0]).toEqual(['create', 'space-1', { provider: 'anthropic', shape: 'api_key', label: 'L', secret: KEY }]);
    expect(calls[1]).toEqual(['setPolicy', 'space-1', 'openai', ['space']]);
    await port.startLogin('openai', { label: 'Codex login' });
    await port.startLogin('anthropic', { credentialId: 'c-mine' });
    await port.finishLogin('ws-9');
    expect(calls.slice(2)).toEqual([
      ['startLogin', 'space-1', 'openai', { label: 'Codex login' }],
      ['startLogin', 'space-1', 'anthropic', { credentialId: 'c-mine' }],
      ['finishLogin', 'ws-9'],
    ]);
    calls.length = 0;
    await port.setVisibility('c-1', 'private');
    await port.spaceDefaultConsent('c-1', true);
    await port.claim('c-1');
    await port.setMyDefault('c-1');
    await port.clearMyDefault('github');
    await port.usage('c-1');
    await port.addMine('github', 'Mine');
    // Only the space, the credential and the choice travel — never an account id or a secret.
    expect(calls).toEqual([
      ['setVisibility', 'c-1', 'private'],
      ['spaceDefaultConsent', 'c-1', true],
      ['claim', 'c-1'],
      ['setMyDefault', 'c-1'],
      ['clearMyDefault', 'space-1', 'github'],
      ['usage', 'c-1'],
      ['addMine', 'space-1', 'github', 'Mine'],
    ]);
  });
});

describe('the seam adapter — share candidates', () => {
  it('reads every page, skips departed members and the caller', async () => {
    const pages: Record<string, { items: unknown[]; nextCursor: string | null }> = {
      first: { items: [
        { id: 'm1', title: 'Me' },
        { id: 'm-left', title: 'Gone', state: { memberStatus: 'left' } },
        { id: 'm-a', title: 'Alice' },
      ], nextCursor: 'c2' },
      c2: { items: [{ id: 'm-b', title: 'Bob' }, { id: 'm-removed', title: 'Out', state: { memberStatus: 'removed' } }], nextCursor: null },
    };
    const query = vi.fn(async (q: { cursor?: string }) => ({ page: pages[q.cursor ?? 'first'] }));
    const seam = {
      identity: async () => ({ accountId: ME, isNodeAdmin: false, memberships: [{ spaceId: 'space-1', memberId: 'm1', role: 'member' }] }),
      query,
      credentials: { space: {}, node: {} },
    } as unknown as Parameters<typeof spaceCredentialsPortFromSeam>[0];
    const port = spaceCredentialsPortFromSeam(seam, 'space-1' as never, 'owner');
    expect(await port.shareCandidates()).toEqual([{ memberId: 'm-a', name: 'Alice' }, { memberId: 'm-b', name: 'Bob' }]);
    expect(query).toHaveBeenCalledTimes(2);
  });
});

describe('W10d — owner, visibility, claim, my default, usage (doc 13 §7)', () => {
  const MY_PUBLIC = row({ id: 'c-own', label: 'My public', ownerAccountId: ME, visibility: 'public', mayBeSpaceDefault: false });
  const MY_PRIVATE = row({ id: 'c-priv', label: 'My private', ownerAccountId: ME, visibility: 'private' });
  const THEIR_PUBLIC = row({ id: 'c-their', label: 'Their public', createdByAccountId: OTHER, ownerAccountId: OTHER, visibility: 'public' });
  const MIGRATED = row({ id: 'c-mig', label: 'Migrated', ownerAccountId: null, visibility: 'public' });
  const ROWS = [MY_PUBLIC, MY_PRIVATE, THEIR_PUBLIC, MIGRATED];
  const shared = { accountId: ME, isSpaceAdmin: false, isNodeAdmin: false, sharedServer: true };
  const single = { ...shared, sharedServer: false };

  it('the §6b warning is VERBATIM on a shared server, before making private', async () => {
    expect(SHARED_SERVER_WARNING).toBe(
      'Private stops other members from launching with this or opening its terminals. Agents on this server still run as one OS user, and anyone can message your agent.',
    );
    const port = fakePort({ rows: ROWS, viewer: shared });
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Make private My public' }));
    expect(screen.getByTestId('space-cred-shared-warning').textContent).toBe(SHARED_SERVER_WARNING);
    expect(port.setVisibility).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm make private My public' }));
    await screen.findByText('“My public” is private. 1 session another member launched with it ended.');
    expect(port.setVisibility).toHaveBeenCalledWith('c-own', 'private');
  });

  it('…and is absent on a single-user node, on every private path', async () => {
    const port = fakePort({ rows: ROWS, viewer: single });
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Make private My public' }));
    expect(screen.getByTestId('space-cred-private-confirm-c-own')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) API key' }));
    fireEvent.change(screen.getByLabelText('Who can use the new Claude (Anthropic) API key'), { target: { value: 'private' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add GitHub to this space as private' }));
    expect(screen.queryByTestId('space-cred-shared-warning')).toBeNull();
    expect(document.body.textContent).not.toContain('one OS user');
  });

  it('a pasted key can be added as private (re-sealed by the server); the warning shows on a shared server', async () => {
    const port = fakePort({ rows: ROWS, viewer: shared });
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) API key' }));
    fireEvent.change(screen.getByLabelText('Label for the new Claude (Anthropic) API key'), { target: { value: 'Mine too' } });
    fireEvent.change(screen.getByLabelText('Who can use the new Claude (Anthropic) API key'), { target: { value: 'private' } });
    expect(screen.getByTestId('space-cred-shared-warning').textContent).toBe(SHARED_SERVER_WARNING);
    fireEvent.change(screen.getByLabelText('Claude (Anthropic) API key'), { target: { value: KEY } });
    fireEvent.click(screen.getByRole('button', { name: 'Save new Claude (Anthropic) API key' }));
    await screen.findByText('Added “Mine too”.');
    expect(port.create).toHaveBeenCalledWith({ provider: 'anthropic', shape: 'api_key', label: 'Mine too', secret: KEY, visibility: 'private' });
    expect(document.body.innerHTML).not.toContain('SECRETVALUE');
  });

  it('GitHub "add to this space as private" re-seals MY token on the server: a label goes out, no secret', async () => {
    const port = fakePort({ rows: ROWS, viewer: shared });
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Add GitHub to this space as private' }));
    const form = screen.getByTestId('space-cred-private-form-github');
    expect(form.querySelector('input[type="password"]')).toBeNull();
    expect(within(form).getByTestId('space-cred-shared-warning').textContent).toBe(SHARED_SERVER_WARNING);
    fireEvent.change(screen.getByLabelText('Label for your private GitHub credential'), { target: { value: 'My GH' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add private GitHub' }));
    await screen.findByText('Added your GitHub token to this space as “My GH”, private to you.');
    expect(port.addMine).toHaveBeenCalledWith('github', 'My GH');
    expect(port.create).not.toHaveBeenCalled();
  });

  it('a refused addMine shows the server reason', async () => {
    const port = fakePort({ rows: ROWS, viewer: shared });
    port.addMine.mockRejectedValueOnce(new CollabError('forbidden', 'credentials are human-only'));
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Add GitHub to this space as private' }));
    fireEvent.change(screen.getByLabelText('Label for your private GitHub credential'), { target: { value: 'My GH' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add private GitHub' }));
    expect((await screen.findByTestId('space-cred-failure-refused')).textContent).toBe('Refused: credentials are human-only');
  });

  it('a login added as private is a FRESH sign-in: start {label} → claim → private, and only then the terminal', async () => {
    const port = fakePort({ rows: ROWS, viewer: shared });
    const order: string[] = [];
    port.startLogin.mockImplementationOnce(async (provider, target) => {
      order.push('start');
      return { workSessionId: 'ws-p', spaceId: 'space-1', provider, expiresAt: '2026-09-24T12:15:00.000Z', command: 'claude auth login',
        spaceCredential: row({ id: 'l-p', shape: 'login', label: target.label!, status: 'pending', keyHint: null, ownerAccountId: null, visibility: 'public' }) };
    });
    port.claim.mockImplementationOnce(async (id) => { order.push('claim'); return row({ id }); });
    port.setVisibility.mockImplementationOnce(async (id, v) => { order.push(`visibility:${v}`); return { credential: row({ id }), terminatedAgentSessionIds: [], failures: [] }; });
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) to this space as private' }));
    fireEvent.change(screen.getByLabelText('Label for your private Claude (Anthropic) credential'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add private Claude (Anthropic)' }));
    await screen.findByText(/Logging in for your new private credential “Mine”/);
    expect(order).toEqual(['start', 'claim', 'visibility:private']);
    expect(port.startLogin).toHaveBeenCalledWith('anthropic', { label: 'Mine' });
    expect(port.setVisibility).toHaveBeenCalledWith('l-p', 'private');
    expect(port.remove).not.toHaveBeenCalled();
  });

  async function addPrivateLogin(port: ReturnType<typeof fakePort>) {
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) to this space as private' }));
    fireEvent.change(screen.getByLabelText('Label for your private Claude (Anthropic) credential'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add private Claude (Anthropic)' }));
    return screen.findByTestId('space-cred-failure-refused');
  }

  async function addPrivateLoginAnyFailure(port: ReturnType<typeof fakePort>) {
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Add Claude (Anthropic) to this space as private' }));
    fireEvent.change(screen.getByLabelText('Label for your private Claude (Anthropic) credential'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add private Claude (Anthropic)' }));
    return screen.findByText(/The login for “Mine” was not opened/);
  }

  it('if the pending login cannot be claimed, no terminal opens, the pending row is deleted (ending its PTY) and the server reason is shown', async () => {
    const port = fakePort({ rows: ROWS, viewer: shared });
    port.claim.mockRejectedValueOnce(new CollabError('forbidden', 'only its creator can claim this credential'));
    const refusal = await addPrivateLogin(port);
    expect(refusal.textContent).toContain('Refused: only its creator can claim this credential');
    expect(refusal.textContent).toContain('the pending “Mine” was deleted');
    expect(screen.queryByText(/Logging in for your new private credential/)).toBeNull();
    expect(port.setVisibility).not.toHaveBeenCalled();
    const pendingId = (await port.startLogin.mock.results[0]!.value).spaceCredential.id;
    expect(port.remove).toHaveBeenCalledTimes(1);
    expect(port.remove).toHaveBeenCalledWith(pendingId);
  });

  it('if the claimed login cannot be made private, the pending row is deleted (ending its PTY) and the server reason is shown', async () => {
    const port = fakePort({ rows: ROWS, viewer: shared });
    port.setVisibility.mockRejectedValueOnce(new CollabError('forbidden', 'only its owner can change its visibility'));
    const refusal = await addPrivateLogin(port);
    expect(refusal.textContent).toContain('Refused: only its owner can change its visibility');
    expect(screen.queryByText(/Logging in for your new private credential/)).toBeNull();
    const pendingId = (await port.startLogin.mock.results[0]!.value).spaceCredential.id;
    expect(port.claim).toHaveBeenCalledWith(pendingId);
    expect(port.remove).toHaveBeenCalledTimes(1);
    expect(port.remove).toHaveBeenCalledWith(pendingId);
  });

  it('any other throw after login.start (not a server refusal) also deletes the pending row', async () => {
    const port = fakePort({ rows: ROWS, viewer: shared });
    port.setVisibility.mockImplementationOnce(async () => { throw new TypeError('network down'); });
    await addPrivateLoginAnyFailure(port);
    expect(screen.queryByText(/Logging in for your new private credential/)).toBeNull();
    const pendingId = (await port.startLogin.mock.results[0]!.value).spaceCredential.id;
    expect(port.remove).toHaveBeenCalledTimes(1);
    expect(port.remove).toHaveBeenCalledWith(pendingId);
  });

  it('if login.start names no pending row, no terminal opens and nothing is claimed (there is no id to delete)', async () => {
    const port = fakePort({ rows: ROWS, viewer: shared });
    port.startLogin.mockImplementationOnce(async (provider) => (
      { workSessionId: 'ws-x', spaceId: 'space-1', provider, expiresAt: '2026-09-24T12:15:00.000Z', command: 'claude auth login', spaceCredential: null }
    ) as unknown as Awaited<ReturnType<SpaceCredentialsPort['startLogin']>>);
    await addPrivateLoginAnyFailure(port);
    expect(screen.queryByText(/Logging in for your new private credential/)).toBeNull();
    expect(port.claim).not.toHaveBeenCalled();
    expect(port.remove).not.toHaveBeenCalled();
  });

  it('if deleting the refused pending login also fails, the refusal still shows and says to delete it', async () => {
    const port = fakePort({ rows: ROWS, viewer: shared });
    port.claim.mockRejectedValueOnce(new CollabError('forbidden', 'only its creator can claim this credential'));
    port.remove.mockRejectedValueOnce(new CollabError('forbidden', 'nope'));
    const refusal = await addPrivateLogin(port);
    expect(refusal.textContent).toContain('Refused: only its creator can claim this credential');
    expect(refusal.textContent).toContain('delete the pending “Mine” to free its label');
    expect(port.remove).toHaveBeenCalledTimes(1);
  });

  it('claim as mine is offered on a migrated row its viewer created, and a refusal reads the server reason', async () => {
    const port = fakePort({ rows: ROWS, viewer: shared });
    port.claim.mockRejectedValueOnce(new CollabError('forbidden', 'this credential was created as space-owned and cannot be claimed'));
    await mount(port);
    expect(screen.getByTestId('space-cred-owner-c-mig').textContent).toBe('owned by the space');
    expect(screen.queryByRole('button', { name: 'Claim as mine Their public' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Claim as mine Migrated' }));
    expect((await screen.findByTestId('space-cred-failure-refused')).textContent)
      .toBe('Refused: this credential was created as space-owned and cannot be claimed');
    fireEvent.click(screen.getByRole('button', { name: 'Claim as mine Migrated' }));
    await screen.findByText('“Migrated” is now yours. It stays public until you make it private.');
    expect(port.claim).toHaveBeenLastCalledWith('c-mig');
  });

  it('make public, space-default consent, and my default set/clear each call their op', async () => {
    const port = fakePort({ rows: ROWS, viewer: shared });
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Make public My private' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm make public My private' }));
    await screen.findByText('“My private” is public: every member can launch with it.');
    expect(port.setVisibility).toHaveBeenCalledWith('c-priv', 'public');
    fireEvent.click(screen.getByRole('button', { name: 'Allow as space default My public' }));
    await screen.findByText('“My public” may now be made the space default.');
    expect(port.spaceDefaultConsent).toHaveBeenCalledWith('c-own', true);
    fireEvent.click(screen.getByRole('button', { name: 'Make my default My public' }));
    await screen.findByTestId('space-cred-my-default-c-own');
    expect(port.setMyDefault).toHaveBeenCalledWith('c-own');
    fireEvent.click(screen.getByRole('button', { name: 'Clear my default My public' }));
    await waitFor(() => expect(screen.queryByTestId('space-cred-my-default-c-own')).toBeNull());
    expect(port.clearMyDefault).toHaveBeenCalledWith('anthropic');
  });

  it('#883 F4: make public asks first — the first click changes nothing, Keep private cancels', async () => {
    const port = fakePort({ rows: ROWS, viewer: shared });
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Make public My private' }));
    const confirm = await screen.findByTestId('space-cred-public-confirm-c-priv');
    expect(confirm.textContent).toContain('Every member of this space will be able to launch with it');
    expect(port.setVisibility).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep private My private' }));
    expect(screen.queryByTestId('space-cred-public-confirm-c-priv')).toBeNull();
    expect(port.setVisibility).not.toHaveBeenCalled();
  });

  it('a refused visibility change shows the server reason', async () => {
    const port = fakePort({ rows: ROWS, viewer: shared });
    port.setVisibility.mockRejectedValueOnce(new CollabError('forbidden', 'only the owner can change who may use this credential'));
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Make public My private' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm make public My private' }));
    expect((await screen.findByTestId('space-cred-failure-refused')).textContent).toBe('Refused: only the owner can change who may use this credential');
  });

  it('usage lists launches on the credential', async () => {
    const port = fakePort({ rows: ROWS, viewer: shared });
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Usage My public' }));
    const list = await screen.findByTestId('space-cred-usage-c-own');
    expect(list.textContent).toContain('another member · space default · running');
    expect(port.usage).toHaveBeenCalledWith('c-own');
  });

  it("another member's owned row: no change controls for a member; a space admin may only delete it", async () => {
    const member = fakePort({ rows: ROWS, viewer: shared });
    await mount(member);
    expect(screen.getByTestId('space-cred-readonly-c-their').textContent).toBe('You can launch with it. Only its owner can change it.');
    expect(screen.queryByRole('button', { name: 'Delete Their public' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Usage Their public' })).toBeNull();
  });

  it('…as a space admin', async () => {
    const admin = fakePort({ rows: ROWS, viewer: { ...shared, isSpaceAdmin: true } });
    await mount(admin);
    expect(screen.getByRole('button', { name: 'Delete Their public' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Rename Their public' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Make private Their public' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Usage Their public' })).toBeTruthy();
    expect(screen.getByTestId('space-cred-admin-only-c-their')).toBeTruthy();
  });

  it('the rights mirror 998: owner-only on an owned row, the old D11 rule before §7', () => {
    const me = shared;
    const admin = { ...shared, isSpaceAdmin: true };
    expect(canManage(THEIR_PUBLIC, admin)).toBe(false);
    expect(canRevoke(THEIR_PUBLIC, admin)).toBe(true);
    expect(canManage(MY_PRIVATE, me)).toBe(true);
    expect(canManage(MIGRATED, admin)).toBe(true);
    expect(canSetVisibility(MY_PUBLIC, me)).toBe(true);
    expect(canSetVisibility(MY_PUBLIC, admin.accountId === ME ? { ...admin, accountId: 'acct-admin' } : admin)).toBe(false);
    expect(canClaim(MIGRATED, me)).toBe(true);
    expect(canClaim(row({ ownerAccountId: null, createdByAccountId: OTHER }), me)).toBe(false);
    // An old server (no owner field) offers none of the §7 controls.
    expect(canClaim(row({}), me)).toBe(false);
    expect(canSetVisibility(row({}), me)).toBe(false);
    expect(canSeeUsage(row({}), admin)).toBe(false);
    expect(canMyDefault(row({ ownerAccountId: ME, status: 'pending' }), me)).toBe(false);
    expect(canSeeUsage(row({ ownerAccountId: OTHER, visibility: 'private' }), admin)).toBe(false);
    expect(canSeeUsage(row({ ownerAccountId: OTHER, visibility: 'public' }), admin)).toBe(true);
    expect(isSharedServer('single')).toBe(false);
    expect(isSharedServer('multi')).toBe(true);
    expect(isSharedServer(null)).toBe(true);
  });
});

describe('S7 readiness — two thresholds, never one tick', () => {
  it('draws can-launch and can-poll apart, each naming its threshold, with the missing providers and a connect action', async () => {
    await mount(fakePort({ readiness: readinessView({ launchMissing: { openai: 'no_credential', anthropic: 'stale' }, poll: false }) }));
    const launch = await screen.findByTestId('space-cred-readiness-launch');
    expect(launch.getAttribute('data-ready')).toBe('false');
    expect(launch.textContent).toContain('Start agent sessions');
    expect(launch.textContent).toContain('Needs attention');
    expect(launch.textContent).toContain('Not ready with Claude (Anthropic) and Codex (OpenAI)');
    expect(within(launch).getByTestId('space-cred-readiness-missing-launch-anthropic').textContent).toContain('failed its last check');
    expect(within(launch).getByTestId('space-cred-readiness-missing-launch-openai').textContent).toContain('no credential you can use');
    expect(within(launch).queryByTestId('space-cred-readiness-missing-launch-github')).toBeNull();
    const poll = screen.getByTestId('space-cred-readiness-poll');
    expect(poll.getAttribute('data-ready')).toBe('false');
    expect(poll.textContent).toContain('Track pull requests and CI');
    expect(within(poll).getByTestId('space-cred-readiness-missing-poll-github')).toBeTruthy();
    // One summary over the thresholds: it counts what is open, it never merges them into one tick.
    const summary = screen.getByTestId('space-cred-readiness-summary');
    expect(summary.textContent).toBe('2 things need attention');
  });

  it('a member-owned GitHub credential alone: can-launch green, can-poll red — and the page says so', async () => {
    await mount(fakePort({ readiness: readinessView({ poll: false }) }));
    const launch = await screen.findByTestId('space-cred-readiness-launch');
    expect(launch.getAttribute('data-ready')).toBe('true');
    expect(launch.textContent).toContain('Ready. Each provider has a credential here');
    expect(screen.getByTestId('space-cred-readiness-summary').textContent).toBe('1 thing needs attention');
    const poll = screen.getByTestId('space-cred-readiness-poll');
    expect(poll.getAttribute('data-ready')).toBe('false');
    expect(poll.textContent).toContain('A member’s private GitHub credential lets that member launch, but does not keep tracking alive.');
  });

  it('the connect action takes the member to that provider’s group', async () => {
    await mount(fakePort({ readiness: readinessView({ launchMissing: { openai: 'no_credential' } }) }));
    fireEvent.click(await screen.findByTestId('space-cred-readiness-connect-openai'));
    expect(document.activeElement).toBe(screen.getByTestId('space-cred-group-openai'));
  });

  it('S7b seeding: names the providers THIS space uses and which are missing; openai, never used, is not listed', async () => {
    await mount(fakePort({ readiness: readinessView({ launchMissing: { openai: 'no_credential' }, poll: false, seeding: CLAUDE_SEEDING }) }));
    const seeding = await screen.findByTestId('space-cred-readiness-seeding');
    expect(seeding.getAttribute('data-state')).toBe('red');
    expect(seeding.textContent).toContain('This space uses Claude (Anthropic) and GitHub');
    expect(seeding.textContent).toContain('Still needed: GitHub');
    // Plain words: no release name and no internal term reaches the page.
    expect(screen.getByTestId('space-cred-readiness').textContent).not.toMatch(/release 2|seeded|legacy/i);
    expect(within(seeding).getByTestId('space-cred-readiness-seeding-anthropic').getAttribute('data-ready')).toBe('true');
    const github = within(seeding).getByTestId('space-cred-readiness-seeding-github');
    expect(github.textContent).toContain('used for launches and tracking');
    expect(github.textContent).toContain('no GitHub credential this space owns');
    // GitHub is also missing for tracking above, so its one Connect button is there, not repeated here.
    const readinessCard = screen.getByTestId('space-cred-readiness');
    expect(readinessCard.querySelectorAll('[data-testid$="connect-github"]').length).toBe(1);
    expect(within(seeding).queryByTestId('space-cred-readiness-seeding-openai')).toBeNull();
    expect(within(seeding).queryByTestId('space-cred-readiness-seeding-connect-anthropic')).toBeNull();
  });

  it('S7b seeding: green once every used provider is seeded; an idle space says nothing is needed yet', async () => {
    const green = { ...CLAUDE_SEEDING, missing: [], state: 'green' as const, readyForCut: true,
      providers: { ...CLAUDE_SEEDING.providers, github: { ...CLAUDE_SEEDING.providers.github!, ready: true, pollReason: null, reason: null } } };
    expect(seedingSentence(readinessView({ seeding: green }))).toContain('each one has a space credential.');
    expect(seedingSentence(readinessView())).toContain('nothing is needed yet');
    await mount(fakePort({ readiness: readinessView() }));
    const seeding = await screen.findByTestId('space-cred-readiness-seeding');
    expect(seeding.getAttribute('data-state')).toBe('idle');
    expect(within(seeding).queryAllByRole('listitem')).toHaveLength(0);
    expect(screen.getByTestId('space-cred-readiness-summary').textContent).toBe('Everything is set up');
  });

  it('an unreadable readiness says so and never hides the list', async () => {
    await mount(fakePort({ readiness: new CollabError('forbidden', 'not a member of this space') }));
    expect((await screen.findByTestId('space-cred-readiness-error')).textContent).toContain('Readiness could not be read');
    expect(screen.getByTestId('space-cred-group-anthropic')).toBeTruthy();
  });

  it('re-reads readiness after a change', async () => {
    const port = fakePort({ viewer: { accountId: ME, isSpaceAdmin: true, isNodeAdmin: false, sharedServer: false } });
    await mount(port);
    await screen.findByTestId('space-cred-readiness');
    const before = port.readiness.mock.calls.length;
    const row = screen.getByTestId('space-cred-row-c-openai');
    fireEvent.click(within(row).getByRole('button', { name: /make default|set default/i }));
    await waitFor(() => expect(port.readiness.mock.calls.length).toBeGreaterThan(before));
  });

  it('the sentences: stale can-poll says stale; a narrowed can-launch ignores providers it was not asked about', () => {
    expect(canPollSentence(readinessView({ poll: false, pollReason: 'stale' }))).toContain('failed its last check');
    const view = readinessView({ launchMissing: { openai: 'no_credential' } });
    expect(canLaunchSentence(view)).toContain('Not ready to launch with Codex (OpenAI)');
    expect(canLaunchSentence(view, ['anthropic', 'github'])).toContain('Ready to launch');
  });
});

describe('S6 (server_only_space_credentials) — typesafe, the server-only Ask Jev key', () => {
  const TS_KEY = 'ts_live_TYPESAFESECRET0123456789abcdQRST';
  const JEV = row({ id: 'c-jev', provider: 'typesafe', shape: 'api_key', label: 'Team Jev', isDefault: true, keyHint: 'jEv9' });

  it('draws its own group with the masked hint, a server-only note and no policy row', async () => {
    await mount(fakePort({ rows: [MINE_DEFAULT, GITHUB, JEV] }));
    const group = screen.getByTestId('space-cred-group-typesafe');
    expect(within(group).getByText('TypeSafe (Ask Jev)')).toBeTruthy();
    expect(within(group).getByTestId('space-cred-row-c-jev').textContent).toContain('ends …jEv9');
    expect(within(group).getByTestId('space-cred-server-only-typesafe').textContent).toMatch(/no session ever receives it/);
    // Control: a launchable group still has its policy row; typesafe has none.
    expect(screen.getByTestId('space-cred-policy-anthropic')).toBeTruthy();
    expect(screen.queryByTestId('space-cred-policy-typesafe')).toBeNull();
  });

  it('adds by paste as an api_key; the key appears nowhere and the field is emptied', async () => {
    const port = fakePort({ rows: [MINE_DEFAULT] });
    await mount(port);
    expect(screen.getByTestId('space-cred-empty-typesafe')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add TypeSafe (Ask Jev) API key' }));
    fireEvent.change(screen.getByLabelText('Label for the new TypeSafe (Ask Jev) API key'), { target: { value: 'Jev shared' } });
    const field = screen.getByLabelText('TypeSafe (Ask Jev) API key') as HTMLInputElement;
    expect(field.type).toBe('password');
    fireEvent.change(field, { target: { value: TS_KEY } });
    fireEvent.click(screen.getByRole('button', { name: 'Save new TypeSafe (Ask Jev) API key' }));
    await screen.findByText('Added “Jev shared”.');
    expect(port.create).toHaveBeenCalledWith({ provider: 'typesafe', shape: 'api_key', label: 'Jev shared', secret: TS_KEY });
    expect(document.body.innerHTML).not.toContain('TYPESAFESECRET');
    expect(within(screen.getByTestId('space-cred-group-typesafe')).getByText('Jev shared')).toBeTruthy();
  });

  it('rekeys write-only and deletes', async () => {
    const port = fakePort({ rows: [MINE_DEFAULT, JEV] });
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Replace API key Team Jev' }));
    fireEvent.change(screen.getByLabelText('New API key for Team Jev'), { target: { value: TS_KEY } });
    fireEvent.click(screen.getByRole('button', { name: 'Save API key Team Jev' }));
    await screen.findByText(/Replaced the API key on “Team Jev”/);
    expect(port.rekey).toHaveBeenCalledWith('c-jev', TS_KEY);
    expect(document.body.innerHTML).not.toContain('TYPESAFESECRET');

    fireEvent.click(screen.getByRole('button', { name: 'Delete Team Jev' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete Team Jev' }));
    await screen.findByTestId('space-cred-notice');
    expect(port.remove).toHaveBeenCalledWith('c-jev');
    expect(await screen.findByTestId('space-cred-empty-typesafe')).toBeTruthy();
  });

  it('the model: api_key paste shape, its own group, and a no-default sentence about Ask Jev, not launches', () => {
    expect(pasteShapeOf('typesafe')).toBe('api_key');
    expect(groupByProvider([JEV, MINE_DEFAULT]).typesafe.map((r) => r.id)).toEqual(['c-jev']);
    expect(noDefaultNotice('typesafe', [{ ...JEV, isDefault: false }])).toMatch(/Ask Jev/);
    expect(noDefaultNotice('typesafe', [{ ...JEV, isDefault: false }])).not.toMatch(/launch/);
    // The launchable list and the policy/node editors never name it.
    expect(SPACE_CREDENTIAL_PROVIDERS).not.toContain('typesafe');
  });

  it('no launch picker offers it, even as the only default in the space', () => {
    for (const provider of SPACE_CREDENTIAL_PROVIDERS) {
      expect(launchableSpaceCredentials(provider, [JEV]).map((r) => r.id)).toEqual([]);
    }
    // Control: the same filter does offer a launchable row.
    expect(launchableSpaceCredentials('anthropic', [JEV, MINE_DEFAULT]).map((r) => r.id)).toEqual(['c-mine']);
  });
});

describe('Space credentials — a row opens its own panel (task 01a0e24d)', () => {
  it('offers Open on each row when the host passes onOpen, and hands it the credential id', async () => {
    const onOpen = vi.fn();
    render(<SpaceCredentialsSection port={fakePort()} onOpen={onOpen} />);
    await screen.findByTestId('space-cred-group-anthropic');
    await act(async () => {});
    fireEvent.click(screen.getByTestId('space-cred-open-c-mine'));
    expect(onOpen).toHaveBeenCalledWith('c-mine');
  });

  it('offers no Open without a host to open into', async () => {
    await mount(fakePort());
    expect(screen.queryByTestId('space-cred-open-c-mine')).toBeNull();
  });
});

describe('992 — share a private credential with one member', () => {
  const MY_PRIVATE = row({ id: 'c-priv', label: 'My private', ownerAccountId: ME, visibility: 'private' });
  const MY_PUBLIC = row({ id: 'c-own', label: 'My public', ownerAccountId: ME, visibility: 'public' });
  const SHARED_TO_ME = row({
    id: 'c-shared', label: 'Their private', createdByAccountId: OTHER, ownerAccountId: OTHER, visibility: 'private',
    sharedWithMe: true, keyHint: null, displayLogin: null,
  });
  const THEIR_PRIVATE = row({ id: 'c-their', label: 'Not mine', createdByAccountId: OTHER, ownerAccountId: OTHER, visibility: 'private', keyHint: null });
  const RAKESH_GRANT = {
    granteeAccountId: 'acct-m-rakesh', granteeMemberId: 'm-rakesh', granteeDisplayName: 'Rakesh',
    grantedByAccountId: ME, createdAt: '2026-10-03T10:00:00.000Z',
  };

  it('the owner shares a private credential with a picked member, by member id', async () => {
    const port = fakePort({ rows: [MY_PRIVATE, MY_PUBLIC] });
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Share with member My private' }));
    await screen.findByTestId('space-cred-shares-empty-c-priv');
    fireEvent.change(screen.getByLabelText('Member to share My private with'), { target: { value: 'm-rakesh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Share My private' }));
    await screen.findByText('“My private” is shared with Rakesh. They can launch with it; its key stays hidden and they cannot open its terminals.');
    expect(port.share).toHaveBeenCalledWith('c-priv', 'm-rakesh');
    await screen.findByTestId('space-cred-share-c-priv-acct-m-rakesh');
    // A member already shared with is no longer offered.
    const options = within(screen.getByLabelText('Member to share My private with')).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Choose a member…', 'Harish']);
    // Additive: nothing else about the credential was asked to change.
    expect(port.setVisibility).not.toHaveBeenCalled();
    expect(port.setDefault).not.toHaveBeenCalled();
    expect(port.unshare).not.toHaveBeenCalled();
  });

  it('a public credential offers no share — every member may already use it', async () => {
    await mount(fakePort({ rows: [MY_PUBLIC] }));
    expect(screen.queryByRole('button', { name: 'Share with member My public' })).toBeNull();
  });

  it('revoke is confirmed first and names the sessions it ended', async () => {
    const port = fakePort({ rows: [MY_PRIVATE], grants: [RAKESH_GRANT] });
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Share with member My private' }));
    await screen.findByTestId('space-cred-share-c-priv-acct-m-rakesh');
    fireEvent.click(screen.getByRole('button', { name: 'Revoke Rakesh My private' }));
    expect(port.unshare).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke Rakesh My private' }));
    await screen.findByText('“My private” is no longer shared with Rakesh. 1 session they launched with it ended.');
    expect(port.unshare).toHaveBeenCalledWith('c-priv', 'acct-m-rakesh');
    await screen.findByTestId('space-cred-shares-empty-c-priv');
  });

  it('a revoke whose session kill failed says so and offers a retry, which calls unshare again', async () => {
    const port = fakePort({ rows: [MY_PRIVATE], grants: [RAKESH_GRANT] });
    vi.mocked(port.unshare).mockImplementationOnce(async (id: string, granteeAccountId: string) => ({
      credentialId: id, granteeAccountId, unshared: true, terminatedAgentSessionIds: [],
      failures: [{ sessionId: 's-stuck', reason: 'pty host unreachable' }],
    }));
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Share with member My private' }));
    await screen.findByTestId('space-cred-share-c-priv-acct-m-rakesh');
    fireEvent.click(screen.getByRole('button', { name: 'Revoke Rakesh My private' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke Rakesh My private' }));
    await screen.findByText('“My private” is no longer shared with Rakesh, but 1 session they launched with it could not be stopped yet.');
    expect(screen.getByTestId('space-cred-unstopped-c-priv').textContent).toContain('could not be stopped');
    fireEvent.click(screen.getByRole('button', { name: 'Retry stopping Rakesh sessions My private' }));
    await screen.findByText('“My private” is no longer shared with Rakesh. 1 session they launched with it ended.');
    expect(port.unshare).toHaveBeenCalledTimes(2);
    expect(port.unshare).toHaveBeenLastCalledWith('c-priv', 'acct-m-rakesh');
    expect(screen.queryByTestId('space-cred-unstopped-c-priv')).toBeNull();
  });

  it('a space admin sees the grantees and can revoke, but cannot share someone else\'s credential', async () => {
    const port = fakePort({
      rows: [THEIR_PRIVATE], grants: [RAKESH_GRANT],
      viewer: { accountId: ME, isSpaceAdmin: true, isNodeAdmin: false, sharedServer: false },
    });
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Shared with Not mine' }));
    await screen.findByTestId('space-cred-share-c-their-acct-m-rakesh');
    expect(screen.getByRole('button', { name: 'Revoke Rakesh Not mine' })).toBeTruthy();
    expect(screen.queryByLabelText('Member to share Not mine with')).toBeNull();
    expect(port.shareCandidates).not.toHaveBeenCalled();
  });

  it('a grantee sees "shared with you", can make it their default, and is offered no sharing controls', async () => {
    const port = fakePort({ rows: [SHARED_TO_ME] });
    await mount(port);
    expect(screen.getByTestId('space-cred-shared-with-me-c-shared').textContent).toBe('shared with you');
    expect(screen.getByTestId('space-cred-readonly-c-shared').textContent).toContain('Shared with you by its owner');
    expect(screen.queryByTestId('space-cred-hint-c-shared')).toBeNull();
    expect(screen.queryByRole('button', { name: /Share with member|Shared with/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Make my default Their private' }));
    await waitFor(() => expect(port.setMyDefault).toHaveBeenCalledWith('c-shared'));
  });

  it('another member\'s private credential NOT shared with me stays plain read-only', async () => {
    await mount(fakePort({ rows: [THEIR_PRIVATE] }));
    expect(screen.queryByTestId('space-cred-shared-with-me-c-their')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Make my default Not mine' })).toBeNull();
    expect(screen.getByTestId('space-cred-readonly-c-their').textContent).toContain('Private to another member');
  });

  it('a refused share renders the server\'s reason', async () => {
    const port = fakePort({ rows: [MY_PRIVATE] });
    port.share.mockRejectedValueOnce(new CollabError(
      'forbidden',
      'that account is not an active member of this space, so the credential cannot be shared with it — add them to the space first',
    ));
    await mount(port);
    fireEvent.click(screen.getByRole('button', { name: 'Share with member My private' }));
    await screen.findByTestId('space-cred-shares-empty-c-priv');
    fireEvent.change(screen.getByLabelText('Member to share My private with'), { target: { value: 'm-harish' } });
    fireEvent.click(screen.getByRole('button', { name: 'Share My private' }));
    await screen.findByText(/not an active member of this space/);
  });
});

describe('Space credentials — status only (the phone, mockup 01a14cc4)', () => {
  it('shows readiness and each credential’s state, with no control that writes', async () => {
    const onOpen = vi.fn();
    render(<SpaceCredentialsSection port={fakePort({ readiness: readinessView({ launchMissing: { openai: 'no_credential' } }) })} onOpen={onOpen} statusOnly />);
    const section = await screen.findByTestId('space-credentials');
    await screen.findByTestId('space-cred-group-anthropic');
    await act(async () => {});
    expect(section.getAttribute('data-status-only')).toBe('true');
    expect(screen.getByTestId(`space-cred-row-${MINE_DEFAULT.id}`).textContent).toContain('Team Claude');
    expect(screen.getByTestId(`space-cred-row-${THEIRS.id}`).textContent).toContain('failed its last check');
    expect(screen.getByTestId('space-cred-readiness-missing-launch-openai')).toBeTruthy();
    // Nothing to press and nothing to type: adding, login, sharing, policy and
    // the per-row panel are desktop work.
    expect(section.querySelectorAll('button')).toHaveLength(0);
    expect(section.querySelectorAll('input, select, textarea')).toHaveLength(0);
  });
});

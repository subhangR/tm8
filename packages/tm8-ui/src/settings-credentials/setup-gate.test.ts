/**
 * THE GATE — one agent tool AND GitHub (Subhang, 2026-09-05).
 *
 * These tests are about the two ways this derivation can be wrong, and both
 * are asymmetric: counting an unmeasured provider as CONNECTED tells a member
 * they are finished on the strength of an answer nobody obtained, and counting
 * it as a MISSING STEP marches them back through a login they may already
 * hold. Neither is "not connected", so neither shares its test.
 */
import { retiredWordsIn } from '../domain';
import { describe, expect, it } from 'vitest';
import { mayOfferSetupOnBoot } from './setup-gate';
import type {
  CredentialProviderName,
  CredentialsStatusView,
} from '@tm8/contract';
import {
  credentialSetupState,
  gapToClose,
  setupNudgeOf,
  shouldOfferSetup,
} from './setup-gate';

function connection(
  provider: CredentialProviderName,
  over: Partial<CredentialsStatusView['providers'][number]> = {},
) {
  return {
    provider,
    connected: false,
    login: null,
    authMethod: null,
    status: null,
    connectedAt: null,
    lastVerifiedAt: null,
    routing: null,
    ...over,
  };
}

/**
 * A connected API-key backend, with the routing entry the server computes for
 * it. `login` is null on purpose: these two providers authenticate a pasted key
 * and there is no vendor account name to show, so `connected-unnamed` is the
 * only verdict they can ever reach.
 */
const backend = (
  provider: CredentialProviderName,
  counterpart: CredentialProviderName,
  agentTool: string,
) =>
  connection(provider, {
    connected: true,
    login: null,
    routing: { agentTool, role: 'backend' as const, counterpart, active: true },
  });

function status(
  providers: CredentialsStatusView['providers'],
  gitCredentialStore: 'present' | 'absent' = 'present',
): CredentialsStatusView {
  return { providers, gitCredentialStore } as CredentialsStatusView;
}

const connected = (p: CredentialProviderName, login: string | null = 'someone') =>
  connection(p, { connected: true, login });

describe('what counts as set up', () => {
  it('needs BOTH halves — an agent tool alone is not finished', () => {
    const state = credentialSetupState(
      status([connected('anthropic'), connection('github')]),
    );
    expect(state.hasAgent).toBe(true);
    expect(state.hasGit).toBe(false);
    expect(state.complete).toBe(false);
  });

  it('needs BOTH halves — GitHub alone is not finished either', () => {
    const state = credentialSetupState(
      status([connection('anthropic'), connected('github', 'octocat')]),
    );
    expect(state.hasAgent).toBe(false);
    expect(state.complete).toBe(false);
  });

  it('one agent tool is enough — it does not matter which', () => {
    for (const provider of ['anthropic', 'openai', 'antigravity', 'cursor'] as const) {
      const state = credentialSetupState(
        status([connection('anthropic'), connected(provider), connected('github', 'octocat')]),
      );
      expect(state.complete, `${provider} did not satisfy the agent half`).toBe(true);
    }
  });

  /* A login of NULL is a complete positive answer — legacy Anthropic rows have
     it forever and Cursor's probe proves authentication without naming an
     account. Requiring a name here would tell those members to reconnect a
     credential that already works. */
  it('counts a connected provider that supplied no account name', () => {
    const state = credentialSetupState(
      status([connected('cursor', null), connected('github', 'octocat')]),
    );
    expect(state.complete).toBe(true);
  });
});

describe('an unmeasured provider is neither connected nor a missing step', () => {
  it('does NOT count a stale probe as connected', () => {
    const state = credentialSetupState(
      status([connection('anthropic', { status: 'stale' }), connected('github', 'octocat')]),
    );
    expect(state.agents[0]!.unmeasured).toBe(true);
    expect(state.agents[0]!.connected).toBe(false);
    expect(state.complete).toBe(false);
  });

  it('does NOT count an absent binary as connected', () => {
    const state = credentialSetupState(
      status([connection('antigravity', { status: 'unavailable' }), connected('github', 'octocat')]),
    );
    expect(state.agents[0]!.unavailable).toBe(true);
    expect(state.complete).toBe(false);
  });

  /* GitHub's legacy store completeness is the one provider-specific exception
     the port already owns; the gate must inherit it rather than re-deciding.
     An absent store makes GitHub UNKNOWN, not disconnected. */
  it('inherits the absent-git-store reading from the port', () => {
    const state = credentialSetupState(
      status([connected('anthropic'), connection('github')], 'absent'),
    );
    expect(state.git?.unmeasured).toBe(true);
    expect(state.git?.connected).toBe(false);
    expect(state.complete).toBe(false);
  });
});

describe('when the flow may interrupt someone', () => {
  const unfinished = status([connection('anthropic'), connection('github')]);

  it('offers itself to an unfinished, undismissed member', () => {
    expect(shouldOfferSetup(unfinished, false)).toBe(true);
  });

  it('never interrupts a member who is finished', () => {
    const done = status([connected('anthropic'), connected('github', 'octocat')]);
    expect(shouldOfferSetup(done, false)).toBe(false);
  });

  it('believes a member who said Later', () => {
    expect(shouldOfferSetup(unfinished, true)).toBe(false);
  });

  /* A node that listed nothing, or measured nothing, is our instrumentation
     failing. Opening a setup flow on it asks a member to fix our problem. */
  it('refuses to interrupt when the node listed no providers at all', () => {
    expect(shouldOfferSetup(status([]), false)).toBe(false);
    expect(credentialSetupState(status([])).unreadable).toBe(true);
  });

  it('refuses to interrupt when every provider is unmeasured', () => {
    const blind = status([
      connection('anthropic', { status: 'stale' }),
      connection('github', { status: 'stale' }),
    ]);
    expect(credentialSetupState(blind).unreadable).toBe(true);
    expect(shouldOfferSetup(blind, false)).toBe(false);
  });

  /* The reverse of the rule above: ONE readable provider is enough to make the
     answer actionable, so a partly-unmeasured node still offers the flow. */
  it('still offers when at least one provider was measured', () => {
    const partly = status([
      connection('anthropic', { status: 'stale' }),
      connection('github'),
    ]);
    expect(credentialSetupState(partly).unreadable).toBe(false);
    expect(shouldOfferSetup(partly, false)).toBe(true);
  });
});

/**
 * THE FOURTH REFUSAL (review finding, 2026-09-05). A provider whose binary is
 * absent renders an inert row with no Connect button — so an account whose ONLY
 * missing half is `unavailable` is a flow that cannot be finished. Before this,
 * such a member was handed the modal on every boot with no way out but the
 * permanent dismissal.
 */
describe('a flow that cannot be finished is not offered', () => {
  it('does not auto-open when the only missing half has no binary', () => {
    const noGh = status([
      connected('anthropic'),
      connection('github', { status: 'unavailable' }),
    ]);
    expect(credentialSetupState(noGh).complete).toBe(false);
    expect(shouldOfferSetup(noGh, false)).toBe(false);
  });

  it('does not auto-open when no agent tool is installed at all', () => {
    const bare = status([
      connection('anthropic', { status: 'unavailable' }),
      connection('openai', { status: 'unavailable' }),
      connected('github', 'octocat'),
    ]);
    expect(shouldOfferSetup(bare, false)).toBe(false);
  });

  /* THE BOUNDARY, and it is the half of this rule that must not over-refuse:
     ONE installable agent among several absent ones is still an actionable
     gap, and the flow must still offer itself. */
  it('DOES auto-open when at least one missing half can be acted on', () => {
    const oneUsable = status([
      connection('anthropic', { status: 'unavailable' }),
      connection('openai'),
      connected('github', 'octocat'),
    ]);
    expect(shouldOfferSetup(oneUsable, false)).toBe(true);
  });

  it('DOES auto-open when GitHub is absent but an agent tool is connectable', () => {
    const gitGone = status([
      connection('openai'),
      connection('github', { status: 'unavailable' }),
    ]);
    expect(shouldOfferSetup(gitGone, false)).toBe(true);
  });
});

describe('what is named is what can be connected here', () => {
  it('is GitHub, and not a login, where no agent tool is installed', () => {
    const noTool = credentialSetupState(status([connection('anthropic', { status: 'unavailable' }), connection('github')]));
    expect(gapToClose(noTool)).toBe('github');
  });

  it('is a login first, and nothing where nothing can be done', () => {
    expect(gapToClose(credentialSetupState(status([connection('anthropic'), connection('github')])))).toBe('login');
    expect(gapToClose(credentialSetupState(status([connected('anthropic'), connection('github', { status: 'unavailable' })])))).toBeNull();
  });
});

describe('the account-menu nudge names what is actually missing', () => {
  it('says nothing at all when finished', () => {
    const done = credentialSetupState(
      status([connected('anthropic'), connected('github', 'octocat')]),
    );
    expect(setupNudgeOf(done)).toBeNull();
  });

  it('says nothing when the node measured nothing — no invented urgency', () => {
    expect(setupNudgeOf(credentialSetupState(status([])))).toBeNull();
  });

  it('names GitHub specifically when only that half is missing', () => {
    const state = credentialSetupState(
      status([connected('anthropic'), connection('github')]),
    );
    expect(setupNudgeOf(state)).toContain('GitHub');
  });

  it('names the agent half when only that is missing', () => {
    const state = credentialSetupState(
      status([connection('anthropic'), connected('github', 'octocat')]),
    );
    expect(setupNudgeOf(state)).toBe('No login for an agent is connected yet.');
  });

  /* An absent binary must not read as something the member forgot to do — the
     nudge is the only place they are told about it now that the flow no longer
     opens itself for it, so it has to name the cause rather than the symptom. */
  it('says INSTALLED, not connected, when the binary is what is missing', () => {
    const noAgent = credentialSetupState(
      status([
        connection('anthropic', { status: 'unavailable' }),
        connected('github', 'octocat'),
      ]),
    );
    expect(setupNudgeOf(noAgent)).toBe('No agent tool is installed on this server.');

    const noGh = credentialSetupState(
      status([connected('anthropic'), connection('github', { status: 'unavailable' })]),
    );
    expect(setupNudgeOf(noGh)).toContain('not installed');
  });

  it('says it in words a person uses, whatever is missing: it stands on the card at the foot of the bar', () => {
    const missing = [
      [connection('anthropic'), connection('github')],
      [connection('anthropic'), connected('github', 'octocat')],
      [connected('anthropic'), connection('github')],
      [connection('anthropic', { status: 'unavailable' }), connected('github', 'octocat')],
      [connected('anthropic'), connection('github', { status: 'unavailable' })],
    ].map((connections) => setupNudgeOf(credentialSetupState(status(connections))));
    expect(new Set(missing).size).toBe(5);
    for (const said of missing) expect([said, retiredWordsIn(said!)]).toEqual([said, []]);
  });

  /* THE MIRROR OF THE OVER-REFUSAL BOUNDARY, and it matters for the same
     reason. "Nothing is installed" sends a member to a shell. If ONE agent is
     installed and merely disconnected, they have a button to press, and the
     nudge must say so even when three others are absent — otherwise the
     sentence sends them away from the thing that would work. */
  it('does NOT say "not installed" when one agent is installed but disconnected', () => {
    const mixed = credentialSetupState(
      status([
        connection('anthropic', { status: 'unavailable' }),
        connection('antigravity', { status: 'unavailable' }),
        connection('openai'),
        connected('github', 'octocat'),
      ]),
    );
    expect(mixed.hasAgent).toBe(false);
    expect(setupNudgeOf(mixed)).toBe('No login for an agent is connected yet.');
  });
});

/* A BACKEND IS NOT A TOOL.
 *
 * Kimi and Grok supply a key to someone else's binary — `claude` and `codex`
 * respectively — and supply no binary of their own. Counting a connected Kimi
 * as "an agent tool is set up" on a node with no `claude` would show a member
 * a green tick and then fail every session they start, which is the exact
 * shape of wrongness this whole gate exists to prevent. These tests pin the
 * two directions apart: the borrowed binary being ABSENT must not read as
 * done, and the borrowed binary being merely DISCONNECTED must not read as
 * broken — the key is what authenticates, so the vendor account need not be.
 */
describe('an API-key backend borrows the binary it displaces', () => {
  it('does NOT satisfy the agent half when that binary is missing', () => {
    const state = credentialSetupState(
      status([
        connection('anthropic', { status: 'unavailable' }),
        backend('kimi', 'anthropic', 'claude-code'),
        connected('github', 'octocat'),
      ]),
    );
    const kimi = state.agents.find((a) => a.provider === 'kimi');
    // Connected is still TRUE — the credential is real and the card should say
    // so. What it cannot do is launch anything.
    expect(kimi?.connected).toBe(true);
    expect(kimi?.borrowsMissingBinary).toBe(true);
    expect(state.hasAgent).toBe(false);
    expect(state.complete).toBe(false);
  });

  it('DOES satisfy it when the binary is present and merely not signed in', () => {
    const state = credentialSetupState(
      status([
        connection('anthropic'),
        backend('kimi', 'anthropic', 'claude-code'),
        connected('github', 'octocat'),
      ]),
    );
    expect(state.agents.find((a) => a.provider === 'kimi')?.borrowsMissingBinary).toBe(false);
    expect(state.hasAgent).toBe(true);
    expect(state.complete).toBe(true);
  });

  it('is judged per backend — Grok borrows codex, not claude', () => {
    const state = credentialSetupState(
      status([
        connection('anthropic', { status: 'unavailable' }),
        connection('openai'),
        backend('kimi', 'anthropic', 'claude-code'),
        backend('grok', 'openai', 'codex'),
        connected('github', 'octocat'),
      ]),
    );
    const by = new Map(state.agents.map((a) => [a.provider, a]));
    expect(by.get('kimi')?.borrowsMissingBinary).toBe(true);
    expect(by.get('grok')?.borrowsMissingBinary).toBe(false);
    // One working backend is enough, exactly as one working vendor login is.
    expect(state.hasAgent).toBe(true);
  });

  /* The nudge branch this created. `agents.every(a => a.unavailable)` can never
     be true once kimi and grok exist, because their measured binary is `node`
     and `node` is never absent — so without the second branch the "nothing is
     installed" sentence would silently retire on every node. */
  it('still says nothing is installed when every remaining agent borrows a missing binary', () => {
    const state = credentialSetupState(
      status([
        connection('anthropic', { status: 'unavailable' }),
        connection('openai', { status: 'unavailable' }),
        backend('kimi', 'anthropic', 'claude-code'),
        backend('grok', 'openai', 'codex'),
        connected('github', 'octocat'),
      ]),
    );
    expect(state.hasAgent).toBe(false);
    expect(setupNudgeOf(state)).toBe('No agent tool is installed on this server.');
  });
});

describe('mayOfferSetupOnBoot — a link to one item is not interrupted (26 Dec 2026)', () => {
  const at = (pathname: string, hash = '') => ({ pathname, hash });
  it('lets the flow open itself on the plain app, with a mouse', () => {
    expect(mayOfferSetupOnBoot(at('/', ''), false)).toBe(true);
    expect(mayOfferSetupOnBoot(at('/', '#/s/sp1/home'), false)).toBe(true);
    expect(mayOfferSetupOnBoot(at('/', '#/s/sp1/settings/connectors'), false)).toBe(true);
  });
  it('keeps it shut when the tab was opened on an item, as a hash or as a path link', () => {
    expect(mayOfferSetupOnBoot(at('/', '#/s/sp1/e/01a2b16b-f284'), false)).toBe(false);
    expect(mayOfferSetupOnBoot(at('/', '#/e/01a2b16b-f284'), false)).toBe(false);
    expect(mayOfferSetupOnBoot(at('/s/sp1/e/01a2b16b-f284'), false)).toBe(false);
    expect(mayOfferSetupOnBoot(at('/e/01a2b16b-f284'), false)).toBe(false);
  });
  it('keeps it shut on a touch screen, also when a phone asks for the desktop site', () => {
    expect(mayOfferSetupOnBoot(at('/', ''), true)).toBe(false);
  });
});

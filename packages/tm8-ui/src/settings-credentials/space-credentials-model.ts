/**
 * The pure half of Settings → Space credentials (SC-5): every sentence and
 * every "may this viewer see this control" decision, kept out of the
 * component so each is testable without a DOM.
 *
 * NOTHING HERE EVER SEES A SECRET (I5). `validateSecret` is handed the draft
 * and answers a reason that never quotes it.
 */
import type {
  CredentialPolicySource,
  CredentialsLoginSessionFinishResult,
  CredentialsSpacePolicyView,
  CredentialsSpaceReadinessView,
  CredentialReadinessLaunchReason,
  CredentialSeedingProvider,
  SpaceCredentialProviderName,
  SpaceCredentialStoredProviderName,
  SpaceCredentialView,
} from '@tm8/contract';
import type { SpaceCredentialsViewer } from './space-port';

/** The LAUNCHABLE providers: the ones a policy, a node rung or a launch picker names. */
export const SPACE_CREDENTIAL_PROVIDERS: readonly SpaceCredentialProviderName[] = ['anthropic', 'openai', 'github'];

/**
 * Every provider this page stores and lists (server_only_space_credentials): the launchable ones plus
 * the SERVER-ONLY ones: `typesafe`, the Ask Jev key, and `gemini`, a decision
 * model of the voice rooms. A server-only key is pasted,
 * rekeyed and deleted here like any other, but no launch ever carries it, so
 * it has no policy row and no launch picker offers it.
 */
export const SPACE_STORED_PROVIDERS: readonly SpaceCredentialStoredProviderName[] = [...SPACE_CREDENTIAL_PROVIDERS, 'typesafe', 'gemini'];

export function isServerOnlyProvider(provider: SpaceCredentialStoredProviderName): provider is 'typesafe' | 'gemini' | 'mcp' | 'tool' | 'whatsapp' {
  // 400 (B1b-5): a bridge connection's space credential (`whatsapp`, shape
  // `connection`) is server-only too — no session ever receives it.
  return provider === 'typesafe' || provider === 'gemini' || provider === 'mcp' || provider === 'tool' || provider === 'whatsapp';
}

export const SPACE_PROVIDER_NAME: Record<SpaceCredentialStoredProviderName, string> = {
  anthropic: 'Claude (Anthropic)',
  openai: 'Codex (OpenAI)',
  github: 'GitHub',
  typesafe: 'TypeSafe (Ask Jev)',
  gemini: 'Gemini (decisions in voice rooms)',
  mcp: 'MCP connector',
  tool: 'Tool',
  whatsapp: 'WhatsApp number (bridges)',
};

/** What a pasted secret is called for each provider. */
export const SPACE_SECRET_NOUN: Record<SpaceCredentialStoredProviderName, string> = {
  anthropic: 'API key',
  openai: 'API key',
  github: 'token',
  typesafe: 'API key',
  gemini: 'API key',
  mcp: 'API key',
  tool: 'secret',
  whatsapp: 'linked number',
};

export const SOURCE_WORD: Record<CredentialPolicySource, string> = {
  member: 'Yours',
  space: 'Space',
  node: 'Node',
};

/** github takes a token; the model vendors and typesafe take an API key (the contract's rule). */
export function pasteShapeOf(provider: SpaceCredentialStoredProviderName): 'api_key' | 'token' {
  return provider === 'github' ? 'token' : 'api_key';
}

/** Rows the list draws, by provider. Revoked rows are gone for good; they never draw. */
export function groupByProvider(
  rows: readonly SpaceCredentialView[],
): Record<SpaceCredentialStoredProviderName, SpaceCredentialView[]> {
  const groups: Record<SpaceCredentialStoredProviderName, SpaceCredentialView[]> = { anthropic: [], openai: [], github: [], typesafe: [], gemini: [], mcp: [], tool: [], whatsapp: [] };
  for (const row of rows) {
    if (row.status === 'revoked') continue;
    groups[row.provider]?.push(row);
  }
  for (const provider of SPACE_STORED_PROVIDERS) {
    groups[provider].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.label.localeCompare(b.label));
  }
  return groups;
}

/**
 * Doc 13 §6b, VERBATIM. Drawn beside "Make private" on a shared server only:
 * a single-user node has nobody else to stop.
 */
export const SHARED_SERVER_WARNING =
  'Private stops other members from launching with this or opening its terminals. Agents on this server still run as one OS user, and anyone can message your agent.';

/** Is the viewer this row's owner? False for a space-owned row and on an old server. */
export function isOwner(row: SpaceCredentialView, viewer: SpaceCredentialsViewer | null): boolean {
  return !!viewer?.accountId && !!row.ownerAccountId && row.ownerAccountId === viewer.accountId;
}

/** A server from before doc 13 §7 sends no owner: the old D11 rule answers. */
function ownerKnown(row: SpaceCredentialView): boolean {
  return row.ownerAccountId !== undefined;
}

/**
 * Who edits, rotates and deletes — mirrors `can_manage` (998): an owned row
 * is its owner's alone; an ownerless one is a space admin's or its creator's.
 * Before §7 (no owner field): the creator and space admins (D11).
 */
export function canManage(row: SpaceCredentialView, viewer: SpaceCredentialsViewer | null): boolean {
  if (!viewer) return false;
  if (ownerKnown(row) && row.ownerAccountId) return isOwner(row, viewer);
  if (viewer.isSpaceAdmin) return true;
  return row.createdByAccountId !== null && viewer.accountId !== null && row.createdByAccountId === viewer.accountId;
}

/** `can_revoke`: a space admin deletes any credential, even one owned by someone else. */
export function canRevoke(row: SpaceCredentialView, viewer: SpaceCredentialsViewer | null): boolean {
  if (!viewer) return false;
  return viewer.isSpaceAdmin || canManage(row, viewer);
}

/** Visibility and space-default consent are the owner's alone. */
export function canSetVisibility(row: SpaceCredentialView, viewer: SpaceCredentialsViewer | null): boolean {
  return isOwner(row, viewer) && row.status !== 'revoked';
}

/**
 * "Claim as mine": an ownerless row its viewer created (a migrated or
 * pre-§7 row). A row created as space-owned is refused by the server with
 * its reason — the view does not say which of the two an ownerless row is.
 */
export function canClaim(row: SpaceCredentialView, viewer: SpaceCredentialsViewer | null): boolean {
  if (!viewer?.accountId || !ownerKnown(row) || row.ownerAccountId !== null) return false;
  return row.status !== 'revoked' && row.createdByAccountId === viewer.accountId;
}

/** 992: the owner shared this PRIVATE credential with the viewer. */
export function isSharedWithMe(row: SpaceCredentialView, viewer: SpaceCredentialsViewer | null): boolean {
  return row.sharedWithMe === true && !isOwner(row, viewer);
}

/**
 * "My default" is a pick among active credentials the viewer may launch on as
 * their own: those they own, and (992) those shared with them.
 */
export function canMyDefault(row: SpaceCredentialView, viewer: SpaceCredentialsViewer | null): boolean {
  return (isOwner(row, viewer) || isSharedWithMe(row, viewer)) && row.status === 'active';
}

/**
 * 992: "Share with member" — the owner, on their own PRIVATE active credential.
 * A public or space-owned one needs no share; SQL refuses pending/stale/revoked.
 */
export function canShare(row: SpaceCredentialView, viewer: SpaceCredentialsViewer | null): boolean {
  return isOwner(row, viewer) && row.visibility === 'private' && row.status === 'active';
}

/** 992: who it is shared with, and Revoke — its owner, or a space admin. */
export function canSeeShares(row: SpaceCredentialView, viewer: SpaceCredentialsViewer | null): boolean {
  if (!viewer || !row.ownerAccountId || row.visibility !== 'private' || row.status === 'revoked') return false;
  return isOwner(row, viewer) || viewer.isSpaceAdmin;
}

/** Usage: the owner; a space admin too for a public or space-owned row. */
export function canSeeUsage(row: SpaceCredentialView, viewer: SpaceCredentialsViewer | null): boolean {
  if (!viewer || !ownerKnown(row)) return false;
  if (isOwner(row, viewer)) return true;
  return viewer.isSpaceAdmin && (row.ownerAccountId === null || row.visibility !== 'private');
}

/** The owner line: you, another member, or the space. Empty on an old server. */
export function ownerLabel(row: SpaceCredentialView, viewer: SpaceCredentialsViewer | null): string | null {
  if (!ownerKnown(row)) return null;
  if (row.ownerAccountId === null) return 'the space';
  return isOwner(row, viewer) ? 'you' : 'another member';
}

/** The visibility badge word: private, public, or space-owned. */
export function visibilityWord(row: SpaceCredentialView): string | null {
  if (!ownerKnown(row)) return null;
  if (row.ownerAccountId === null) return 'space-owned';
  return row.visibility === 'private' ? 'private' : 'public';
}

/**
 * The creator line. The view carries an account id, not a name, and a member
 * summary carries no account id, so "who" is answered only as far as it is
 * known: you, someone else, or — creator gone (D12) — the space itself.
 */
export function creatorLabel(row: SpaceCredentialView, viewer: SpaceCredentialsViewer | null): string {
  if (row.createdByAccountId === null) return 'the space (its creator has left; admins manage it)';
  if (viewer?.accountId && row.createdByAccountId === viewer.accountId) return 'you';
  return 'another member';
}

/**
 * D6a: a provider with usable credentials and no default. Said wherever it is
 * true, not only right after the delete that caused it.
 */
export function noDefaultNotice(
  provider: SpaceCredentialStoredProviderName,
  rows: readonly SpaceCredentialView[],
): string | null {
  const usable = rows.filter((r) => r.status === 'active' || r.status === 'stale');
  if (usable.length === 0) return null;
  if (usable.some((r) => r.isDefault)) return null;
  if (isServerOnlyProvider(provider)) {
    return `${SPACE_PROVIDER_NAME[provider]} has no space default. ${provider === 'gemini' ? 'A voice room' : 'Ask Jev'} uses a member’s own default here; everyone else gets no space key until a default is set.`;
  }
  return `${SPACE_PROVIDER_NAME[provider]} has no space default. A launch on the space credential must name one until a default is set.`;
}

/** What to say right after a delete. Deleting the default promotes nothing (D6a). */
export function afterDeleteNotice(deleted: SpaceCredentialView, sessionsEnded: number): string {
  const ended = sessionsEnded > 0
    ? ` ${sessionsEnded} live session${sessionsEnded === 1 ? '' : 's'} using it ${sessionsEnded === 1 ? 'was' : 'were'} ended.`
    : '';
  if (deleted.isDefault) {
    return `Deleted “${deleted.label}”. It was the default, so ${SPACE_PROVIDER_NAME[deleted.provider]} now has NO default: nothing was promoted in its place.${ended}`;
  }
  return `Deleted “${deleted.label}”.${ended}`;
}

/**
 * A7: labels are unique per (space, provider), and a PENDING login row holds
 * its label until that login finishes or expires. Explains the clash, or null.
 */
export function labelTakenReason(
  provider: SpaceCredentialStoredProviderName,
  label: string,
  rows: readonly SpaceCredentialView[],
  exceptId?: string,
): string | null {
  const wanted = label.trim();
  if (!wanted) return null;
  const clash = rows.find((r) => r.provider === provider && r.label === wanted && r.status !== 'revoked' && r.id !== exceptId);
  if (!clash) return null;
  if (clash.status === 'pending') {
    return `“${wanted}” is taken: a login that has not finished is holding it. A pending login keeps its label until it completes or expires. Pick another label, or finish or close that login.`;
  }
  return `“${wanted}” is taken: another ${SPACE_PROVIDER_NAME[provider]} credential in this space already has that label.`;
}

export const SECRET_MIN = 8;
export const SECRET_MAX = 4096;

/** The contract's bounds, answered WITHOUT quoting the draft (I5). */
export function validateSecret(secret: string): string | null {
  if (secret.length === 0) return null;
  if (/\s/.test(secret)) return 'A key has no spaces or line breaks. Check that nothing else was pasted with it.';
  if (secret.length < SECRET_MIN) return `That is too short to be a key (at least ${SECRET_MIN} characters).`;
  if (secret.length > SECRET_MAX) return `That is too long to be a key (at most ${SECRET_MAX} characters).`;
  return null;
}

/**
 * How a failed call reads. `refused` is a 403 answered BEFORE any probe
 * (#681 D): it must never read as "the vendor said no" and never carries a
 * probe spinner. `rejected` and `unreachable` ARE probe answers.
 */
export type SpaceCredentialFailureKind = 'refused' | 'rejected' | 'unreachable' | 'invalid' | 'failed';

export interface SpaceCredentialFailure {
  kind: SpaceCredentialFailureKind;
  text: string;
}

export function failureOf(err: unknown): SpaceCredentialFailure {
  const code = (err as { code?: unknown })?.code;
  const details = (err as { details?: Record<string, unknown> })?.details;
  const reason = typeof details?.reason === 'string' ? details.reason : null;
  const message = err instanceof Error ? err.message : String(err);
  if (code === 'forbidden') return { kind: 'refused', text: `Refused: ${message}` };
  if (reason === 'credential_rejected') {
    return { kind: 'rejected', text: 'The vendor rejected this key, so nothing was stored.' };
  }
  if (reason === 'credential_probe_unreachable') {
    return { kind: 'unreachable', text: 'The vendor could not be reached to check the key, so nothing was stored. Try again.' };
  }
  if (code === 'invalid_input' || code === 'conflict') return { kind: 'invalid', text: message };
  return { kind: 'failed', text: message };
}

/**
 * A login onto a credential is already open (`login_open`). The server quotes
 * its `expiresAt` even when that moment has PASSED, so past means "expired:
 * close it", not "wait". The close is starting again onto `credentialId`: the
 * server reclaims an expired terminal for its creator or a space admin (N1).
 * An unexpired terminal someone else opened cannot be closed from here.
 */
export interface LoginOpenNotice {
  expired: boolean;
  expiresAt: string;
  /** The credential the open login is holding, when the refusal names it. */
  credentialId: string | null;
  text: string;
}

export function loginOpenNoticeOf(err: unknown, now: Date = new Date()): LoginOpenNotice | null {
  const details = (err as { details?: Record<string, unknown> })?.details;
  if (details?.reason !== 'login_open' || typeof details.expiresAt !== 'string') return null;
  const expiresAt = details.expiresAt;
  const credentialId = typeof details.credentialId === 'string' ? details.credentialId : null;
  const at = Date.parse(expiresAt);
  if (Number.isNaN(at)) return null;
  if (at < now.getTime()) {
    return {
      expired: true,
      expiresAt,
      credentialId,
      text: `An earlier login onto this credential expired at ${formatWhen(expiresAt)} but was never closed: close it by logging in again, which ends that terminal and opens a fresh one.`,
    };
  }
  return {
    expired: false,
    expiresAt,
    credentialId,
    text: `A login onto this credential is already open until ${formatWhen(expiresAt)}. Whoever opened it can finish it; after that time, you can log in again.`,
  };
}

/**
 * How a refused space-login start reads. `conflict` means two different
 * things, told apart ONLY by `details.reason`: a login already open on the
 * credential, or a label taken (A7). The code alone never picks the copy.
 */
export type SpaceLoginStartFailure =
  | { kind: 'login_open'; notice: LoginOpenNotice }
  | { kind: 'label_taken'; text: string }
  | { kind: 'failure'; failure: SpaceCredentialFailure };

export function spaceLoginStartFailureOf(
  err: unknown,
  provider: SpaceCredentialProviderName,
  rows: readonly SpaceCredentialView[],
  now: Date = new Date(),
): SpaceLoginStartFailure {
  const code = (err as { code?: unknown })?.code;
  const details = (err as { details?: Record<string, unknown> })?.details;
  const open = loginOpenNoticeOf(err, now);
  if (open) return { kind: 'login_open', notice: open };
  if (details?.reason === 'label_taken') {
    const label = typeof details.label === 'string' ? details.label : '';
    return {
      kind: 'label_taken',
      text: labelTakenReason(provider, label, rows)
        ?? `“${label}” is taken: another ${SPACE_PROVIDER_NAME[provider]} credential in this space, or a login that has not finished, already holds it. Pick another label.`,
    };
  }
  if (code === 'not_found') {
    return { kind: 'failure', failure: { kind: 'failed', text: 'That credential is no longer in this space. The list has been re-read.' } };
  }
  return { kind: 'failure', failure: failureOf(err) };
}

/**
 * What a finished space login achieved. Read from the credential row the
 * PROBED finish returned (I6), never from `connected` alone: a re-login that
 * failed leaves an active credential active, and a new login that failed
 * leaves its row pending until `pendingExpiresAt` sweeps it.
 */
export function spaceLoginOutcome(result: CredentialsLoginSessionFinishResult): string {
  const cred = result.spaceCredential;
  if (!cred) {
    return 'The login ended, but the server did not say which space credential it wrote. The list has been re-read.';
  }
  const name = `“${cred.label}”`;
  if (cred.status === 'active' && result.connected) {
    const as = cred.displayLogin ? ` as ${cred.displayLogin}` : '';
    return `Logged in${as}: ${name} is ready to launch with.${cred.isDefault ? ` It is the ${SPACE_PROVIDER_NAME[cred.provider]} default.` : ''}`;
  }
  if (cred.status === 'active') {
    return `That login did not complete, so ${name} keeps the login it already had.`;
  }
  if (cred.status === 'pending') {
    return `That login did not complete, so ${name} is still pending and launches cannot use it. Log in again, or delete it; an unfinished login is removed when it expires.`;
  }
  if (cred.status === 'stale') {
    return `${name} is stored, but its check failed, so launches may be refused. Log in again to replace it.`;
  }
  return `${name} is no longer usable. The list has been re-read.`;
}

/** The sources a provider's space policy allows. `null` policy means all three. */
export function allowedSourcesOf(
  policy: CredentialsSpacePolicyView | null,
  provider: SpaceCredentialProviderName,
): CredentialPolicySource[] {
  const entry = policy?.providers.find((p) => p.provider === provider);
  return entry?.allowedSources ?? ['member', 'space', 'node'];
}

/** The node admin's word on node fallback. `null`/absent means allowed. */
export function nodeAllowedOf(
  policy: { node: CredentialsSpacePolicyView['node'] } | null,
  provider: SpaceCredentialProviderName,
): boolean {
  return policy?.node.find((n) => n.provider === provider)?.allowNode !== false;
}

/**
 * Toggle one source in a provider's allowed set. All three on is stored as
 * `null` (no policy). An empty set is not a policy anyone can launch under,
 * so the last source cannot be switched off.
 */
export function toggleSource(
  current: readonly CredentialPolicySource[],
  source: CredentialPolicySource,
): CredentialPolicySource[] | null {
  const next = current.includes(source) ? current.filter((s) => s !== source) : [...current, source];
  const ordered = (['member', 'space', 'node'] as const).filter((s) => next.includes(s));
  if (ordered.length === 3) return null;
  return ordered;
}

/** A stable, locale-free rendering: tests and screenshots read the same thing. */
export function formatWhen(iso: string | null): string {
  if (!iso) return 'never';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

// -- readiness (credentials release 1, S7) -----------------------------------
//
// TWO thresholds, never one tick: a space can be ready to launch and still
// have nothing keeping pull requests and CI tracked. Each sentence names its
// threshold. In release 1 nothing refuses on either: a launch without a space
// credential still runs on the member or node rung and is recorded as legacy.

/** Where a member connects one — the words the launch picker points at. */
export const CONNECT_WHERE = 'Space settings → Credentials';

const LAUNCH_REASON_WORD: Record<CredentialReadinessLaunchReason, string> = {
  no_credential: 'no credential you can use',
  stale: 'its credential failed its last check. Log in again or replace the key',
  policy_excludes_space: 'this space’s policy does not allow space credentials',
};

function nameList(providers: readonly SpaceCredentialProviderName[]): string {
  const names = providers.map((p) => SPACE_PROVIDER_NAME[p]);
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The providers of `view` that are not ready to launch, narrowed to `only`
 * when given (the launch picker asks about the providers ITS launch uses).
 */
export function launchMissing(
  view: CredentialsSpaceReadinessView,
  only?: readonly SpaceCredentialProviderName[],
): SpaceCredentialProviderName[] {
  return view.canLaunch.missing.filter((p) => !only || only.includes(p));
}

/** The can-launch sentence, shared by Space → Credentials and the launch picker. */
export function canLaunchSentence(
  view: CredentialsSpaceReadinessView,
  only?: readonly SpaceCredentialProviderName[],
): string {
  const missing = launchMissing(view, only);
  if (missing.length === 0) {
    return only
      ? 'Ready to launch: this space has a credential your launch will use for each provider it needs.'
      : 'Ready to launch: every provider has a credential in this space that your launches will use.';
  }
  return `Not ready to launch with ${nameList(missing)}: connect a credential in this space under ${CONNECT_WHERE}. `
    + 'Until then a launch still runs on your own or the node’s credential, and is recorded as legacy.';
}

/**
 * The can-launch sentence as Space → Credentials says it: the same answer as
 * `canLaunchSentence`, without the pointer to this very page.
 */
export function launchReadinessSentence(view: CredentialsSpaceReadinessView): string {
  const missing = launchMissing(view);
  if (missing.length === 0) return 'Ready. Each provider has a credential here that your sessions will use.';
  return `Not ready with ${nameList(missing)}. Until one is connected, a session uses your own login or the server’s.`;
}

/** The can-poll sentence. A member's own GitHub credential never makes this green. */
export function canPollSentence(view: CredentialsSpaceReadinessView): string {
  if (view.canPoll.ready) {
    return 'Ready. This space’s own GitHub credential keeps pull requests and CI up to date.';
  }
  const why = view.canPoll.reason === 'stale'
    ? 'this space’s own GitHub credential failed its last check'
    : 'this space has no GitHub credential of its own that every member shares';
  return `Not ready: ${why}. A member’s private GitHub credential lets that member launch, but does not keep tracking alive.`;
}

/** One provider's can-launch reason, or null when it is ready. */
export function launchReasonWord(view: CredentialsSpaceReadinessView, provider: SpaceCredentialProviderName): string | null {
  const reason = view.canLaunch.providers[provider]?.reason ?? null;
  return reason ? LAUNCH_REASON_WORD[reason] : null;
}

// -- seeding (credentials release 1, S7b) ------------------------------------
//
// The release-2 gate is per provider the space USES (spec §8.3, S9), and it is
// the space's answer, not the viewer's: a member's private credential seeds
// that member only. Used = named by an agent session in the last 30 days, or
// GitHub for tracking when a project is on github.com.

const SEEDING_REASON_WORD: Record<NonNullable<CredentialSeedingProvider['reason']>, string> = {
  no_credential: 'no credential in this space',
  no_default: 'no space default, so only its owner can launch with the credential',
  stale: 'its credential failed its last check. Log in again or replace the key',
  policy_excludes_space: 'this space’s policy does not allow space credentials',
  no_space_owned_credential: 'no GitHub credential this space owns, for tracking',
};

/** One used provider's seeding reason, or null when it is seeded. */
export function seedingReasonWord(view: CredentialsSpaceReadinessView, provider: SpaceCredentialProviderName): string | null {
  const reason = view.seeding.providers[provider]?.reason ?? null;
  return reason ? SEEDING_REASON_WORD[reason] : null;
}

/** What a used provider is used for, in words. */
export function seedingUseWord(view: CredentialsSpaceReadinessView, provider: SpaceCredentialProviderName): string {
  const needs = view.seeding.providers[provider]?.needs ?? [];
  if (needs.includes('launch') && needs.includes('poll')) return 'launches and tracking';
  return needs.includes('poll') ? 'tracking pull requests and CI' : 'launches';
}

/**
 * The seeding sentence: which providers this space uses, and whether each has
 * a credential that belongs to the space. Said without the release's name:
 * what a member needs to know is that personal and server logins will stop
 * covering this space, and which provider still needs a space credential.
 */
export function seedingSentence(view: CredentialsSpaceReadinessView): string {
  const s = view.seeding;
  if (s.state === 'idle') {
    return `No agent session ran in this space in the last ${s.window}, so nothing is needed yet.`;
  }
  if (s.usedProviders.length === 0) {
    return `Sessions in this space in the last ${s.window} used no provider, so nothing is needed.`;
  }
  const uses = `This space uses ${nameList(s.usedProviders)}`;
  if (s.state === 'green') return `${uses}, and each one has a space credential.`;
  return `${uses}. Still needed: ${nameList(s.missing)}. A later version stops using personal and server logins for this space, so connect a space credential first.`;
}

/**
 * Settings → Space credentials (SC-5). The credentials this SPACE owns, which
 * every member may launch with (D3), grouped by provider.
 *
 * WHO SEES WHICH CONTROL:
 * - Any member adds a key (D1).
 * - Rename, replace key, set default and delete are drawn only for the
 *   credential's creator and space admins (D11). Everyone else is told why.
 * - The source policy (D5) is drawn for everyone, and is switchable only by a
 *   space admin.
 * The server enforces every one of these again; a refusal it answers anyway is
 * shown as a refusal (#681 D), never as a vendor verdict and never behind a
 * probe spinner.
 *
 * SECRETS (I5): a key is typed into a password field, sent once, and the field
 * is emptied on success — and on failure too, so a rejected key does not sit
 * in the page waiting to be re-sent. Nothing here renders a secret; the list
 * carries at most `keyHint`, the last four characters.
 *
 * ADD BY LOGIN (SC-4, Claude and Codex only): any member names a label and a
 * login terminal opens (the member Connect terminal); the label is held by a
 * pending row until the login finishes or expires (A7). "Log in again" is the
 * creator's or an admin's re-login onto a login credential. The result is read
 * from the credential row the probed finish returns (I6).
 *
 * CLOSING AN EXPIRED LOGIN (N1) is "Log in again": starting onto that
 * credential, which the server turns into kill-then-stamp-failed before it
 * opens the new terminal. It is never a finish-as-success and never a delete.
 * Abandoning a pending login is Delete, which stays on the row.
 *
 * THE PAGE AT A GLANCE (settings clarity pass). One readiness card says in
 * plain words what works and what is missing, with one button per missing
 * thing. Each provider is a card: its state, its credentials, the action a
 * credential most often needs (log in again, replace the key, make default)
 * beside it, and everything rarer under that row's "More". No control was
 * removed and no rule about who may do what was moved: every button keeps the
 * condition and the accessible name it had.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type {
  CredentialPolicySource,
  CredentialsSpaceCreateInput,
  CredentialsSpacePolicyView,
  CredentialsSpaceReadinessView,
  CredentialsSpaceUsageView,
  SpaceCredentialProviderName,
  SpaceCredentialStoredProviderName,
  SpaceCredentialView,
  SpaceCredentialShareView,
} from '@tm8/contract';
import { SectionAbsent, SectionFrame } from '../settings-space';
import type { SpaceCredentialsPort, SpaceCredentialsViewer, SpaceLoginProvider, SpaceLoginTarget, SpaceShareCandidate } from './space-port';
import {
  SHARED_SERVER_WARNING,
  SOURCE_WORD,
  SPACE_STORED_PROVIDERS,
  isServerOnlyProvider,
  SPACE_PROVIDER_NAME,
  SPACE_SECRET_NOUN,
  afterDeleteNotice,
  allowedSourcesOf,
  canClaim,
  launchReadinessSentence,
  canPollSentence,
  seedingReasonWord,
  seedingSentence,
  seedingUseWord,
  launchReasonWord,
  canManage,
  canMyDefault,
  canRevoke,
  canSeeShares,
  canSeeUsage,
  canSetVisibility,
  canShare,
  isSharedWithMe,
  creatorLabel,
  ownerLabel,
  visibilityWord,
  failureOf,
  formatWhen,
  groupByProvider,
  labelTakenReason,
  nodeAllowedOf,
  noDefaultNotice,
  pasteShapeOf,
  toggleSource,
  spaceLoginOutcome,
  spaceLoginStartFailureOf,
  validateSecret,
  type SpaceCredentialFailure,
  type SpaceLoginStartFailure,
} from './space-credentials-model';
import { LoginTerminalPanel, type PendingLogin } from './CredentialsProviderBlock';
import './credentials.css';
import './space-credentials.css';

export interface SpaceCredentialsSectionProps {
  port: SpaceCredentialsPort;
  heading?: string;
  /** Same-origin route prefix for the node that hosts a login terminal. */
  serverBaseUrl?: string;
  /**
   * Opens a credential's own panel (task 01a0e24d): per-item verbs live
   * there; this screen keeps create, add and policy. Absent, no row offers it.
   */
  onOpen?: (credentialId: string) => void;
  /**
   * The phone's arrangement (mockup 01a14cc4, tagged "status"): readiness and
   * each credential's state, with no add, login, share, policy or per-row
   * verb. Those are desktop work, and the section says so.
   */
  statusOnly?: boolean;
}

function isLoginProvider(provider: SpaceCredentialStoredProviderName): provider is SpaceLoginProvider {
  return provider === 'anthropic' || provider === 'openai';
}

export function SpaceCredentialsSection({ port, heading = 'Space credentials', serverBaseUrl, onOpen, statusOnly = false }: SpaceCredentialsSectionProps) {
  const [viewer, setViewer] = useState<SpaceCredentialsViewer | null>(null);
  const [rows, setRows] = useState<SpaceCredentialView[] | null>(null);
  const [policy, setPolicy] = useState<CredentialsSpacePolicyView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // S7. Read on its own: an unreadable readiness says so and never hides the list.
  const [readiness, setReadiness] = useState<CredentialsSpaceReadinessView | null>(null);
  const [readinessError, setReadinessError] = useState<string | null>(null);

  const readReadiness = useCallback(async () => {
    try {
      setReadiness(await port.readiness());
      setReadinessError(null);
    } catch (err: unknown) {
      setReadinessError(failureOf(err).text);
    }
  }, [port]);

  const reload = useCallback(async () => {
    const [nextRows, nextPolicy] = await Promise.all([port.list(), port.policy()]);
    setRows(nextRows);
    setPolicy(nextPolicy);
    await readReadiness();
  }, [port, readReadiness]);

  useEffect(() => {
    let live = true;
    // The viewer read may fail on its own; the list still draws, with no
    // management controls (a null viewer manages nothing).
    void port.viewer().then((v) => { if (live) setViewer(v); }, () => {});
    void port.readiness().then(
      (view) => { if (live) { setReadiness(view); setReadinessError(null); } },
      (err: unknown) => { if (live) setReadinessError(failureOf(err).text); },
    );
    void Promise.all([port.list(), port.policy()]).then(
      ([nextRows, nextPolicy]) => {
        if (!live) return;
        setRows(nextRows);
        setPolicy(nextPolicy);
        setLoadError(null);
      },
      (err: unknown) => { if (live) setLoadError(failureOf(err).text); },
    );
    return () => { live = false; };
  }, [port]);

  if (loadError) {
    return (
      <SectionFrame title={heading}>
        <SectionAbsent head="Space credentials could not be read." why={loadError} testId="space-cred-load-error" />
      </SectionFrame>
    );
  }

  const groups = groupByProvider(rows ?? []);

  if (statusOnly) {
    return (
      <SectionFrame title={heading}>
        <div className="set-spc set-spc--space set-spc--status" data-testid="space-credentials" data-status-only="true">
          <p className="set-spc__lede">
            A session uses your own credential first, then this space&apos;s, then the server&apos;s.
            This is status only on a phone. Add keys, log in, share and set rules on desktop.
          </p>
          <ReadinessPanel readiness={readiness} error={readinessError} statusOnly />
          {rows === null ? <p className="set-spc__muted">Reading…</p> : null}
          {rows !== null
            ? SPACE_STORED_PROVIDERS.map((provider) => (
                <section key={provider} className="set-spc__group" data-testid={`space-cred-group-${provider}`} aria-label={SPACE_PROVIDER_NAME[provider]}>
                  <h4 className="set-spc__group-title">{SPACE_PROVIDER_NAME[provider]}</h4>
                  {groups[provider].length === 0 ? (
                    <p className="set-spc__muted" data-testid={`space-cred-empty-${provider}`}>
                      No {SPACE_PROVIDER_NAME[provider]} credential in this space yet.
                    </p>
                  ) : (
                    <ul className="set-spc__list">
                      {groups[provider].map((row) => <CredentialStatusRow key={row.id} row={row} viewer={viewer} />)}
                    </ul>
                  )}
                </section>
              ))
            : null}
        </div>
      </SectionFrame>
    );
  }

  return (
    <SectionFrame title={heading}>
      <div className="set-spc set-spc--space" data-testid="space-credentials">
        <p className="set-spc__lede">
          The keys and logins agent sessions in this space run on. Every member can use a public
          one. A private one is only for its owner. A session uses your own credential first, then
          this space&apos;s default, then the server&apos;s.
        </p>
        {notice ? (
          <div className="cred-notice set-spc__notice" role="status" data-testid="space-cred-notice">
            <span className="cred-notice__head">{notice}</span>
          </div>
        ) : null}
        <ReadinessPanel readiness={readiness} error={readinessError} />
        {rows === null ? <p className="set-spc__muted">Reading…</p> : null}
        {rows !== null
          ? SPACE_STORED_PROVIDERS.map((provider) => (
              <ProviderGroup
                key={provider}
                onOpen={onOpen}
                provider={provider}
                rows={groups[provider]}
                allRows={rows}
                viewer={viewer}
                policy={policy}
                port={port}
                serverBaseUrl={serverBaseUrl}
                onChanged={async (message) => {
                  setNotice(message ?? null);
                  await reload().catch((err: unknown) => setLoadError(failureOf(err).text));
                }}
                onPolicy={(next) => setPolicy(next)}
              />
            ))
          : null}
      </div>
    </SectionFrame>
  );
}

/**
 * S7 readiness: two thresholds, each with its own sentence, plus S7b's seeding
 * block — the release-2 gate over the providers THIS SPACE uses (a space
 * answer, not the viewer's). The connect action
 * takes the member to that provider's group, where adding a key or logging in
 * lives. Nothing here disables anything.
 */
function ReadinessPanel({ readiness, error, statusOnly = false }: { readiness: CredentialsSpaceReadinessView | null; error: string | null; statusOnly?: boolean }) {
  if (error) {
    return (
      <div className="set-spc__readiness" data-testid="space-cred-readiness-error" role="status">
        Readiness could not be read: {error}
      </div>
    );
  }
  if (!readiness) return null;
  const goTo = (provider: SpaceCredentialProviderName) => {
    const group = document.getElementById(`space-cred-group-${provider}`);
    group?.scrollIntoView?.({ block: 'start' });
    group?.focus();
  };
  /* Status only: the connect jump lands on add/login controls that are not drawn.
     One button per provider: the same provider missing from two checks shows its button once. */
  const shown = new Set<SpaceCredentialProviderName>();
  const connect = (provider: SpaceCredentialProviderName, testId = `space-cred-readiness-connect-${provider}`) => statusOnly || shown.has(provider) ? null : (shown.add(provider),
    <button
      type="button"
      className="set-spc__readiness-connect"
      data-testid={testId}
      onClick={() => goTo(provider)}
    >
      Connect {SPACE_PROVIDER_NAME[provider]}
    </button>
  );
  const launchOk = readiness.canLaunch.ready;
  const pollOk = readiness.canPoll.ready;
  const sharedOk = readiness.seeding.state !== 'red';
  const open = [launchOk, pollOk, sharedOk].filter((ok) => !ok).length;
  const word = (ok: boolean) => (
    <span className={`set-spc__check-state ${ok ? 'is-ready' : 'is-missing'}`}>{ok ? 'Ready' : 'Needs attention'}</span>
  );
  return (
    <div className="set-spc__readiness" data-testid="space-cred-readiness">
      <p className="set-spc__ready-head" data-testid="space-cred-readiness-summary" data-open={open}>
        {open === 0 ? 'Everything is set up' : open === 1 ? '1 thing needs attention' : `${open} things need attention`}
      </p>
      <ul className="set-spc__checks">
        <li
          className={`set-spc__threshold ${launchOk ? 'is-ready' : 'is-missing'}`}
          data-testid="space-cred-readiness-launch"
          data-ready={launchOk ? 'true' : 'false'}
        >
          <p className="set-spc__threshold-head">Start agent sessions {word(launchOk)}</p>
          <p className="set-spc__threshold-text">{launchReadinessSentence(readiness)}</p>
          {readiness.canLaunch.missing.length > 0 ? (
            <ul className="set-spc__threshold-missing">
              {readiness.canLaunch.missing.map((provider) => (
                <li key={provider} data-testid={`space-cred-readiness-missing-launch-${provider}`}>
                  <span>{SPACE_PROVIDER_NAME[provider]}: {launchReasonWord(readiness, provider)}</span> {connect(provider)}
                </li>
              ))}
            </ul>
          ) : null}
        </li>
        <li
          className={`set-spc__threshold ${pollOk ? 'is-ready' : 'is-missing'}`}
          data-testid="space-cred-readiness-poll"
          data-ready={pollOk ? 'true' : 'false'}
        >
          <p className="set-spc__threshold-head">Track pull requests and CI {word(pollOk)}</p>
          <p className="set-spc__threshold-text">{canPollSentence(readiness)}</p>
          {readiness.canPoll.missing.length > 0 ? (
            <ul className="set-spc__threshold-missing">
              {readiness.canPoll.missing.map((provider) => (
                <li key={provider} data-testid={`space-cred-readiness-missing-poll-${provider}`}>
                  <span>{SPACE_PROVIDER_NAME[provider]}: needs a credential this space owns, shared with every member</span> {connect(provider)}
                </li>
              ))}
            </ul>
          ) : null}
        </li>
        <li
          className={`set-spc__threshold ${sharedOk ? 'is-ready' : 'is-missing'}`}
          data-testid="space-cred-readiness-seeding"
          data-state={readiness.seeding.state}
        >
          <p className="set-spc__threshold-head">Space credentials for what this space uses {word(sharedOk)}</p>
          <p className="set-spc__threshold-text">{seedingSentence(readiness)}</p>
          {readiness.seeding.state !== 'idle' && readiness.seeding.usedProviders.length > 0 ? (
            <ul className="set-spc__threshold-missing">
              {readiness.seeding.usedProviders.map((provider) => (
                <li
                  key={provider}
                  data-testid={`space-cred-readiness-seeding-${provider}`}
                  data-ready={readiness.seeding.providers[provider]?.ready ? 'true' : 'false'}
                >
                  <span>
                    {SPACE_PROVIDER_NAME[provider]} (used for {seedingUseWord(readiness, provider)}):{' '}
                    {seedingReasonWord(readiness, provider) ?? 'ready'}
                  </span>
                  {readiness.seeding.providers[provider]?.ready ? null : <> {connect(provider, `space-cred-readiness-seeding-connect-${provider}`)}</>}
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      </ul>
    </div>
  );
}

/**
 * A row's rarer actions, behind one "More". A native disclosure: the summary
 * is focusable and toggles on Enter and Space, and every action inside is a
 * real button in tab order. It closes on Escape (focus back on "More"), on a
 * press outside, and once an action inside is chosen.
 */
function RowMenu({ label, testId, children }: { label: string; testId: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (event: Event) => {
      const el = ref.current;
      if (el?.open && event.target instanceof Node && !el.contains(event.target)) el.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      const el = ref.current;
      if (event.key !== 'Escape' || !el?.open) return;
      el.open = false;
      el.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, []);
  return (
    <details className="set-spc__menu" ref={ref} data-testid={testId}>
      <summary className="cred-action set-spc__menu-button" aria-label={`More actions for ${label}`}>More</summary>
      <div
        className="set-spc__menu-items"
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest('button') && ref.current) ref.current.open = false;
        }}
      >
        {children}
      </div>
    </details>
  );
}

function ProviderGroup({
  provider,
  rows,
  allRows,
  viewer,
  policy,
  port,
  serverBaseUrl,
  onChanged,
  onPolicy,
  onOpen,
}: {
  onOpen?: (credentialId: string) => void;
  provider: SpaceCredentialStoredProviderName;
  rows: SpaceCredentialView[];
  allRows: SpaceCredentialView[];
  viewer: SpaceCredentialsViewer | null;
  policy: CredentialsSpacePolicyView | null;
  port: SpaceCredentialsPort;
  serverBaseUrl?: string;
  onChanged(message?: string): Promise<void>;
  onPolicy(next: CredentialsSpacePolicyView): void;
}) {
  const name = SPACE_PROVIDER_NAME[provider];
  const missingDefault = noDefaultNotice(provider, rows);
  const [login, setLogin] = useState<OpenSpaceLogin | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginFailure, setLoginFailure] = useState<SpaceLoginStartFailure | null>(null);
  // The view carries no "my default": it is known here from the set/clear answer.
  const [myDefault, setMyDefaultId] = useState<string | null>(null);

  // A login whose credential has left the list (deleted here, or by anyone)
  // has no row left to finish onto: close its panel instead of holding the
  // group's controls busy until a reload. `seen` waits for the reload that
  // first shows a NEW label's pending row, so that gap does not count as gone.
  useEffect(() => {
    if (!login?.credentialId) return;
    const present = allRows.some((r) => r.id === login.credentialId && r.status !== 'revoked');
    if (present && !login.seen) setLogin({ ...login, seen: true });
    else if (!present && login.seen) setLogin(null);
  }, [allRows, login]);

  /** Resolves to the refusal, or null once the terminal is open. */
  async function startLogin(target: SpaceLoginTarget, opts: { asPrivate?: boolean } = {}): Promise<SpaceLoginStartFailure | null> {
    if (!isLoginProvider(provider)) return null;
    setLoginBusy(true);
    setLoginFailure(null);
    try {
      const started = await port.startLogin(provider, target);
      // "Add to this space as private" for a login (doc 13 §7): a FRESH
      // sign-in — no login file is ever copied. The pending row is claimed
      // and made private BEFORE the terminal is shown, so nobody else can
      // launch on it or open its terminal once it is signed in. The server
      // login PTY already runs from login.start, so EVERY throw from here
      // to setLogin lands in the one catch below, which deletes the pending
      // row (terminating that PTY) instead of leaving it live until the TTL
      // sweep.
      const pendingId = started.spaceCredential?.id ?? null;
      let label = target.label ?? '';
      try {
        label = started.spaceCredential?.label ?? target.label ?? allRows.find((r) => r.id === target.credentialId)?.label ?? '';
        if (opts.asPrivate) {
          if (!pendingId) throw new Error('the server did not name the pending credential');
          await port.claim(pendingId);
          await port.setVisibility(pendingId, 'private');
        }
      } catch (err) {
        if (!opts.asPrivate) throw err;
        const why = failureOf(err);
        let removed = false;
        if (pendingId) {
          try {
            await port.remove(pendingId);
            removed = true;
          } catch {
            // The pending row stays; the text below says to delete it.
          }
        }
        setLoginFailure({
          kind: 'failure',
          failure: {
            kind: why.kind,
            text: removed
              ? `The login for “${label}” was not opened: it could not be made private. ${why.text} Nothing was signed in, and the pending “${label}” was deleted.`
              : `The login for “${label}” was not opened: it could not be made private. ${why.text} Nothing was signed in; delete the pending “${label}” to free its label.`,
          },
        });
        await onChanged();
        return { kind: 'failure', failure: why };
      }
      setLogin({
        provider,
        workSessionId: started.workSessionId,
        expiresAt: started.expiresAt,
        command: started.command,
        credentialId: started.spaceCredential?.id ?? target.credentialId ?? null,
        seen: false,
        lede: opts.asPrivate
          ? `Logging in for your new private credential “${label}”. Only you can launch with it or open its terminals. Follow the terminal prompts, then press “I’ve finished signing in”.`
          : target.credentialId
          ? `Logging in again onto the space credential “${label}”. Follow the terminal prompts, then press “I’ve finished signing in”. Until it completes, “${label}” keeps the login it had.`
          : `Logging in for the new space credential “${label}”. It belongs to the space, not your account. Follow the terminal prompts, then press “I’ve finished signing in”.`,
      });
      // A new label is now a pending row holding that label (A7): show it.
      if (!target.credentialId) await onChanged();
      return null;
    } catch (err) {
      const failure = spaceLoginStartFailureOf(err, provider, allRows);
      // A taken label is the add form's field error: the form draws it there.
      if (failure.kind !== 'label_taken') setLoginFailure(failure);
      if ((err as { code?: unknown })?.code === 'not_found') await onChanged();
      return failure;
    } finally {
      setLoginBusy(false);
    }
  }

  async function finishLogin(open: PendingLogin) {
    setLoginBusy(true);
    try {
      const result = await port.finishLogin(open.workSessionId);
      setLogin(null);
      await onChanged(spaceLoginOutcome(result));
    } catch (err) {
      // not_found: the server holds no login session for it any more (a
      // restart, another node): nothing is left to finish, so close the panel.
      if ((err as { code?: unknown })?.code === 'not_found') {
        setLogin(null);
        setLoginFailure({ kind: 'failure', failure: { kind: 'failed', text: 'That login is no longer open on the server, so there is nothing to finish. Log in again to start a fresh one.' } });
      } else {
        setLoginFailure({ kind: 'failure', failure: failureOf(err) });
      }
    } finally {
      setLoginBusy(false);
    }
  }

  const loginControls = isLoginProvider(provider)
    ? { busy: loginBusy || login !== null, start: startLogin }
    : null;
  // One word for the provider: a credential that works, one that needs a fix, or none.
  const groupState = rows.length === 0 ? 'none' : rows.some((r) => r.status === 'active') ? 'ok' : 'warn';
  return (
    <section className="set-spc__group" id={`space-cred-group-${provider}`} data-testid={`space-cred-group-${provider}`} aria-label={name} tabIndex={-1}>
      <div className="set-spc__group-head">
        <h4 className="set-spc__group-title">{name}</h4>
        <span className={`set-spc__state set-spc__state--${groupState}`} data-testid={`space-cred-state-${provider}`}>
          {groupState === 'ok' ? 'Connected' : groupState === 'warn' ? 'Needs attention' : 'Not connected'}
        </span>
      </div>
      {missingDefault ? (
        <p className="set-spc__warn" data-testid={`space-cred-no-default-${provider}`}>{missingDefault}</p>
      ) : null}
      {rows.length === 0 ? (
        <p className="set-spc__muted" data-testid={`space-cred-empty-${provider}`}>
          No {name} credential in this space yet. Add one below.
        </p>
      ) : (
        <ul className="set-spc__list">
          {rows.map((row) => (
            <CredentialRow key={row.id} row={row} allRows={allRows} viewer={viewer} port={port} onChanged={onChanged} login={loginControls}
              myDefault={myDefault === row.id} onMyDefault={setMyDefaultId} onOpen={onOpen} />
          ))}
        </ul>
      )}
      <AddByKey provider={provider} rows={allRows} viewer={viewer} port={port} onChanged={onChanged} login={loginControls} />
      {loginFailure ? (
        <LoginStartFailure failure={loginFailure} provider={provider} allRows={allRows} viewer={viewer} login={loginControls} />
      ) : null}
      {login ? (
        <LoginTerminalPanel
          login={login}
          lede={login.lede}
          serverBaseUrl={serverBaseUrl}
          busy={loginBusy}
          onFinish={() => void finishLogin(login)}
        />
      ) : null}
      {isServerOnlyProvider(provider) ? (
        // No policy row: a server-only key never reaches a launch, so there is
        // no launch rung for a policy to allow or refuse.
        <p className="set-spc__muted" data-testid={`space-cred-server-only-${provider}`}>
          {provider === 'gemini' ? (
            <>
              The key for Gemini Decision 2. It stays on the server: no session ever receives it. While tm8 listens in a
              voice room that uses it, Google gets each sentence as text with a few before it, and the names of open tasks,
              members and teammates. Use a key from a Google project with billing: on the free tier Google may use what is
              sent to improve its products, and people may read it.
            </>
          ) : (
            <>
              Ask Jev&apos;s key, and the decision model of the voice rooms. It stays on the server: no session ever receives
              it. It uses your own default here first, then the space&apos;s default.
            </>
          )}
        </p>
      ) : (
        <PolicyRow provider={provider} policy={policy} viewer={viewer} port={port} onPolicy={onPolicy} />
      )}
    </section>
  );
}

/** One credential's state and nothing to act on: the phone's status row. */
function CredentialStatusRow({ row, viewer }: { row: SpaceCredentialView; viewer: SpaceCredentialsViewer | null }) {
  const statusWord = row.status === 'stale' ? 'failed its last check' : row.status === 'pending' ? 'login not finished' : 'active';
  const visibility = visibilityWord(row);
  const sharedWithMe = isSharedWithMe(row, viewer);
  return (
    <li className={`set-spc__row set-spc__row--${row.status}`} data-testid={`space-cred-row-${row.id}`}>
      <div className="set-spc__row-head">
        <span className="set-spc__label">{row.label}</span>
        {row.isDefault ? <span className="set-spc__badge set-spc__badge--default">default</span> : null}
        {visibility ? <span className={`set-spc__badge set-spc__badge--${visibility}`}>{visibility}</span> : null}
        {sharedWithMe ? <span className="set-spc__badge set-spc__badge--shared">shared with you</span> : null}
        <span className={`set-spc__badge set-spc__badge--${row.status}`}>{statusWord}</span>
      </div>
      <div className="set-spc__meta">
        <span>{row.shape === 'login' ? 'login' : row.shape === 'token' ? 'token' : 'API key'}</span>
        {row.keyHint ? <span>ends …{row.keyHint}</span> : null}
        <span>last used {formatWhen(row.lastUsedAt)}</span>
      </div>
    </li>
  );
}

function CredentialRow({
  row,
  allRows,
  viewer,
  port,
  onChanged,
  login,
  myDefault,
  onMyDefault,
  onOpen,
}: {
  onOpen?: (credentialId: string) => void;
  row: SpaceCredentialView;
  allRows: SpaceCredentialView[];
  viewer: SpaceCredentialsViewer | null;
  port: SpaceCredentialsPort;
  onChanged(message?: string): Promise<void>;
  login: LoginControls | null;
  /** This row is the viewer's own default for its provider, as last set here. */
  myDefault: boolean;
  onMyDefault(credentialId: string | null): void;
}) {
  const manage = canManage(row, viewer);
  const revoke = canRevoke(row, viewer);
  const owner = canSetVisibility(row, viewer);
  const claimable = canClaim(row, viewer);
  const mine = canMyDefault(row, viewer);
  const usageAllowed = canSeeUsage(row, viewer);
  const sharesVisible = canSeeShares(row, viewer);
  const sharedWithMe = isSharedWithMe(row, viewer);
  const [sharesOpen, setSharesOpen] = useState(false);
  const [mode, setMode] = useState<'idle' | 'rename' | 'rekey' | 'confirm-delete' | 'confirm-private' | 'confirm-public'>('idle');
  const [usage, setUsage] = useState<CredentialsSpaceUsageView | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<null | 'probe' | 'plain'>(null);
  const [failure, setFailure] = useState<SpaceCredentialFailure | null>(null);

  async function run(kind: 'probe' | 'plain', act: () => Promise<string | undefined>) {
    setBusy(kind);
    setFailure(null);
    try {
      const message = await act();
      setDraft('');
      setMode('idle');
      await onChanged(message);
    } catch (err) {
      setFailure(failureOf(err));
    } finally {
      // A secret draft is emptied on EVERY outcome (I5); a label draft is kept
      // on failure so the member can correct it.
      if (kind === 'probe') setDraft('');
      setBusy(null);
    }
  }

  const renameClash = mode === 'rename' ? labelTakenReason(row.provider, draft, allRows, row.id) : null;
  const secretProblem = mode === 'rekey' ? validateSecret(draft) : null;
  const pasted = row.shape !== 'login';
  const statusWord = row.status === 'stale' ? 'failed its last check' : row.status === 'pending' ? 'login not finished' : 'active';
  const visibility = visibilityWord(row);
  const ownedBy = ownerLabel(row, viewer);

  async function toggleUsage() {
    if (usage) { setUsage(null); return; }
    setBusy('plain');
    setFailure(null);
    try {
      setUsage(await port.usage(row.id));
    } catch (err) {
      setFailure(failureOf(err));
    } finally {
      setBusy(null);
    }
  }

  const needsFix = row.status === 'stale' || row.status === 'pending';
  const hasMenu = manage || revoke || owner || claimable || mine || myDefault || usageAllowed || sharesVisible;
  return (
    <li className={`set-spc__row set-spc__row--${row.status}`} data-testid={`space-cred-row-${row.id}`}>
      <div className="set-spc__row-main">
        <div className="set-spc__row-text">
          <div className="set-spc__row-head">
            <span className="set-spc__label">{row.label}</span>
            {row.isDefault ? <span className="set-spc__badge set-spc__badge--default">default</span> : null}
            {myDefault ? <span className="set-spc__badge set-spc__badge--default" data-testid={`space-cred-my-default-${row.id}`}>my default</span> : null}
            {visibility ? (
              <span className={`set-spc__badge set-spc__badge--${visibility}`} data-testid={`space-cred-visibility-${row.id}`}>{visibility}</span>
            ) : null}
            {sharedWithMe ? (
              <span className="set-spc__badge set-spc__badge--shared" data-testid={`space-cred-shared-with-me-${row.id}`}>shared with you</span>
            ) : null}
            <span className={`set-spc__badge set-spc__badge--${row.status}`}>{statusWord}</span>
          </div>
          <div className="set-spc__meta">
            <span>{row.shape === 'login' ? 'login' : row.shape === 'token' ? 'token' : 'API key'}</span>
            {row.keyHint ? <span data-testid={`space-cred-hint-${row.id}`}>ends …{row.keyHint}</span> : null}
            {row.displayLogin ? <span>as {row.displayLogin}</span> : null}
            {ownedBy ? <span data-testid={`space-cred-owner-${row.id}`}>owned by {ownedBy}</span> : null}
            <span>added by {creatorLabel(row, viewer)}</span>
            <span>last used {formatWhen(row.lastUsedAt)}</span>
          </div>
        </div>

        <div className="cred-card__actions set-spc__row-actions">
          {onOpen ? (
            <button type="button" className="cred-action" data-testid={`space-cred-open-${row.id}`}
              aria-label={`Open ${row.label}`} onClick={() => onOpen(row.id)}>Open</button>
          ) : null}
          {manage && !pasted && login ? (
            <button type="button" className={`cred-action${needsFix ? ' cred-action--primary' : ''}`} aria-label={`Log in again ${row.label}`}
              disabled={busy !== null || login.busy}
              onClick={() => void login.start({ credentialId: row.id })}>
              Log in again
            </button>
          ) : null}
          {manage && pasted ? (
            <button type="button" className={`cred-action${needsFix ? ' cred-action--primary' : ''}`} aria-label={`Replace ${SPACE_SECRET_NOUN[row.provider]} ${row.label}`} disabled={busy !== null}
              onClick={() => { setDraft(''); setFailure(null); setMode(mode === 'rekey' ? 'idle' : 'rekey'); }}>
              Replace {SPACE_SECRET_NOUN[row.provider]}
            </button>
          ) : null}
          {manage && !row.isDefault && row.status === 'active' ? (
            <button
              type="button"
              className="cred-action"
              aria-label={`Set default ${row.label}`}
              disabled={busy !== null}
              onClick={() => void run('plain', async () => { await port.setDefault(row.id); return `“${row.label}” is now the ${SPACE_PROVIDER_NAME[row.provider]} default.`; })}
            >
              Make default
            </button>
          ) : null}
          {hasMenu ? (
            <RowMenu label={row.label} testId={`space-cred-menu-${row.id}`}>
              {manage ? (
                <button type="button" className="cred-action" aria-label={`Rename ${row.label}`} disabled={busy !== null}
                  onClick={() => { setDraft(row.label); setFailure(null); setMode(mode === 'rename' ? 'idle' : 'rename'); }}>
                  Rename
                </button>
              ) : null}
              {usageAllowed ? (
                <button type="button" className="cred-action" aria-expanded={usage !== null} aria-label={`Usage ${row.label}`} disabled={busy !== null}
                  onClick={() => void toggleUsage()}>
                  {usage ? 'Hide usage' : 'Usage'}
                </button>
              ) : null}
              {sharesVisible ? (
                <button type="button" className="cred-action" aria-expanded={sharesOpen}
                  aria-label={`${canShare(row, viewer) ? 'Share with member' : 'Shared with'} ${row.label}`} disabled={busy !== null}
                  onClick={() => setSharesOpen(!sharesOpen)}>
                  {sharesOpen ? 'Hide sharing' : canShare(row, viewer) ? 'Share with member' : 'Shared with'}
                </button>
              ) : null}
              {mine && !myDefault ? (
                <button type="button" className="cred-action" aria-label={`Make my default ${row.label}`} disabled={busy !== null}
                  onClick={() => void run('plain', async () => {
                    const result = await port.setMyDefault(row.id);
                    onMyDefault(result.credentialId);
                    return `Your ${SPACE_PROVIDER_NAME[row.provider]} launches in this space now use “${row.label}” first.`;
                  })}>
                  Make my default
                </button>
              ) : null}
              {myDefault ? (
                <button type="button" className="cred-action" aria-label={`Clear my default ${row.label}`} disabled={busy !== null}
                  onClick={() => void run('plain', async () => {
                    const result = await port.clearMyDefault(row.provider);
                    onMyDefault(result.credentialId);
                    return `You have no ${SPACE_PROVIDER_NAME[row.provider]} default of your own in this space now.`;
                  })}>
                  Clear my default
                </button>
              ) : null}
              {claimable ? (
                <button type="button" className="cred-action" aria-label={`Claim as mine ${row.label}`} disabled={busy !== null}
                  onClick={() => void run('plain', async () => { await port.claim(row.id); return `“${row.label}” is now yours. It stays public until you make it private.`; })}>
                  Claim as mine
                </button>
              ) : null}
              {owner && row.visibility === 'private' ? (
                <button type="button" className="cred-action" aria-label={`Make public ${row.label}`} disabled={busy !== null}
                  onClick={() => { setFailure(null); setMode(mode === 'confirm-public' ? 'idle' : 'confirm-public'); }}>
                  Make public
                </button>
              ) : null}
              {owner && row.visibility !== 'private' ? (
                <button type="button" className="cred-action" aria-label={`Make private ${row.label}`} disabled={busy !== null}
                  onClick={() => { setFailure(null); setMode(mode === 'confirm-private' ? 'idle' : 'confirm-private'); }}>
                  Make private
                </button>
              ) : null}
              {owner && row.visibility === 'public' ? (
                <button type="button" className="cred-action" aria-pressed={row.mayBeSpaceDefault === true}
                  aria-label={`${row.mayBeSpaceDefault ? 'Stop allowing as space default' : 'Allow as space default'} ${row.label}`} disabled={busy !== null}
                  onClick={() => void run('plain', async () => {
                    const next = row.mayBeSpaceDefault !== true;
                    await port.spaceDefaultConsent(row.id, next);
                    return next
                      ? `“${row.label}” may now be made the space default.`
                      : `“${row.label}” may no longer be the space default${row.isDefault ? ', so the space has no default for it now' : ''}.`;
                  })}>
                  {row.mayBeSpaceDefault ? 'Stop allowing as space default' : 'Allow as space default'}
                </button>
              ) : null}
              {revoke && mode !== 'confirm-delete' ? (
                <button type="button" className="cred-action set-spc__danger" aria-label={`Delete ${row.label}`} disabled={busy !== null}
                  onClick={() => { setFailure(null); setMode('confirm-delete'); }}>
                  Delete
                </button>
              ) : null}
            </RowMenu>
          ) : null}
        </div>
      </div>

      {/* #883 F4: one click used to expose the owner's login and hint and let
          every member launch as the owner's identity; it now asks first. */}
      {owner && mode === 'confirm-public' ? (
        <div className="set-spc__confirm" data-testid={`space-cred-public-confirm-${row.id}`}>
          <p className="set-spc__warn">
            Every member of this space will be able to launch with it{row.displayLogin ? `, signed in as ${row.displayLogin}` : ''}, and will see
            {row.displayLogin ? ' that login and' : ''} its key hint.
          </p>
          <div className="cred-card__actions">
            <button type="button" className="cred-action cred-action--primary" aria-label={`Confirm make public ${row.label}`} disabled={busy !== null}
              onClick={() => void run('plain', async () => { await port.setVisibility(row.id, 'public'); return `“${row.label}” is public: every member can launch with it.`; })}>
              Make public
            </button>
            <button type="button" className="cred-action" aria-label={`Keep private ${row.label}`} onClick={() => setMode('idle')}>Keep private</button>
          </div>
        </div>
      ) : null}

      {owner && mode === 'confirm-private' ? (
        <div className="set-spc__confirm" data-testid={`space-cred-private-confirm-${row.id}`}>
          {viewer?.sharedServer ? (
            <p className="set-spc__warn" data-testid="space-cred-shared-warning">{SHARED_SERVER_WARNING}</p>
          ) : null}
          <p className="set-spc__muted">Sessions other members launched with it end now, and it stops being any default.</p>
          <div className="cred-card__actions">
            <button type="button" className="cred-action cred-action--primary" aria-label={`Confirm make private ${row.label}`} disabled={busy !== null}
              onClick={() => void run('plain', async () => {
                const result = await port.setVisibility(row.id, 'private');
                const ended = result.terminatedAgentSessionIds.length;
                return `“${row.label}” is private.${ended ? ` ${ended} session${ended === 1 ? '' : 's'} another member launched with it ended.` : ''}`;
              })}>
              Make private
            </button>
            <button type="button" className="cred-action" aria-label={`Keep public ${row.label}`} onClick={() => setMode('idle')}>Keep public</button>
          </div>
        </div>
      ) : null}

      {usage ? <UsageList usage={usage} viewer={viewer} /> : null}
      {sharesVisible && sharesOpen ? (
        <SharesPanel row={row} port={port} canAdd={canShare(row, viewer)} onChanged={onChanged} />
      ) : null}

      {revoke && mode === 'confirm-delete' ? (
        <div className="set-spc__confirm" data-testid={`space-cred-delete-confirm-${row.id}`}>
          <p className="set-spc__warn">
            Deleting ends every live session using this credential.
            {row.isDefault ? ' It is the default, and no other credential becomes the default in its place.' : ''}
          </p>
          <div className="cred-card__actions">
            <button type="button" className="cred-action set-spc__danger" aria-label={`Confirm delete ${row.label}`} disabled={busy !== null}
              onClick={() => void run('plain', async () => {
                const result = await port.remove(row.id);
                return afterDeleteNotice(row, result.terminatedAgentSessionIds.length + result.terminatedLoginSessionIds.length);
              })}>
              Delete, and end sessions using it
            </button>
            <button type="button" className="cred-action" aria-label={`Keep ${row.label}`} onClick={() => setMode('idle')}>Keep</button>
          </div>
        </div>
      ) : null}

      {manage || revoke ? null : (
        <p className="set-spc__muted" data-testid={`space-cred-readonly-${row.id}`}>
          {sharedWithMe
            ? 'Shared with you by its owner. You can launch with it or make it your default; only its owner can change it.'
            : row.ownerAccountId
            ? row.visibility === 'private'
              ? 'Private to another member. Only its owner can launch with it or change it.'
              : 'You can launch with it. Only its owner can change it.'
            : 'You can launch with it. Only its creator or a space admin can change it.'}
        </p>
      )}
      {!manage && revoke ? (
        <p className="set-spc__muted" data-testid={`space-cred-admin-only-${row.id}`}>
          Another member owns it: as a space admin you can delete it, not change it.
        </p>
      ) : null}

      {manage && mode === 'rename' ? (
        <form className="set-spc__form" onSubmit={(e: FormEvent) => {
          e.preventDefault();
          const label = draft.trim();
          if (!label || renameClash || label === row.label) return;
          void run('plain', async () => { await port.rename(row.id, label); return undefined; });
        }}>
          <input className="set-spc__input" aria-label={`New label for ${row.label}`} value={draft} maxLength={80}
            onChange={(e) => setDraft(e.target.value)} />
          <button type="submit" className="cred-action cred-action--primary" aria-label={`Save label ${row.label}`}
            disabled={busy !== null || !draft.trim() || renameClash !== null}>Save</button>
          {renameClash ? <span className="set-spc__why" data-testid="space-cred-label-taken">{renameClash}</span> : null}
        </form>
      ) : null}

      {manage && mode === 'rekey' ? (
        <form className="set-spc__form" onSubmit={(e: FormEvent) => {
          e.preventDefault();
          const secret = draft.trim();
          if (!secret || validateSecret(secret)) return;
          void run('probe', async () => { await port.rekey(row.id, secret); return `Replaced the ${SPACE_SECRET_NOUN[row.provider]} on “${row.label}”. New launches use it; running sessions keep the old one until they restart.`; });
        }}>
          <input className="set-spc__input" type="password" autoComplete="off" spellCheck={false}
            aria-label={`New ${SPACE_SECRET_NOUN[row.provider]} for ${row.label}`} value={draft}
            onChange={(e) => setDraft(e.target.value)} />
          <button type="submit" className="cred-action cred-action--primary" aria-label={`Save ${SPACE_SECRET_NOUN[row.provider]} ${row.label}`}
            disabled={busy !== null || !draft.trim() || secretProblem !== null}>Save</button>
          {secretProblem ? <span className="set-spc__why">{secretProblem}</span> : null}
        </form>
      ) : null}

      <BusyAndFailure busy={busy} failure={failure} provider={row.provider} />
    </li>
  );
}

/**
 * 992: who a PRIVATE credential is shared with. The owner picks a member to
 * share with; the owner or a space admin revokes a grant, which ends that
 * member's sessions on it. Nothing here touches the credential itself.
 */
function SharesPanel({ row, port, canAdd, onChanged }: {
  row: SpaceCredentialView;
  port: SpaceCredentialsPort;
  canAdd: boolean;
  onChanged(message?: string): Promise<void>;
}) {
  const [shares, setShares] = useState<SpaceCredentialShareView[] | null>(null);
  const [candidates, setCandidates] = useState<SpaceShareCandidate[]>([]);
  const [pick, setPick] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SpaceCredentialFailure | null>(null);
  /** A revoke whose grant is gone but some of the grantee's sessions did not stop. */
  const [unstopped, setUnstopped] = useState<{ accountId: string; name: string; count: number } | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, members] = await Promise.all([
        port.shares(row.id),
        canAdd ? port.shareCandidates() : Promise.resolve([]),
      ]);
      setShares(list.shares);
      setCandidates(members);
    } catch (err) {
      setFailure(failureOf(err));
    }
  }, [port, row.id, canAdd]);

  useEffect(() => { void load(); }, [load]);

  /**
   * Withdraw the share, then say what happened to the grantee's sessions. The
   * grant is gone even when a kill failed; that case stays on screen with a
   * retry (unshare re-lists the grantee's live sessions on every call), since
   * the background sweep is a backstop, not proof the session stopped.
   */
  async function revoke(accountId: string, name: string): Promise<string> {
    const result = await port.unshare(row.id, accountId);
    const ended = result.terminatedAgentSessionIds.length;
    const stuck = result.failures.filter((f) => f.sessionId !== row.id).length;
    setUnstopped(stuck > 0 ? { accountId, name, count: stuck } : null);
    const endedText = ended ? ` ${ended} session${ended === 1 ? '' : 's'} they launched with it ended.` : '';
    if (stuck > 0) {
      return `“${row.label}” is no longer shared with ${name}, but ${stuck} session${stuck === 1 ? '' : 's'} they launched with it could not be stopped yet.${endedText}`;
    }
    return `“${row.label}” is no longer shared with ${name}.${endedText}`;
  }

  async function act(work: () => Promise<string>) {
    setBusy(true);
    setFailure(null);
    try {
      const message = await work();
      setPick('');
      setConfirming(null);
      await load();
      await onChanged(message);
    } catch (err) {
      setFailure(failureOf(err));
    } finally {
      setBusy(false);
    }
  }

  const sharedIds = new Set((shares ?? []).map((s) => s.granteeMemberId).filter((id): id is string => !!id));
  const open = candidates.filter((c) => !sharedIds.has(c.memberId));
  const nameOf = (share: SpaceCredentialShareView) =>
    share.granteeDisplayName ?? candidates.find((c) => c.memberId === share.granteeMemberId)?.name ?? 'a member';

  return (
    <div className="set-spc__shares" data-testid={`space-cred-shares-${row.id}`}>
      {shares === null && failure === null ? <p className="set-spc__muted">Loading…</p> : null}
      {shares !== null && shares.length === 0 ? (
        <p className="set-spc__muted" data-testid={`space-cred-shares-empty-${row.id}`}>Not shared with anyone. Only you can launch with it. A member you share it with can launch with it, but never sees its key or opens its terminals.</p>
      ) : null}
      {shares !== null && shares.length > 0 ? (
        <ul className="set-spc__share-list">
          {shares.map((share) => (
            <li key={share.granteeAccountId} data-testid={`space-cred-share-${row.id}-${share.granteeAccountId}`}>
              <span>{nameOf(share)}{share.granteeMemberId === null ? ' (left the space)' : ''}</span>
              {confirming === share.granteeAccountId ? (
                <>
                  <button type="button" className="cred-action set-spc__danger" disabled={busy}
                    aria-label={`Confirm revoke ${nameOf(share)} ${row.label}`}
                    onClick={() => void act(() => revoke(share.granteeAccountId, nameOf(share)))}>
                    Revoke, and end their sessions on it
                  </button>
                  <button type="button" className="cred-action" aria-label={`Keep sharing ${nameOf(share)} ${row.label}`}
                    onClick={() => setConfirming(null)}>Keep</button>
                </>
              ) : (
                <button type="button" className="cred-action" disabled={busy}
                  aria-label={`Revoke ${nameOf(share)} ${row.label}`}
                  onClick={() => { setFailure(null); setConfirming(share.granteeAccountId); }}>
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {unstopped ? (
        <div className="set-spc__muted" role="alert" data-testid={`space-cred-unstopped-${row.id}`}>
          {unstopped.count} session{unstopped.count === 1 ? '' : 's'} {unstopped.name} launched with “{row.label}” could not be stopped. They can no longer start new ones.
          {' '}<button type="button" className="cred-action" disabled={busy}
            aria-label={`Retry stopping ${unstopped.name} sessions ${row.label}`}
            onClick={() => void act(() => revoke(unstopped.accountId, unstopped.name))}>
            Retry stopping their sessions
          </button>
        </div>
      ) : null}
      {canAdd ? (
        <form className="set-spc__form" onSubmit={(e: FormEvent) => {
          e.preventDefault();
          const member = open.find((c) => c.memberId === pick);
          if (!member) return;
          void act(async () => {
            const result = await port.share(row.id, member.memberId);
            return result.shared
              ? `“${row.label}” is shared with ${member.name}. They can launch with it; its key stays hidden and they cannot open its terminals.`
              : `“${row.label}” was already shared with ${member.name}.`;
          });
        }}>
          <select className="set-spc__input" aria-label={`Member to share ${row.label} with`} value={pick}
            disabled={busy || open.length === 0} onChange={(e) => setPick(e.target.value)}>
            <option value="">{open.length === 0 ? 'No other member to share with' : 'Choose a member…'}</option>
            {open.map((c) => <option key={c.memberId} value={c.memberId}>{c.name}</option>)}
          </select>
          <button type="submit" className="cred-action cred-action--primary" aria-label={`Share ${row.label}`}
            disabled={busy || !pick}>Share</button>
        </form>
      ) : null}
      <BusyAndFailure busy={busy ? 'plain' : null} failure={failure} provider={row.provider} />
    </div>
  );
}

/** Who a pasted key is for (doc 13 §3a, E1). `legacy` sends neither field. */
type AddAudience = 'legacy' | 'private' | 'public' | 'space';

function audienceFields(audience: AddAudience, mayBeSpaceDefault: boolean): Pick<CredentialsSpaceCreateInput, 'visibility' | 'spaceOwned' | 'mayBeSpaceDefault'> {
  if (audience === 'private') return { visibility: 'private' };
  if (audience === 'public') return mayBeSpaceDefault ? { visibility: 'public', mayBeSpaceDefault: true } : { visibility: 'public' };
  if (audience === 'space') return { spaceOwned: true };
  return {};
}

function AddByKey({
  provider,
  rows,
  viewer,
  port,
  onChanged,
  login,
}: {
  provider: SpaceCredentialStoredProviderName;
  rows: SpaceCredentialView[];
  viewer: SpaceCredentialsViewer | null;
  port: SpaceCredentialsPort;
  onChanged(message?: string): Promise<void>;
  login: LoginControls | null;
}) {
  const noun = SPACE_SECRET_NOUN[provider];
  const name = SPACE_PROVIDER_NAME[provider];
  const [open, setOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginLabel, setLoginLabel] = useState('');
  /** The server's A7 refusal for the label as submitted; cleared on edit. */
  const [serverTaken, setServerTaken] = useState<string | null>(null);
  const loginTaken = labelTakenReason(provider, loginLabel, rows);
  const [label, setLabel] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState<null | 'probe'>(null);
  const [failure, setFailure] = useState<SpaceCredentialFailure | null>(null);
  const [audience, setAudience] = useState<AddAudience>('legacy');
  const [mayBeDefault, setMayBeDefault] = useState(false);
  /** "Add to this space as private": a fresh sign-in (Claude/Codex) or my own token re-sealed (GitHub). */
  const [privateOpen, setPrivateOpen] = useState(false);
  const [privateLabel, setPrivateLabel] = useState('');
  const privateTaken = labelTakenReason(provider, privateLabel, rows);

  const taken = labelTakenReason(provider, label, rows);
  const secretProblem = validateSecret(secret.trim());

  async function submit(event: FormEvent) {
    event.preventDefault();
    const cleanLabel = label.trim();
    const cleanSecret = secret.trim();
    if (!cleanLabel || !cleanSecret || taken || secretProblem) return;
    setBusy('probe');
    setFailure(null);
    try {
      const created = await port.create({
        provider, shape: pasteShapeOf(provider), label: cleanLabel, secret: cleanSecret, ...audienceFields(audience, mayBeDefault),
      });
      setLabel('');
      setOpen(false);
      await onChanged(
        created.isDefault
          ? `Added “${created.label}”. It is the ${name} default.`
          : `Added “${created.label}”.`,
      );
    } catch (err) {
      setFailure(failureOf(err));
    } finally {
      // Emptied on EVERY outcome: the key went out once and is not kept (I5).
      setSecret('');
      setBusy(null);
    }
  }

  async function submitPrivate(event: FormEvent) {
    event.preventDefault();
    const cleanLabel = privateLabel.trim();
    if (!cleanLabel || privateTaken) return;
    setFailure(null);
    if (login) {
      // A login is never copied: a fresh sign-in, claimed and made private first.
      if (login.busy) return;
      const refused = await login.start({ label: cleanLabel }, { asPrivate: true });
      if (refused === null) {
        setPrivateOpen(false);
        setPrivateLabel('');
      } else if (refused.kind === 'label_taken') {
        setFailure({ kind: 'invalid', text: refused.text });
      }
      return;
    }
    if (provider !== 'github') return;
    setBusy('probe');
    try {
      // The server re-seals MY server-level token; no secret passes through here.
      const created = await port.addMine('github', cleanLabel);
      setPrivateOpen(false);
      setPrivateLabel('');
      await onChanged(`Added your GitHub token to this space as “${created.label}”, private to you.`);
    } catch (err) {
      setFailure(failureOf(err));
    } finally {
      setBusy(null);
    }
  }

  const canAddPrivate = viewer?.accountId != null && (login !== null || provider === 'github');

  return (
    <div className="set-spc__add">
      <div className="cred-card__actions">
        {login ? (
          <button type="button" className="cred-action cred-action--primary" aria-label={`Add ${name} by login`} aria-expanded={loginOpen}
            onClick={() => { setLoginOpen(!loginOpen); setOpen(false); setPrivateOpen(false); }}>
            Add by login
          </button>
        ) : null}
        <button type="button" className={`cred-action${login ? '' : ' cred-action--primary'}`} aria-label={`Add ${name} ${noun}`}
          aria-expanded={open} onClick={() => { setOpen(!open); setLoginOpen(false); setPrivateOpen(false); setFailure(null); }}>
          Add {noun}
        </button>
        {canAddPrivate ? (
          <button type="button" className="cred-action" aria-label={`Add ${name} to this space as private`} aria-expanded={privateOpen}
            onClick={() => { setPrivateOpen(!privateOpen); setOpen(false); setLoginOpen(false); setFailure(null); }}>
            Add as private
          </button>
        ) : null}
      </div>
      {privateOpen ? (
        <form className="set-spc__form" data-testid={`space-cred-private-form-${provider}`} onSubmit={(e) => void submitPrivate(e)}>
          <input className="set-spc__input" aria-label={`Label for your private ${name} credential`} placeholder="Label, e.g. Mine"
            value={privateLabel} maxLength={80} onChange={(e) => setPrivateLabel(e.target.value)} />
          <button type="submit" className="cred-action cred-action--primary" aria-label={`Add private ${name}`}
            disabled={busy !== null || (login?.busy ?? false) || !privateLabel.trim() || privateTaken !== null}>
            {login ? 'Open login terminal' : 'Add my token'}
          </button>
          {privateTaken ? <span className="set-spc__why">{privateTaken}</span> : null}
          <span className="set-spc__why">
            {login
              ? 'A fresh sign-in, yours alone: your existing login is never copied.'
              : 'Uses the GitHub token on your account, re-sealed for this space. Nothing is pasted, and no other space gets it.'}
          </span>
          {viewer?.sharedServer ? (
            <p className="set-spc__warn" data-testid="space-cred-shared-warning">{SHARED_SERVER_WARNING}</p>
          ) : null}
        </form>
      ) : null}
      {login && loginOpen ? (
        <form className="set-spc__form" data-testid={`space-cred-login-form-${provider}`} onSubmit={(e: FormEvent) => {
          e.preventDefault();
          const label = loginLabel.trim();
          if (!label || loginTaken || login.busy) return;
          setServerTaken(null);
          // The form closes only once the terminal is open: a refused label
          // stays typed, with the reason at the field.
          void login.start({ label }).then((refused) => {
            if (refused === null) {
              setLoginOpen(false);
              setLoginLabel('');
            } else if (refused.kind === 'label_taken') {
              setServerTaken(refused.text);
            }
          });
        }}>
          <input className="set-spc__input" aria-label={`Label for the new ${name} login`} placeholder="Label, e.g. Max plan"
            value={loginLabel} maxLength={80} onChange={(e) => { setLoginLabel(e.target.value); setServerTaken(null); }} />
          <button type="submit" className="cred-action cred-action--primary" aria-label={`Open ${name} login terminal`}
            disabled={login.busy || !loginLabel.trim() || loginTaken !== null || serverTaken !== null}>
            Open login terminal
          </button>
          {serverTaken ? (
            <span className="set-spc__why" role="alert" data-testid="space-login-label-taken">{serverTaken}</span>
          ) : null}
          <span className="set-spc__why">
            {serverTaken ? null : loginTaken ?? 'A login needs its label first: the label is held for this login until it finishes or expires.'}
          </span>
        </form>
      ) : null}
      {open ? (
        <form className="set-spc__form set-spc__form--add" onSubmit={(e) => void submit(e)} data-testid={`space-cred-add-${provider}`}>
          <input className="set-spc__input" aria-label={`Label for the new ${name} ${noun}`} placeholder="Label, e.g. Team budget"
            value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
          <input className="set-spc__input" type="password" autoComplete="off" spellCheck={false}
            aria-label={`${name} ${noun}`} placeholder={`Paste the ${noun}`}
            value={secret} onChange={(e) => setSecret(e.target.value)} />
          <button type="submit" className="cred-action cred-action--primary" aria-label={`Save new ${name} ${noun}`}
            disabled={busy !== null || !label.trim() || !secret.trim() || taken !== null || secretProblem !== null}>
            Save
          </button>
          <select className="set-spc__input" aria-label={`Who can use the new ${name} ${noun}`} value={audience}
            onChange={(e) => setAudience(e.target.value as AddAudience)}>
            <option value="legacy">Everyone here can use it</option>
            <option value="private">Only I can use it (private)</option>
            <option value="public">Everyone here can use it, and I stay its owner</option>
            <option value="space">Everyone here can use it, and the space owns it for good</option>
          </select>
          {audience === 'public' ? (
            <label className="set-spc__why">
              <input type="checkbox" aria-label={`May be the space default ${name}`} checked={mayBeDefault}
                onChange={(e) => setMayBeDefault(e.target.checked)} />
              {' '}May be the space default
            </label>
          ) : null}
          {taken ? <span className="set-spc__why" data-testid="space-cred-label-taken">{taken}</span> : null}
          {secretProblem ? <span className="set-spc__why">{secretProblem}</span> : null}
          {audience === 'private' && viewer?.sharedServer ? (
            <p className="set-spc__warn" data-testid="space-cred-shared-warning">{SHARED_SERVER_WARNING}</p>
          ) : null}
        </form>
      ) : null}
      <BusyAndFailure busy={busy} failure={failure} provider={provider} />
    </div>
  );
}

interface LoginControls {
  /** A start is in flight, or a login terminal is already open in this group. */
  busy: boolean;
  /** Resolves to the refusal, or null once the terminal is open. */
  start(target: SpaceLoginTarget, opts?: { asPrivate?: boolean }): Promise<SpaceLoginStartFailure | null>;
}

/** The launches on one credential (`credentials.space.usage`): who, when, and how it was picked. */
function UsageList({ usage, viewer }: { usage: CredentialsSpaceUsageView; viewer: SpaceCredentialsViewer | null }) {
  if (usage.sessions.length === 0) {
    return <p className="set-spc__muted" data-testid={`space-cred-usage-${usage.credentialId}`}>No launches on it yet.</p>;
  }
  const PICK: Record<string, string> = { pinned: 'pinned', my_default: "the launcher's own default", space_default: 'space default' };
  return (
    <ul className="set-spc__usage" data-testid={`space-cred-usage-${usage.credentialId}`}>
      {usage.sessions.map((s) => (
        <li key={s.workSessionId}>
          {s.launcherAccountId && s.launcherAccountId === viewer?.accountId ? 'you' : s.launcherAccountId ? 'another member' : 'unknown'}
          {' · '}{s.source ? PICK[s.source] ?? s.source : 'picked before this was recorded'}
          {' · '}{s.status}
          {' · '}{formatWhen(s.recordedAt)}
        </li>
      ))}
    </ul>
  );
}

/** An open space login terminal, and the credential it logs in onto. */
type OpenSpaceLogin = PendingLogin & { lede: string; credentialId: string | null; seen: boolean };

/**
 * A refused start. `login_open` past its expiry offers "Log in again" onto the
 * credential it names, to its creator or an admin only (N1): that start is the
 * close. Before expiry, nothing here can close another member's terminal.
 */
function LoginStartFailure({ failure, provider, allRows, viewer, login }: {
  failure: SpaceLoginStartFailure;
  provider: SpaceCredentialStoredProviderName;
  allRows: SpaceCredentialView[];
  viewer: SpaceCredentialsViewer | null;
  login: LoginControls | null;
}) {
  // A taken label is drawn at the add form's label field, not here.
  if (failure.kind === 'label_taken') return null;
  if (failure.kind === 'failure') {
    return (
      <p className={`set-spc__fail set-spc__fail--${failure.failure.kind}`} role="alert" data-testid={`space-cred-failure-${failure.failure.kind}`}>
        {failure.failure.text}
      </p>
    );
  }
  const { notice } = failure;
  const held = notice.credentialId ? allRows.find((r) => r.id === notice.credentialId) ?? null : null;
  // An unknown row is not refused here: the server answers for it (D11).
  const mayClose = held === null || canManage(held, viewer);
  return (
    <div className="set-spc__fail" role="alert" data-testid={`space-login-open-${provider}`}>
      <span>{notice.text}</span>
      {notice.expired && notice.credentialId && login ? (
        mayClose ? (
          <button type="button" className="cred-action cred-action--primary" disabled={login.busy}
            aria-label={`Close the expired login and log in again${held ? ` ${held.label}` : ''}`}
            data-testid="space-login-reclaim"
            onClick={() => void login.start({ credentialId: notice.credentialId! })}>
            Log in again
          </button>
        ) : (
          <span className="set-spc__why"> Only its creator or a space admin can close it.</span>
        )
      ) : null}
    </div>
  );
}

/**
 * The probe line and the failure line. A refusal is answered before any
 * probe, so once one arrives the spinner is gone and the text says "Refused",
 * never "the vendor said no" (#681 D).
 */
function BusyAndFailure({ busy, failure, provider }: {
  busy: null | 'probe' | 'plain';
  failure: SpaceCredentialFailure | null;
  provider: SpaceCredentialStoredProviderName;
}) {
  return (
    <>
      {busy === 'probe' ? (
        <p className="set-spc__muted" role="status" data-testid="space-cred-probe">
          Checking with {provider === 'github' ? 'GitHub' : SPACE_PROVIDER_NAME[provider]}…
        </p>
      ) : null}
      {failure ? (
        <p className={`set-spc__fail set-spc__fail--${failure.kind}`} role="alert" data-testid={`space-cred-failure-${failure.kind}`}>
          {failure.text}
        </p>
      ) : null}
    </>
  );
}

function PolicyRow({
  provider,
  policy,
  viewer,
  port,
  onPolicy,
}: {
  provider: SpaceCredentialProviderName;
  policy: CredentialsSpacePolicyView | null;
  viewer: SpaceCredentialsViewer | null;
  port: SpaceCredentialsPort;
  onPolicy(next: CredentialsSpacePolicyView): void;
}) {
  const [failure, setFailure] = useState<SpaceCredentialFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const allowed = allowedSourcesOf(policy, provider);
  const nodeOk = nodeAllowedOf(policy, provider);
  const admin = viewer?.isSpaceAdmin === true;
  const name = SPACE_PROVIDER_NAME[provider];

  async function flip(source: CredentialPolicySource) {
    if (!policy) return;
    const next = toggleSource(allowed, source);
    setBusy(true);
    setFailure(null);
    try {
      const result = await port.setPolicy(provider, next);
      onPolicy({
        ...policy,
        providers: [
          ...policy.providers.filter((p) => p.provider !== provider),
          { provider, allowedSources: result.allowedSources },
        ],
      });
    } catch (err) {
      setFailure(failureOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="set-spc__policy" role="group" aria-label={`Which ${name} credentials sessions may use`} data-testid={`space-cred-policy-${provider}`}>
      <span className="set-spc__policy-title">Sessions may use</span>
      <span className="set-spc__policy-about">
        A session tries your own {name} credential first, then this space&apos;s, then the server&apos;s (Node).
        Untick one to stop sessions from using it.
      </span>
      {(['member', 'space', 'node'] as const).map((source) => {
        const on = allowed.includes(source);
        const last = on && allowed.length === 1;
        const reason = !admin
          ? 'Only a space admin changes this policy.'
          : last
            ? 'At least one source must stay allowed.'
            : null;
        return (
          <label key={source} className="set-spc__toggle">
            <input
              type="checkbox"
              checked={on}
              aria-label={`${name} allows ${SOURCE_WORD[source]}`}
              aria-disabled={reason ? 'true' : undefined}
              disabled={busy}
              title={reason ?? undefined}
              onChange={() => { if (!reason) void flip(source); }}
            />
            {SOURCE_WORD[source]}
          </label>
        );
      })}
      {!nodeOk ? (
        <span className="set-spc__why" data-testid={`space-cred-node-forbidden-${provider}`}>
          The node admin has turned node fallback off for {name}, whatever this says.
        </span>
      ) : null}
      {!admin ? <span className="set-spc__why">Only a space admin changes this policy.</span> : null}
      {failure ? (
        <p className={`set-spc__fail set-spc__fail--${failure.kind}`} role="alert" data-testid={`space-cred-failure-${failure.kind}`}>
          {failure.text}
        </p>
      ) : null}
    </div>
  );
}

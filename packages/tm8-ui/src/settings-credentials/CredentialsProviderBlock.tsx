/**
 * The shared provider block. Home and Settings supply different outer chrome,
 * but both mount this exact component so the status vocabulary, actions,
 * terminal lifecycle and provider marks cannot drift between the two places.
 */
import { useCallback, useEffect, useState } from 'react';
import type {
  CredentialConnectionView,
  CredentialProviderName,
  CredentialRoutingView,
  CredentialsDeleteResult,
  CredentialsLoginSessionFinishResult,
  CredentialsStatusView,
} from '@tm8/contract';
import { LiveTerminal, TerminalHost, isLiveTerminalEnabled } from '../terminal';
import { CREDENTIAL_PROVIDER_LABEL } from '../domain/launch';
import { personalLogins, presentationOf, providerBinaryLabel } from './provider-presentation';
import { ShareCredentialPanel } from './ShareCredentialPanel';
import {
  disconnectVerdictOf,
  verdictOf,
  type ConnectionVerdict,
  type CredentialsPort,
  type CredentialsSharePort,
} from './port';
import './credentials.css';

export interface CredentialsProviderBlockProps {
  port: CredentialsPort;
  showIntro?: boolean;
  /** Same-origin route prefix for the node that owns the login session. */
  serverBaseUrl?: string;
  sharePort?: CredentialsSharePort;
}

/** A login terminal that has been opened and not yet harvested. */
export interface PendingLogin {
  provider: CredentialProviderName;
  workSessionId: string;
  expiresAt: string;
  command: string;
}

/** The last thing a write said, kept so the answer is never silently dropped. */
type Outcome =
  | { kind: 'disconnect'; provider: CredentialProviderName; result: CredentialsDeleteResult }
  | { kind: 'finish'; result: CredentialsLoginSessionFinishResult }
  | { kind: 'error'; provider: CredentialProviderName; message: string };

const VERDICT_TONE: Record<ConnectionVerdict, 'connected' | 'disconnected' | 'unavailable' | 'unknown'> = {
  'connected-named': 'connected',
  'connected-unnamed': 'connected',
  disconnected: 'disconnected',
  unavailable: 'unavailable',
  unknown: 'unknown',
};

export function CredentialsProviderBlock({
  port,
  serverBaseUrl,
  sharePort,
  showIntro = true,
}: CredentialsProviderBlockProps) {
  const [status, setStatus] = useState<CredentialsStatusView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingLogin | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState<CredentialProviderName | null>(null);
  const [sharing, setSharing] = useState<CredentialProviderName | null>(null);

  const reload = useCallback(() => {
    return port.load().then(
      (next) => { setStatus(next); setLoadError(null); },
      (err: unknown) => setLoadError(messageOf(err)),
    );
  }, [port]);

  useEffect(() => {
    let live = true;
    void port.load().then(
      (next) => { if (live) { setStatus(next); setLoadError(null); } },
      (err: unknown) => { if (live) setLoadError(messageOf(err)); },
    );
    return () => { live = false; };
  }, [port]);

  async function connect(provider: CredentialProviderName) {
    setBusy(provider);
    setOutcome(null);
    try {
      const started = await port.startLogin(provider);
      setPending({
        provider,
        workSessionId: started.workSessionId,
        expiresAt: started.expiresAt,
        command: started.command,
      });
    } catch (err) {
      setOutcome({ kind: 'error', provider, message: messageOf(err) });
    } finally {
      setBusy(null);
    }
  }

  async function finish(login: PendingLogin) {
    setBusy(login.provider);
    try {
      const result = await port.finishLogin(login.workSessionId);
      setPending(null);
      setOutcome({ kind: 'finish', result });
      await reload();
    } catch (err) {
      setOutcome({ kind: 'error', provider: login.provider, message: messageOf(err) });
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(provider: CredentialProviderName) {
    setBusy(provider);
    try {
      const result = await port.disconnect(provider);
      setOutcome({ kind: 'disconnect', provider, result });
      await reload();
    } catch (err) {
      setOutcome({ kind: 'error', provider, message: messageOf(err) });
    } finally {
      setBusy(null);
    }
  }

  const providers = status ? personalLogins(status) : [];
  const groups = [
    { title: 'Agent accounts', entries: providers.filter(entry =>
      entry.provider !== 'github' && entry.routing?.role !== 'backend' && presentationOf(entry.provider).binary !== null) },
    { title: 'Model API keys', entries: providers.filter(entry =>
      entry.provider !== 'github' && (entry.routing?.role === 'backend' || presentationOf(entry.provider).binary === null)) },
    { title: 'Developer tools', entries: providers.filter(entry => entry.provider === 'github') },
  ];
  return (
    <div className="cred-block" data-testid="credentials-provider-block">
      {showIntro && <p className="cred-intro">Connect your accounts in a private terminal.</p>}

      {loadError ? (
        <div className="cred-notice" data-testid="credentials-load-error">
          <span className="cred-notice__head">Your credentials could not be read.</span>
          <span className="cred-notice__why">{loadError}</span>
        </div>
      ) : null}

      {status === null && loadError === null ? (
        <div className="cred-notice" data-testid="credentials-loading">
          <span className="cred-notice__head">Reading your credentials…</span>
          <span className="cred-notice__why">
            Nothing below is filled in from a cache; the provider list waits for this node.
          </span>
        </div>
      ) : null}

      {outcome ? <OutcomeNotice outcome={outcome} /> : null}

      {sharing && sharePort ? <ShareCredentialPanel
        key={`${sharePort.currentSpaceId}:${sharing}`}
        provider={sharing}
        port={sharePort}
        serverBaseUrl={serverBaseUrl}
        onClose={() => setSharing(null)}
      /> : null}

      {pending ? (
        <LoginTerminalPanel
          login={pending}
          serverBaseUrl={serverBaseUrl}
          busy={busy === pending.provider}
          onFinish={() => void finish(pending)}
        />
      ) : null}

      {status && !providers.length ? (
        <p className="cred-notice" data-testid="credentials-empty">This node listed no providers for personal login. Check the node’s configuration.</p>
      ) : null}
      {status && providers.length > 0 ? (
        <div className="cred-grid" data-testid="credential-provider-grid">
          {groups.map(({ title, entries }) => entries.length > 0 && (
            <section key={title} aria-label={title}>
              <h3 className="cred-group-title">{title}</h3>
              <div className="cred-rows">
                {entries.map(entry => (
                  <ProviderCard
                    key={entry.provider}
                    entry={entry}
                    gitCredentialStore={status.gitCredentialStore}
                    busy={busy !== null || sharing !== null || pending !== null}
                    onConnect={() => void connect(entry.provider)}
                    onDisconnect={() => void disconnect(entry.provider)}
                    onShare={sharePort && !pending && !['kimi', 'grok', 'antigravity', 'deepseek'].includes(entry.provider) ? () => setSharing(entry.provider) : undefined}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ProviderCard({
  entry,
  gitCredentialStore,
  busy,
  onConnect,
  onDisconnect,
  onShare,
}: {
  entry: CredentialConnectionView;
  gitCredentialStore: 'present' | 'absent';
  busy: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  onShare?: () => void;
}) {
  const verdict = verdictOf(entry, gitCredentialStore);
  const presentation = presentationOf(entry.provider);
  const ProviderIcon = presentation.icon;
  const connected = verdict === 'connected-named' || verdict === 'connected-unnamed';
  const expired = connected && (entry.status === 'stale' || entry.status === 'revoked');
  const provider = entry.provider;
  const state = expired ? 'Expired' : connected ? 'Connected'
    : verdict === 'unknown' ? 'Unknown' : verdict === 'unavailable' ? 'Unavailable' : 'Not connected';
  const connect = (
    <button type="button" className="cred-action cred-action--primary" disabled={busy}
      onClick={onConnect} data-testid={`credential-connect-${provider}`}>
      {connected ? 'Reconnect' : 'Connect'}
    </button>
  );

  return (
    <article className={`cred-card cred-card--${VERDICT_TONE[verdict]}`}
      data-testid={`credential-card-${provider}`} data-credential-state={VERDICT_TONE[verdict]}>
      <header className="cred-card__head">
        <span className="cred-card__mark"><ProviderIcon /></span>
        <div className="cred-card__identity">
          <span className="cred-card__name">{presentation.name}</span>
          <span className="cred-card__binary">{providerBinaryLabel(provider)}
            {verdict === 'connected-named' && <> · <span data-testid={`credential-login-${provider}`}>{entry.login}</span></>}
          </span>
        </div>
      </header>
      <div className="cred-card__state" data-expired={expired || undefined} data-testid={`credential-verdict-${provider}`}>
        <span data-testid={`credential-pill-${provider}`}>{state}</span>
      </div>
      {verdict === 'unavailable' ? (
        <span className="cred-install" data-testid={`credential-install-${provider}`}>
          {presentation.binary ? <>Install <code>{presentation.binary}</code> on this node.</> : 'Check the connection on this node.'}
        </span>
      ) : verdict === 'disconnected' ? connect : (
        <details className="cred-manage">
          <summary className="cred-action" aria-label={`Manage ${presentation.name}`}>Manage</summary>
          <div className="cred-card__actions">
            {onShare && connected && !expired ? (
              <button type="button" className="cred-action" disabled={busy}
                onClick={onShare} data-testid={`credential-share-${provider}`}>Share to</button>
            ) : null}
            {connect}
            <button type="button" className="cred-action" disabled={busy}
              onClick={onDisconnect} data-testid={`credential-disconnect-${provider}`}>Disconnect</button>
          </div>
          {entry.lastVerifiedAt && <time dateTime={entry.lastVerifiedAt}>Verified {new Date(entry.lastVerifiedAt).toLocaleString()}</time>}
        </details>
      )}
      {expired ? (
        <span className="cred-card__hint" data-testid={`credential-expired-why-${provider}`}>
          This login is {entry.status}. Reconnect before launching or the session will fail.
        </span>
      ) : verdict === 'unknown' ? (
        <span className="cred-card__hint" data-testid="credential-unknown-why">
          This node couldn’t verify your login. You may already be signed in.
        </span>
      ) : null}
      {entry.routing && <RoutingLine provider={provider} routing={entry.routing} />}
    </article>
  );
}

function RoutingLine({
  provider,
  routing,
}: {
  provider: CredentialProviderName;
  routing: CredentialRoutingView;
}) {
  const vendor = CREDENTIAL_PROVIDER_LABEL[provider];
  const counterpart = CREDENTIAL_PROVIDER_LABEL[routing.counterpart];


  return (
    <p
      className={`cred-card__routing${routing.active ? ' cred-card__routing--active' : ''}`}
      data-testid={`credential-routing-${routing.role}`}
      data-routing-active={routing.active ? 'true' : 'false'}
    >
      {vendor} models only. {counterpart} keeps its own login.
    </p>
  );
}

/** Four meanings, stated in words so colour is never the only state signal. */
function OutcomeNotice({ outcome }: { outcome: Outcome }) {
  if (outcome.kind === 'error') {
    const provider = presentationOf(outcome.provider);
    return (
      <div className="cred-notice" data-testid="credential-outcome-error">
        <span className="cred-notice__head">{`${provider.name} — that did not go through.`}</span>
        <span className="cred-notice__why">{outcome.message}</span>
      </div>
    );
  }

  if (outcome.kind === 'finish') {
    const result = outcome.result;
    const provider = presentationOf(result.provider);
    return (
      <div className="cred-notice" data-testid="credential-outcome-finish">
        <span className="cred-notice__head">
          {result.connected
            ? `${provider.name} — signed in${result.login ? ` as ${result.login}` : ''}.`
            : `${provider.name} — that terminal did not end signed in.`}
        </span>
        {result.connected && !result.stored ? (
          <span className="cred-notice__why" data-testid="credential-verified-not-stored">
            Verified, but not saved on this node: there is nowhere to write it here. This is a
            correct result, not an error — your agents will not inherit this login until the
            credential store exists.
          </span>
        ) : null}
      </div>
    );
  }

  const result = outcome.result;
  const provider = presentationOf(result.provider);
  const verdict = disconnectVerdictOf(result);
  const terminated =
    result.terminatedCredentialSessionIds.length + result.terminatedAgentSessionIds.length;

  return (
    <div className="cred-notice" data-testid={`credential-outcome-disconnect-${verdict}`}>
      <span className="cred-notice__head">
        {verdict === 'failed'
          ? `${provider.name} — not disconnected.`
          : verdict === 'partial'
            ? `${provider.name} — disconnected, but ${result.failures.length} thing${result.failures.length === 1 ? '' : 's'} did not settle.`
            : `${provider.name} — disconnected.`}
      </span>

      {verdict !== 'failed' ? (
        <span className="cred-notice__why">
          {`The credential was revoked${terminated > 0 ? ` and ${terminated} running session${terminated === 1 ? '' : 's'} stopped` : ''}. An agent that already read the secret still holds it in memory — to fully revoke it, rotate the credential at the vendor.`}
        </span>
      ) : null}

      {result.failures.length > 0 ? (
        <ul data-testid="credential-disconnect-failures">
          {result.failures.map((failure, index) => (
            <li key={`${failure.step}-${failure.sessionId ?? index}`} className="cred-notice__why">
              {`${failure.step}${failure.sessionId ? ` (${failure.sessionId})` : ''}: ${failure.reason}`}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Login is an ordinary PTY work_session, hosted by the existing terminal
 * module. The test-build placeholder says plainly when live bytes are disabled.
 * Settings → Space credentials mounts this same panel for a space login, with
 * its own `lede` naming the credential being logged into.
 */
export function LoginTerminalPanel({
  login,
  serverBaseUrl,
  busy,
  onFinish,
  lede,
}: {
  login: PendingLogin;
  serverBaseUrl?: string;
  busy: boolean;
  onFinish: () => void;
  lede?: string;
}) {
  const provider = presentationOf(login.provider);
  return (
    <div className="cred-terminal" data-testid="credential-login-terminal">
      <span className="cred-intro">
        {lede ?? `Signing in to ${provider.name}. Follow the terminal prompts, then press “I’ve finished signing in”.`}
      </span>
      <span className="cred-notice__why" data-testid="credential-login-expiry">
        {`This terminal runs \`${login.command}\` and expires at ${login.expiresAt}.`}
      </span>

      {isLiveTerminalEnabled() ? (
        <LiveTerminal
          sessionId={login.workSessionId}
          serverBaseUrl={serverBaseUrl}
          live
          autoFocus
        />
      ) : (
        <TerminalHost
          ariaLabel={`${provider.name} login terminal`}
          placeholder="the live terminal is disabled in this build, so this login cannot be completed here"
        />
      )}

      <button
        type="button"
        className="cred-action cred-action--primary"
        onClick={onFinish}
        disabled={busy}
        data-testid="credential-finish-login"
      >
        I’ve finished signing in
      </button>
    </div>
  );
}

function messageOf(error: unknown): string {
  return String((error as Error)?.message ?? error);
}

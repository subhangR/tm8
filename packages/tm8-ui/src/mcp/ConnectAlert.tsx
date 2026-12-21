/**
 * ONE ALERT FOR EVERY CONNECT PROBLEM.
 *
 * The Connect Apps cards, the app's detail view and the page's own messages
 * all say "this did not work" through `Notice`, so a failure reads the same
 * wherever it is met: a mark, a short title, one sentence, the one thing to do
 * next. What an administrator can do about it follows for administrators only,
 * and the server's own diagnosis sits behind "Show details".
 *
 * NOTHING UPSTREAM IS RENDERED HERE EITHER. Every string comes from
 * `connectFailure` (`errors.ts`), which authors the copy and forwards the
 * server's sentence as `cause` to a Space admin alone.
 */
import { useState, type ReactNode } from 'react';
import { failureCopyables, failureTitle, type ConnectFailure } from './errors';
import type { ConnectPhase } from './useConnect';

export type NoticeTone = 'error' | 'warn' | 'info' | 'ok';

/** The mark beside the title. Inline paths, so it draws with no asset load and takes the tone's colour. */
export function NoticeMark({ tone }: { tone: NoticeTone }) {
  return <svg className="app-alert__mark" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
    {tone === 'ok' && <path fill="currentColor" d="M10 1.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm4.1 6.5-4.7 5.2a.9.9 0 0 1-1.3 0L5.9 11a.9.9 0 1 1 1.3-1.2l1.5 1.6 4-4.5a.9.9 0 1 1 1.4 1.1Z" />}
    {tone === 'info' && <path fill="currentColor" d="M10 1.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm0 3.7a1.1 1.1 0 1 1 0 2.2 1.1 1.1 0 0 1 0-2.2Zm1 9.3H9V9h2v5.5Z" />}
    {tone === 'warn' && <path fill="currentColor" d="M11 2.6a1.2 1.2 0 0 0-2 0L1.4 15.7a1.2 1.2 0 0 0 1 1.8h15.2a1.2 1.2 0 0 0 1-1.8L11 2.6ZM9.1 7.5h1.8v4.6H9.1V7.5Zm.9 7.9a1.1 1.1 0 1 1 0-2.2 1.1 1.1 0 0 1 0 2.2Z" />}
    {tone === 'error' && <path fill="currentColor" d="M10 1.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm-.9 4h1.8v5.6H9.1V5.5Zm.9 9.2a1.1 1.1 0 1 1 0-2.2 1.1 1.1 0 0 1 0 2.2Z" />}
  </svg>;
}

/**
 * A titled inline message. `error` and `warn` are announced at once
 * (`role="alert"`); `info` and `ok` wait their turn (`role="status"`).
 */
export function Notice({ tone, title, children, actions, compact = false, role }: {
  tone: NoticeTone; title: string; children?: ReactNode; actions?: ReactNode; compact?: boolean; role?: 'alert' | 'status';
}) {
  return <div className={`app-alert app-alert--${tone}${compact ? ' app-alert--compact' : ''}`} role={role ?? (tone === 'error' || tone === 'warn' ? 'alert' : 'status')}>
    <NoticeMark tone={tone} />
    <div className="app-alert__body">
      <strong className="app-alert__title">{title}</strong>
      {children}
      {actions && <div className="app-alert__actions">{actions}</div>}
    </div>
  </div>;
}

/** One server variable an administrator has to set: its NAME, with a copy button. Never a value. */
function CopyName({ name }: { name: string }) {
  const [copied, setCopied] = useState(false);
  return <li>
    <code>{name}</code>
    {/* The clipboard is absent on an insecure origin and can be refused on a
        secure one. Neither may read as a failed connect, so the name stays on
        screen to read either way. */}
    <button type="button" className="app-btn app-btn--quiet" aria-label={`Copy ${name}`} onClick={() => {
      const write = navigator.clipboard?.writeText;
      if (!write) { setCopied(false); return; }
      void write.call(navigator.clipboard, name).then(() => setCopied(true), () => setCopied(false));
    }}>Copy</button>
    {copied && <span role="status" className="app-alert__copied">Copied</span>}
  </li>;
}

const TONE: Record<NonNullable<ConnectFailure['tone']>, NoticeTone> = { info: 'info', setup: 'warn', error: 'error' };

/** A failed connect, worded by `connectFailure`. A member sees what happened; a Space admin also sees what to do. */
export function ConnectFailureAlert({ failure, admin, busy, compact = false, dismissLabel = 'Dismiss', onRetry, onSettings, onDismiss }: {
  failure: ConnectFailure; admin: boolean; busy: boolean; compact?: boolean;
  /** What the way out is called. The detail view says "Back", because it returns to the Connect button. */
  dismissLabel?: string;
  onRetry(): void; onSettings?(): void; onDismiss(): void;
}) {
  const names = admin ? failureCopyables(failure) : [];
  return <Notice tone={TONE[failure.tone ?? 'error']} title={failureTitle(failure)} compact={compact} role="alert" actions={<>
    {failure.retry && <button type="button" className="app-btn app-btn--primary" disabled={busy} onClick={onRetry}>Try again</button>}
    {admin && failure.settings && onSettings && <button type="button" className="app-btn" onClick={onSettings}>Open settings</button>}
    <button type="button" className="app-btn app-btn--quiet" onClick={onDismiss}>{dismissLabel}</button>
  </>}>
    <p>{failure.message}</p>
    {admin && !!failure.steps?.length && <ol className="app-alert__steps">{failure.steps.map(step => <li key={step}>{step}</li>)}</ol>}
    {admin && failure.adminHint && <p className="app-alert__hint">{failure.adminHint}</p>}
    {names.length > 0 && <ul className="app-alert__names" aria-label="Server settings to add">{names.map(name => <CopyName key={name} name={name} />)}</ul>}
    {/* The server's own sentence, for a Space admin only: the provider's
        origin, its status and its short error code. Folded away because it is
        a diagnosis, not an instruction. */}
    {admin && failure.cause && <details className="app-alert__details"><summary>Show details</summary><p>{failure.cause}</p></details>}
  </Notice>;
}

/**
 * THE APP CANNOT BE CONNECTED UNTIL AN ADMINISTRATOR SETS IT UP.
 *
 * The detail view's whole state panel while that is true. There is no Connect
 * button, because it could not work. A member reads one calm sentence. A Space
 * admin reads the steps, the setting names with Copy, and the server's own
 * words behind "Show details". "Check again" asks the server once more, for
 * whoever has just finished the setup or been told it is done.
 *
 * `live` marks a refusal that arrived a moment ago, which is announced. One
 * remembered from earlier in the visit is drawn quietly.
 */
export function SetupNeeded({ failure, title, admin, busy, live, onCheck, onSettings }: {
  failure: ConnectFailure; title: string; admin: boolean; busy: boolean; live: boolean;
  onCheck(): void; onSettings?(): void;
}) {
  const names = admin ? failureCopyables(failure) : [];
  return <div className="app-state" data-tone="setup" role={live ? 'alert' : undefined}>
    <div className="app-state__head">
      <NoticeMark tone="info" />
      <strong className="app-state__title">{title}</strong>
    </div>
    <p className="app-state__text">{failure.message}</p>
    {admin && !!failure.steps?.length && <ol className="app-state__steps">{failure.steps.map(step => <li key={step}>{step}</li>)}</ol>}
    {admin && failure.adminHint && <p className="app-state__text">{failure.adminHint}</p>}
    {names.length > 0 && <ul className="app-alert__names" aria-label="Server settings to add">{names.map(name => <CopyName key={name} name={name} />)}</ul>}
    {admin && failure.cause && <details className="app-alert__details"><summary>Show details</summary><p>{failure.cause}</p></details>}
    <div className="app-state__actions">
      <button type="button" className="app-btn" disabled={busy} onClick={onCheck}>Check again</button>
      {admin && failure.settings && onSettings && <button type="button" className="app-btn app-btn--quiet" onClick={onSettings}>Open settings</button>}
    </div>
  </div>;
}

/**
 * §10.2's live connect state and its whole fallback column, in one place.
 *
 *  - `starting`: `mcp.oauth.begin` is in flight and no window exists yet.
 *  - `waiting`: the popup is open, with [Cancel].
 *  - `blocked`: the browser refused the window, so the sign-in continues in
 *    THIS tab. The server already holds `return_to`, so the person comes back
 *    here afterwards; the link is the only thing that carries a user gesture
 *    the browser will honour.
 *  - `failed`: the §10.2 error table, as `ConnectFailureAlert`.
 */
export function ConnectStatus({ connect, admin, busy, compact = false, dismissLabel, onRetry, onSettings }: {
  connect: { phase: ConnectPhase; cancel(): void; reset(): void };
  admin: boolean; busy: boolean; compact?: boolean; dismissLabel?: string;
  onRetry(): void; onSettings?(): void;
}) {
  const phase = connect.phase;
  if (phase.kind === 'idle') return null;
  if (phase.kind === 'starting') {
    return <p role="status" className="app-progress"><span className="app-spinner" aria-hidden="true" />Opening {phase.provider} sign-in&hellip;</p>;
  }
  if (phase.kind === 'waiting') {
    return <div className={`app-alert app-alert--wait${compact ? ' app-alert--compact' : ''}`} role="status">
      <span className="app-spinner" aria-hidden="true" />
      <div className="app-alert__body">
        <strong className="app-alert__title">Waiting for {phase.provider}</strong>
        <p>Finish signing in in the window that opened.</p>
        <div className="app-alert__actions">
          <button type="button" className="app-btn" onClick={connect.cancel}>Cancel</button>
          <a className="app-link" href={phase.url} rel="noreferrer" onClick={connect.cancel}>Continue in this tab</a>
        </div>
      </div>
    </div>;
  }
  if (phase.kind === 'blocked') {
    return <Notice tone="warn" title="Sign-in window blocked" compact={compact} role="alert" actions={<>
      {/* NOT `noopener`: the same-tab path leaves this page entirely, and the
          callback completes against the server's pending row, not an opener. */}
      <a className="app-btn app-btn--primary" href={phase.url} rel="noreferrer">Continue to {phase.provider}</a>
      <button type="button" className="app-btn app-btn--quiet" onClick={connect.reset}>Cancel</button>
    </>}>
      <p>Your browser blocked the sign-in window. Continue in this tab and tm8 brings you back here when you are done.</p>
    </Notice>;
  }
  return <ConnectFailureAlert failure={phase.failure} admin={admin} busy={busy} compact={compact} {...(dismissLabel ? { dismissLabel } : {})}
    onRetry={onRetry} {...(onSettings ? { onSettings } : {})} onDismiss={connect.reset} />;
}

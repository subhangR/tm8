/**
 * Settings, Secure vault: the website logins a person saved for their agents.
 *
 * An agent signs in with one and is never shown the password. Neither is anyone here: a saved
 * password can be replaced or deleted, not read back, so there is no reveal control to build.
 *
 * A typed password lives in the form's own state until it is sent, and the form is unmounted on
 * success. The inputs ask password managers to stay out: they would otherwise offer the person's tm8
 * password here, or keep the other site's password as tm8's.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  SAVED_LOGIN_LABEL_MAX, SAVED_LOGIN_PASSWORD_MAX, SAVED_LOGIN_USERNAME_MAX, loginSite, siteName,
  type SavedLoginList, type SavedLoginOutcome, type SavedLoginView, type SavedLoginVisibility,
} from '@tm8/contract';
import { relTime, useNow } from '../kit/time';
import { SectionAbsent, SectionFrame } from '../settings-space/SectionFrame';
import type { SavedLoginFields, SavedLoginsPort } from './port';
import './saved-logins.css';

export interface SavedLoginsSectionProps { port: SavedLoginsPort; heading?: string }

const OUTCOME: Record<SavedLoginOutcome, string> = {
  filled: 'did not finish', signed_in: 'signed in', not_signed_in: 'the site refused it', needs_code: 'stopped at the code', refused: 'stopped before signing in',
};
/** Password managers read these; browsers ignore `autocomplete=off` on their own for passwords. */
const PRIVATE = { autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, 'data-1p-ignore': true, 'data-lpignore': 'true', 'data-bwignore': true } as const;

const messageOf = (error: unknown): string => (error instanceof Error && error.message ? error.message : 'That did not work. Try again.');
const fieldOf = (error: unknown): string | null => {
  const field = (error as { details?: { field?: unknown } } | null)?.details?.field;
  return typeof field === 'string' ? field : null;
};

export function SavedLoginsSection({ port, heading = 'Secure vault' }: SavedLoginsSectionProps) {
  const [data, setData] = useState<SavedLoginList | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const now = useNow();

  const reload = useCallback(async () => {
    try { setData(await port.list()); setFailed(null); } catch (error) { setFailed(messageOf(error)); }
  }, [port]);
  useEffect(() => {
    let live = true;
    port.list().then((next) => { if (live) { setData(next); setFailed(null); } }, (error: unknown) => { if (live) setFailed(messageOf(error)); });
    return () => { live = false; };
  }, [port]);

  if (failed !== null && data === null) {
    return <SectionFrame title={heading}>
      <SectionAbsent head="Your saved logins could not be read." why={failed} testId="saved-logins-error" />
      <button type="button" className="set-chip" onClick={() => { void reload(); }}>Try again</button>
    </SectionFrame>;
  }
  const changed = (text: string) => { setNotice(text); void reload(); };
  const mine = data?.logins.filter((login) => login.mine) ?? [];
  const shared = data?.logins.filter((login) => !login.mine) ?? [];

  return (
    <SectionFrame title={heading} action={
      <button type="button" className="set-chip" disabled={adding || data === null} onClick={() => { setAdding(true); setNotice(null); }}>Add a login</button>
    }>
      <div className="set-logins" data-testid="saved-logins">
        <p className="set-prose">Save a website login once, and your agents can sign in there for you. They never see the password, and it is only ever filled in on that site.</p>
        <p className="set-logins__care" role="note">For your safety, do not save your main email or bank login. A web page can trick an agent, and a signed-in agent can do whatever that account allows.</p>
        {data && !data.agentsCanUse ? <p className="set-logins__care" role="note">Agents on this server have no browser yet, so they cannot use a login until an administrator turns that on.</p> : null}
        {notice ? <p className="set-logins__notice" role="status">{notice}</p> : null}
        {failed ? <p className="set-logins__fail" role="alert">{failed}</p> : null}
        {adding ? <AddForm port={port} onCancel={() => setAdding(false)} onSaved={(login) => { setAdding(false); changed(`Saved the login for ${siteName(login.site)}.`); }} /> : null}
        {data === null ? <p className="set-logins__muted">Reading…</p> : null}
        {data && data.logins.length === 0 && !adding ? (
          <p className="set-logins__muted" data-testid="saved-logins-empty">No saved logins yet. Add one here, or ask your agent in WhatsApp to sign in somewhere and it will send you a link.</p>
        ) : null}
        {mine.length > 0 ? <LoginList title={shared.length > 0 ? 'Yours' : null} logins={mine} port={port} now={now} onChanged={changed} /> : null}
        {shared.length > 0 ? <LoginList title="Shared with this space" logins={shared} port={port} now={now} onChanged={changed} /> : null}
      </div>
    </SectionFrame>
  );
}

function LoginList({ title, logins, ...rest }: { title: string | null; logins: SavedLoginView[]; port: SavedLoginsPort; now: number; onChanged(text: string): void }) {
  return <section aria-label={title ?? 'Saved logins'}>
    {title ? <h3 className="set-eyebrow">{title}</h3> : null}
    <ul className="set-logins__list">{logins.map((login) => <LoginRow key={login.id} login={login} {...rest} />)}</ul>
  </section>;
}

type Panel = 'password' | 'name' | 'share' | 'delete' | null;

function LoginRow({ login, port, now, onChanged }: { login: SavedLoginView; port: SavedLoginsPort; now: number; onChanged(text: string): void }) {
  const [panel, setPanel] = useState<Panel>(null);
  const site = siteName(login.site); const isShared = login.visibility === 'space';
  const toggle = (next: Panel) => setPanel((open) => (open === next ? null : next));
  const done = (text: string) => { setPanel(null); onChanged(text); };
  const last = login.uses[0];
  /** Named for its login too: a screen reader lists a page's buttons without their rows. */
  const action = (opens: Exclude<Panel, null>, text: string) => (
    <button type="button" className="set-ghost" aria-expanded={panel === opens} aria-label={`${text} for ${login.label}`} onClick={() => toggle(opens)}>{text}</button>
  );
  return (
    <li className="set-logins__row" data-testid={`saved-login-${login.id}`}>
      <div className="set-logins__head">
        <strong className="set-logins__name">{login.label}</strong>
        <span className="set-logins__tag" data-shared={isShared}>{!login.mine ? `Shared by ${login.ownerName ?? 'a member'}` : isShared ? 'Everyone here' : 'Only you'}</span>
      </div>
      <p className="set-logins__what">{login.label === site ? null : <>{site}<span aria-hidden="true"> · </span></>}{login.username}{login.hasCodeKey ? <><span aria-hidden="true"> · </span>two-step codes on</> : null}</p>
      <p className="set-logins__muted">{last ? `Last used ${relTime(last.at, now)}: ${OUTCOME[last.outcome]}` : login.lastUsedAt ? `Last used ${relTime(login.lastUsedAt, now)}` : 'Not used yet'}</p>
      {login.uses.length > 1 ? <details className="set-logins__uses"><summary>Recent use</summary><ul>{login.uses.map((use) => (
        <li key={use.at}>{relTime(use.at, now)}: {OUTCOME[use.outcome]}{use.by ? `, for ${use.by}` : ''}</li>))}</ul></details> : null}
      <div className="set-logins__actions">
        {login.mine ? <>
          {action('password', 'Change password')}{action('name', 'Rename')}{action('share', isShared ? 'Stop sharing' : 'Share')}
        </> : null}
        {login.canDelete ? action('delete', 'Delete') : null}
      </div>
      {panel === 'password' ? <PasswordForm login={login} port={port} onCancel={() => setPanel(null)} onSaved={() => done(`Saved the new password for ${site}.`)} /> : null}
      {panel === 'name' ? <NameForm login={login} port={port} onCancel={() => setPanel(null)} onSaved={() => done('Renamed.')} /> : null}
      {panel === 'share' ? (
        <Confirm verb={isShared ? 'Stop sharing' : 'Share it'} onCancel={() => setPanel(null)}
          act={async () => { await port.update(login.id, { visibility: isShared ? 'private' : 'space' }); done(isShared ? `Only your agents can use ${login.label} now.` : `Everyone's agents in this space can use ${login.label} now.`); }}>
          {isShared ? 'Other people’s agents can no longer sign in with it. A browser that is already signed in stays signed in.'
            : `Agents of everyone in this space can then sign in to ${site} as ${login.username}. Nobody sees the password.`}
        </Confirm>
      ) : null}
      {panel === 'delete' ? (
        <Confirm verb="Delete login" danger onCancel={() => setPanel(null)} act={async () => { await port.remove(login.id); done(`Deleted the login for ${site}.`); }}>
          Agents can no longer sign in with it. The password at {site} stays the same; change it there if you think someone else has it.
        </Confirm>
      ) : null}
    </li>
  );
}

function Confirm({ verb, danger = false, act, onCancel, children }: { verb: string; danger?: boolean; act(): Promise<void>; onCancel(): void; children: ReactNode }) {
  const { busy, error, run } = useSubmit();
  return <div className="set-logins__panel" role="group" aria-label={verb}>
    <p>{children}</p>
    {error ? <p className="set-logins__fail" role="alert">{error}</p> : null}
    <div className="set-logins__actions">
      <button type="button" className={danger ? 'set-chip set-logins__danger' : 'set-chip'} disabled={busy} onClick={() => { void run(act); }}>{busy ? 'Working…' : verb}</button>
      <button type="button" className="set-ghost" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </div>;
}

/** One request at a time, its error, and the field the server pointed at. */
function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [field, setField] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError(null); setField(null);
    try { await work(); } catch (cause) { if (mounted.current) { setError(messageOf(cause)); setField(fieldOf(cause)); } } finally { if (mounted.current) setBusy(false); }
  };
  const refuse = (text: string, at: string) => { setError(text); setField(at); };
  return { busy, error, field, run, refuse };
}

function Field({ label, hint, invalid, children }: { label: string; hint?: ReactNode; invalid: boolean; children(props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }): ReactNode }) {
  const id = useId();
  return <div className="set-logins__field">
    <label htmlFor={id}>{label}</label>
    {children({ id, ...(hint ? { 'aria-describedby': `${id}-hint` } : {}), ...(invalid ? { 'aria-invalid': true as const } : {}) })}
    {hint ? <p id={`${id}-hint`} className="set-logins__muted">{hint}</p> : null}
  </div>;
}

function PasswordField({ label, value, onChange, invalid, autoFocus = false }: { label: string; value: string; onChange(value: string): void; invalid: boolean; autoFocus?: boolean }) {
  const [shown, setShown] = useState(false);
  return <Field label={label} invalid={invalid}>{(props) => (
    <span className="set-logins__password">
      <input {...props} {...PRIVATE} autoFocus={autoFocus} type={shown ? 'text' : 'password'} maxLength={SAVED_LOGIN_PASSWORD_MAX} value={value} onChange={(event) => onChange(event.target.value)} />
      <button type="button" className="set-ghost" aria-pressed={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>
    </span>)}
  </Field>;
}

function CodeKeyField({ value, onChange, invalid }: { value: string; onChange(value: string): void; invalid: boolean }) {
  return <details className="set-logins__more" open={invalid || undefined}>
    <summary>This site asks for a code from an authenticator app</summary>
    <Field label="Setup key" invalid={invalid} hint="Paste the key the site shows when you turn on two-step sign-in, not a 6-digit code. Your agent can then sign in without asking you. If the site texts you codes, leave this empty: your agent will ask you for each one.">
      {(props) => <input {...props} {...PRIVATE} type="text" maxLength={1024} value={value} onChange={(event) => onChange(event.target.value)} />}
    </Field>
  </details>;
}

function AddForm({ port, onSaved, onCancel }: { port: SavedLoginsPort; onSaved(login: SavedLoginView): void; onCancel(): void }) {
  const [site, setSite] = useState(''); const [username, setUsername] = useState(''); const [password, setPassword] = useState('');
  const [label, setLabel] = useState(''); const [codeKey, setCodeKey] = useState('');
  const [visibility, setVisibility] = useState<SavedLoginVisibility>('private');
  const { busy, error, field, run, refuse } = useSubmit();
  const exact = loginSite(site);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (exact === null) return refuse(/^\s*http:/i.test(site) ? 'That address starts with http://, which is not secure. Use the site’s https:// address.' : 'Enter the address of the sign-in page, for example https://account.example.com.', 'site');
    if (username.trim() === '') return refuse('Enter the username, email or phone number.', 'username');
    if (password === '') return refuse('Enter the password.', 'password');
    const fields: SavedLoginFields = { site: exact, username: username.trim(), password, visibility,
      ...(label.trim() ? { label: label.trim() } : {}), ...(codeKey.trim() ? { codeKey: codeKey.trim() } : {}) };
    void run(async () => { onSaved(await port.save(fields)); });
  };

  return <form className="set-logins__form" aria-label="Add a login" autoComplete="off" noValidate onSubmit={submit}>
    <Field label="Sign-in page address" invalid={field === 'site'} hint={exact ? <>Works only on <strong>{siteName(exact)}</strong>. If you type your password on a different address, use that one.</>
      : 'Open the page where you type your password, and paste its address here.'}>
      {(props) => <input {...props} autoFocus type="url" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="https://account.example.com" maxLength={2048} value={site} onChange={(event) => setSite(event.target.value)} />}
    </Field>
    <Field label="Username, email or phone number" invalid={field === 'username'}>
      {(props) => <input {...props} {...PRIVATE} type="text" maxLength={SAVED_LOGIN_USERNAME_MAX} value={username} onChange={(event) => setUsername(event.target.value)} />}
    </Field>
    <PasswordField label="Password" value={password} onChange={setPassword} invalid={field === 'password'} />
    <CodeKeyField value={codeKey} onChange={setCodeKey} invalid={field === 'codeKey'} />
    <fieldset className="set-logins__who"><legend>Whose agents can use it</legend>
      <label><input type="radio" name="who" checked={visibility === 'private'} onChange={() => setVisibility('private')} />Only mine</label>
      <label><input type="radio" name="who" checked={visibility === 'space'} onChange={() => setVisibility('space')} />Everyone’s in this space</label>
    </fieldset>
    <Field label="Name (optional)" invalid={field === 'label'}>
      {(props) => <input {...props} type="text" autoComplete="off" maxLength={SAVED_LOGIN_LABEL_MAX} placeholder={exact ? siteName(exact) : 'Shown in this list'} value={label} onChange={(event) => setLabel(event.target.value)} />}
    </Field>
    {error ? <p className="set-logins__fail" role="alert">{error}</p> : null}
    <div className="set-logins__actions">
      <button type="submit" className="set-chip" disabled={busy}>{busy ? 'Saving…' : 'Save login'}</button>
      <button type="button" className="set-ghost" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}

function PasswordForm({ login, port, onSaved, onCancel }: { login: SavedLoginView; port: SavedLoginsPort; onSaved(): void; onCancel(): void }) {
  const [password, setPassword] = useState(''); const [codeKey, setCodeKey] = useState(''); const [forget, setForget] = useState(false);
  const { busy, error, field, run, refuse } = useSubmit();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (password === '') return refuse('Enter the password.', 'password');
    void run(async () => {
      await port.save({ site: login.site, username: login.username, password, ...(!forget && codeKey.trim() ? { codeKey: codeKey.trim() } : {}) });
      if (forget) await port.update(login.id, { forgetCodeKey: true });
      onSaved();
    });
  };
  return <form className="set-logins__form" aria-label={`Change password for ${login.label}`} autoComplete="off" noValidate onSubmit={submit}>
    <p className="set-logins__muted">For {login.username} on {siteName(login.site)}. This changes what tm8 saved, not the password at the site.</p>
    <PasswordField label="New password" value={password} onChange={setPassword} invalid={field === 'password'} autoFocus />
    {login.hasCodeKey ? <label className="set-logins__check"><input type="checkbox" checked={forget} onChange={(event) => setForget(event.target.checked)} />Forget the saved two-step key</label> : null}
    {forget ? null : <CodeKeyField value={codeKey} onChange={setCodeKey} invalid={field === 'codeKey'} />}
    {error ? <p className="set-logins__fail" role="alert">{error}</p> : null}
    <div className="set-logins__actions">
      <button type="submit" className="set-chip" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
      <button type="button" className="set-ghost" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}

function NameForm({ login, port, onSaved, onCancel }: { login: SavedLoginView; port: SavedLoginsPort; onSaved(): void; onCancel(): void }) {
  const [label, setLabel] = useState(login.label);
  const { busy, error, field, run, refuse } = useSubmit();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (label.trim() === '') return refuse('Enter a name.', 'label');
    void run(async () => { await port.update(login.id, { label: label.trim() }); onSaved(); });
  };
  return <form className="set-logins__form" aria-label={`Rename ${login.label}`} noValidate onSubmit={submit}>
    <Field label="Name" invalid={field === 'label'}>{(props) => <input {...props} autoFocus type="text" autoComplete="off" maxLength={SAVED_LOGIN_LABEL_MAX} value={label} onChange={(event) => setLabel(event.target.value)} />}</Field>
    {error ? <p className="set-logins__fail" role="alert">{error}</p> : null}
    <div className="set-logins__actions">
      <button type="submit" className="set-chip" disabled={busy}>{busy ? 'Saving…' : 'Save name'}</button>
      <button type="button" className="set-ghost" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}

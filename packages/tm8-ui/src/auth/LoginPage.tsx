/**
 * 1d — SIGN IN: the page everybody meets before the app. It fills the window, or, for a server that was added to this
 * one, the room under the tab bar.
 *
 * Inside the gate it is real: it performs auth.login against the active server and stores the pass. Outside it (the
 * review board) there is no executor, and the same page refuses out loud (`AuthAction`'s `reason`).
 */
import { useId, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { BrandMark } from '../kit';
import ribbon from '../kit/art/ribbon-night.webp';
import { canUseLoopbackAutoOwner, LOCAL_SERVER_ID, readActiveServerId } from '../servers/server-key';
import { AuthAction } from './AuthCard';
import { failureCopy } from './failures';
import { useAuthActions } from './gate-context';
import { SIGN_IN_PASSWORD, SIGN_IN_TOKEN } from './reasons';
import { LOGIN } from './specimen';
import type { FrameProps } from './types';
import './login.css';

export function FrameLogin({ onFrameChange }: FrameProps) {
  const actions = useAuthActions();
  const [withToken, setWithToken] = useState(false);
  const [handle, setHandle] = useState(() => (actions ? actions.account?.handle ?? '' : LOGIN.handle));
  const [password, setPassword] = useState(actions ? '' : LOGIN.password);
  const [shown, setShown] = useState(false);
  const failure = actions?.failure ?? null;

  /* A pass is for one server, so a page for another one than this says which. */
  const server = actions ? readActiveServerId() : LOCAL_SERVER_ID;
  const elsewhere = server !== LOCAL_SERVER_ID;
  /* Only this machine's own server makes an account for somebody it does not know. Any other one is asked for by its admin. */
  const mayCreate = actions !== null && canUseLoopbackAutoOwner(server, globalThis.location?.hostname ?? '');

  /** What was said about the last try is not about what is being typed now. */
  const typing = (set: (value: string) => void) => (value: string) => {
    if (failure) actions?.clearFailure();
    set(value);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (actions && !actions.busy && !withToken) void actions.signIn(handle, password);
  };

  return (
    <div className="auth-door">
      <div className="auth-door__page">
        <div className="auth-door__side">
          <span className="auth-door__brand"><BrandMark /></span>
          <form className="auth-door__form" onSubmit={submit}>
            <h1>{elsewhere ? `Sign in to ${server}` : LOGIN.title}</h1>
            <p className="auth-door__lead">{elsewhere ? LOGIN.leadElsewhere : LOGIN.lead}</p>
            {withToken ? (
              <>
                <Field label={LOGIN.tokenLabel} type="password" autoComplete="off" defaultValue={actions ? '' : LOGIN.token} />
                <AuthAction reason={SIGN_IN_TOKEN}>{LOGIN.tokenAction}</AuthAction>
              </>
            ) : (
              <>
                <Field label={LOGIN.usernameLabel} name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  required value={handle} onChange={(event) => typing(setHandle)(event.target.value)} />
                <Field label={LOGIN.passwordLabel} name="password" type={shown ? 'text' : 'password'} autoComplete="current-password"
                  required value={password} onChange={(event) => typing(setPassword)(event.target.value)} aria-invalid={failure?.kind === 'bad-credentials' || undefined}>
                  <button type="button" data-nav="reveal" aria-label={shown ? 'Hide password' : 'Show password'} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>
                </Field>
                {failure ? (
                  <p className="auth-door__problem" role="status">
                    {failure.kind === 'bad-credentials'
                      ? `This server did not accept @${handle.replace(/^@/, '')} with this password. Check both and try again.`
                      : <><strong>{failureCopy(failure).lead}</strong>{failureCopy(failure).body}</>}
                  </p>
                ) : null}
                {actions
                  ? <button type="submit" className="auth-door__go">{actions.busy ? LOGIN.busyAction : LOGIN.passwordAction}</button>
                  : <AuthAction reason={SIGN_IN_PASSWORD}>{LOGIN.passwordAction}</AuthAction>}
              </>
            )}
            <button type="button" className="auth-door__other" data-nav="mode" onClick={() => setWithToken(!withToken)}>
              {withToken ? LOGIN.toPassword : LOGIN.toToken}
            </button>
          </form>
          {mayCreate
            ? <p className="auth-door__foot"><button type="button" className="auth-door__other" data-nav="frame" onClick={() => onFrameChange?.('1a')}>{LOGIN.toCreateAnother}</button></p>
            : <p className="auth-door__foot">{LOGIN.noAccount}</p>}
        </div>
        <div className="auth-door__art"><img src={ribbon} alt="" width={906} height={1776} /></div>
      </div>
    </div>
  );
}

function Field({ label, children, ...input }: { label: string; children?: ReactNode } & ComponentProps<'input'>) {
  const id = useId();
  return (
    <div className="auth-door__field">
      <label htmlFor={id}>{label}</label>
      <div><input id={id} type="text" {...input} />{children}</div>
    </div>
  );
}

// @vitest-environment jsdom
/** SIGNING IN, the page: what it sends, what it says when that is refused, and which server it is for. The whole way in is in `gate.test.tsx`. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTIVE_SERVER_KEY } from '../servers/server-key';
import { AuthFlow, AuthGate } from './index';
import { AuthActionsContext, type AuthActions } from './gate-context';
import type { AuthFailure } from './session';

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

function mount(over: Partial<AuthActions> = {}) {
  const actions = {
    signIn: vi.fn(async () => true), clearFailure: vi.fn(), createAccount: vi.fn(), claimNode: vi.fn(), signOut: vi.fn(),
    nodeClaim: null, failure: null, busy: false, account: null, accounts: [], ...over,
  } as unknown as AuthActions;
  render(<AuthActionsContext.Provider value={actions}><AuthFlow initialFrame="1d" onDone={() => {}} /></AuthActionsContext.Provider>);
  return actions;
}
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const send = () => fireEvent.submit(field('Username').form!);

describe('signing in', () => {
  it('is a form, so Enter sends it and a password manager knows its fields', () => {
    const { signIn } = mount();
    expect([field('Username').autocomplete, field('Password').autocomplete]).toEqual(['username', 'current-password']);
    expect((screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement).type).toBe('submit');
    type('Username', 'ada');
    type('Password', 'correct horse');
    send();
    expect(signIn).toHaveBeenCalledExactlyOnceWith('ada', 'correct horse');
  });

  it('is not sent a second time while the first is on its way', () => {
    const { signIn } = mount({ busy: true });
    expect(screen.getByRole('button', { name: 'Signing in…' })).toBeTruthy();
    send();
    expect(signIn).not.toHaveBeenCalled();
  });

  it('shows what was typed when asked to, and hides it again', () => {
    mount();
    expect(field('Password').type).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(field('Password').type).toBe('text');
    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(field('Password').type).toBe('password');
  });

  it.each<[AuthFailure, string]>([
    [{ kind: 'bad-credentials' }, 'This server did not accept @ada with this password. Check both and try again.'],
    [{ kind: 'server-unreachable', message: 'Failed to fetch' }, 'The server did not answer — Failed to fetch. Nothing was created or signed in.'],
  ])('says what went wrong until something else is typed: %o', (failure, words) => {
    const { clearFailure } = mount({ failure, account: { handle: 'ada' } as never });
    expect(screen.getByRole('status').textContent).toBe(words);
    expect(field('Password').getAttribute('aria-invalid')).toBe(failure.kind === 'bad-credentials' ? 'true' : null);
    type('Password', 'another');
    expect(clearFailure).toHaveBeenCalledOnce();
  });

  it('names the server it is for when that is not this one, and whom to ask for an account there', () => {
    mount();
    expect(screen.getByRole('heading').textContent).toBe('Sign in to tm8');
    expect(screen.getByRole('button', { name: 'Create another account' })).toBeTruthy();
    cleanup();
    localStorage.setItem(ACTIVE_SERVER_KEY, 'staging');
    mount();
    expect(screen.getByRole('heading').textContent).toBe('Sign in to staging');
    expect(screen.queryByRole('button', { name: 'Create another account' })).toBeNull();
    expect(screen.getByText('No account yet? Ask your tm8 admin.')).toBeTruthy();
  });

  it('says at once that a token does not work here', () => {
    const { signIn } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Use an access token' }));
    expect(screen.getByRole('button', { name: 'Sign in with token' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('This build of tm8 cannot sign in with a token — use your username and password')).toBeTruthy();
    fireEvent.submit(field('Access token').form!);
    expect(signIn).not.toHaveBeenCalled();
  });
});

it('the reason somebody is asked to sign in wears the look of the page, light or dark', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  render(<AuthGate initialFrame="1d" signedOutBanner={<p>You have been invited</p>}><p>The app</p></AuthGate>);
  await waitFor(() => expect(screen.getByText('You have been invited').closest('.cv2-root')).not.toBeNull());
  expect(screen.getByRole('heading').compareDocumentPosition(screen.getByText('You have been invited'))).toBe(Node.DOCUMENT_POSITION_PRECEDING);
});

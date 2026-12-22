// @vitest-environment jsdom
/** Settings, Secure vault, as a person uses it: labels and buttons only, over a stand-in for the server. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollabError, type SavedLoginView } from '@tm8/contract';
import { SavedLoginsSection } from './SavedLoginsSection';
import { createSavedLoginsPort, type SavedLoginsPort } from './port';

afterEach(cleanup);

const PASSWORD = 'typed-sentinel';
const login = (extra: Partial<SavedLoginView> = {}): SavedLoginView => ({ id: 'l1', label: 'Shop', site: 'https://account.shop.com', username: 'me@example.com', visibility: 'private',
  hasCodeKey: false, mine: true, canDelete: true, ownerName: 'Tarkesh', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', lastUsedAt: null, uses: [], ...extra });

function setup(logins: SavedLoginView[] = [], extra: Partial<SavedLoginsPort> & { agentsCanUse?: boolean } = {}) {
  const state = { logins };
  const port = {
    list: vi.fn(async () => ({ logins: state.logins, agentsCanUse: extra.agentsCanUse ?? true })),
    save: vi.fn(async (fields: { site: string; username: string }) => { const saved = login({ id: 'new', label: 'account.shop.com', site: fields.site, username: fields.username }); state.logins = [...state.logins.filter(l => l.id !== 'l1'), saved]; return saved; }),
    update: vi.fn(async (_id: string, change: object) => { state.logins = state.logins.map(l => ({ ...l, ...change })); return state.logins[0]!; }),
    remove: vi.fn(async (id: string) => { state.logins = state.logins.filter(l => l.id !== id); }),
    ...extra,
  };
  render(<SavedLoginsSection port={port as unknown as SavedLoginsPort} />);
  return port;
}
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('adding a login', () => {
  it('says where it will work, saves it once, and keeps nothing that was typed', async () => {
    const port = setup(); await screen.findByTestId('saved-logins-empty'); press('Add a login');
    type('Sign-in page address', 'https://www.shop.com/login?x=1'); expect(screen.getByText('shop.com')).toBeTruthy();
    type('Sign-in page address', 'https://account.shop.com/login?x=1'); expect(screen.getByText(/Works only on/).textContent).toContain('account.shop.com');
    type('Username, email or phone number', ' me@example.com '); type('Password', PASSWORD);
    fireEvent.click(screen.getByLabelText('Everyone’s in this space')); press('Save login');
    expect((await screen.findByRole('status')).textContent).toBe('Saved the login for account.shop.com.');
    expect(port.save.mock.calls).toEqual([[{ site: 'https://account.shop.com', username: 'me@example.com', password: PASSWORD, visibility: 'space' }]]);
    expect(screen.queryByLabelText('Password')).toBeNull(); expect(document.body.innerHTML).not.toContain(PASSWORD);
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href])).not.toContain(PASSWORD);
  });

  it('refuses a missing or unsafe field before anything is sent, and points at it', async () => {
    const port = setup(); await screen.findByTestId('saved-logins-empty'); press('Add a login');
    for (const [site, message] of [['', /address of the sign-in page/], ['my bank', /address of the sign-in page/], ['http://shop.com', /not secure/]] as const) {
      type('Sign-in page address', site); press('Save login'); expect(screen.getByRole('alert').textContent).toMatch(message);
      expect(screen.getByLabelText('Sign-in page address').getAttribute('aria-invalid')).toBe('true');
    }
    type('Sign-in page address', 'shop.com'); press('Save login'); expect(screen.getByRole('alert').textContent).toBe('Enter the username, email or phone number.');
    type('Username, email or phone number', 'me'); press('Save login'); expect(screen.getByRole('alert').textContent).toBe('Enter the password.');
    expect(port.save).not.toHaveBeenCalled();
  });

  it('shows the server\'s reason next to the field it names, and keeps the form', async () => {
    const save = vi.fn(async () => { throw new CollabError('invalid_input', 'That is not an authenticator setup key.', { details: { field: 'codeKey' } }); });
    setup([], { save }); await screen.findByTestId('saved-logins-empty'); press('Add a login');
    type('Sign-in page address', 'shop.com'); type('Username, email or phone number', 'me'); type('Password', PASSWORD); type('Setup key', '482913'); press('Save login');
    expect((await screen.findByRole('alert')).textContent).toBe('That is not an authenticator setup key.');
    expect(screen.getByLabelText('Setup key').getAttribute('aria-invalid')).toBe('true');
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe(PASSWORD);
  });

  it('hides the password until asked, and keeps password managers out', async () => {
    setup(); await screen.findByTestId('saved-logins-empty'); press('Add a login');
    const input = screen.getByLabelText('Password'); expect(input.getAttribute('type')).toBe('password'); expect(input.getAttribute('autocomplete')).toBe('off'); expect(input.hasAttribute('data-1p-ignore')).toBe(true);
    press('Show'); expect(input.getAttribute('type')).toBe('text'); press('Hide'); expect(input.getAttribute('type')).toBe('password');
  });
});

describe('a saved login', () => {
  it('shows what it is and how it was used, and offers no way to see the password', async () => {
    setup([login({ hasCodeKey: true, lastUsedAt: new Date().toISOString(), uses: [{ at: new Date().toISOString(), outcome: 'signed_in', by: 'Tarkesh', workSessionId: 's', chatId: null }, { at: '2026-12-01T00:00:00Z', outcome: 'not_signed_in', by: 'Bhargav', workSessionId: null, chatId: 'c' }] })]);
    const row = await screen.findByTestId('saved-login-l1');
    for (const text of ['Shop', 'Only you', 'account.shop.com', 'me@example.com', 'two-step codes on', 'just now: signed in', 'the site refused it, for Bhargav']) expect(row.textContent).toContain(text);
    expect(within(row).getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual(['Change password for Shop', 'Rename for Shop', 'Share for Shop', 'Delete for Shop']);
  });

  it('changes the password for the same site and username, and can forget the two-step key', async () => {
    const port = setup([login({ hasCodeKey: true })]); await screen.findByTestId('saved-login-l1'); press(/^Change password/);
    type('New password', PASSWORD); fireEvent.click(screen.getByLabelText('Forget the saved two-step key')); press('Save password');
    await screen.findByRole('status');
    expect(port.save.mock.calls).toEqual([[{ site: 'https://account.shop.com', username: 'me@example.com', password: PASSWORD }]]); expect(port.update.mock.calls).toEqual([['l1', { forgetCodeKey: true }]]);
    expect(document.body.innerHTML).not.toContain(PASSWORD);
  });

  it('renames; and asks before sharing and deleting', async () => {
    const port = setup([login()]); await screen.findByTestId('saved-login-l1');
    press(/^Rename/); type('Name', 'My shop'); press('Save name'); await waitFor(() => expect(port.update).toHaveBeenCalledWith('l1', { label: 'My shop' }));
    await screen.findByText('My shop'); press(/^Share/); expect(port.update).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('group', { name: 'Share it' }).textContent).toContain('sign in to account.shop.com as me@example.com'); press('Share it');
    await waitFor(() => expect(port.update).toHaveBeenLastCalledWith('l1', { visibility: 'space' })); await screen.findByText('Everyone here');
    press(/^Delete for/); expect(port.remove).not.toHaveBeenCalled(); press('Cancel'); press(/^Delete for/); press('Delete login');
    await screen.findByTestId('saved-logins-empty'); expect(port.remove.mock.calls).toEqual([['l1']]);
  });

  it('that someone else shared can be used, not changed', async () => {
    setup([login(), login({ id: 'l2', label: 'Team', mine: false, canDelete: false, visibility: 'space', ownerName: 'Bhargav', username: 'b•••v@example.com' })]);
    const row = await screen.findByTestId('saved-login-l2'); expect(row.textContent).toContain('Shared by Bhargav'); expect(within(row).queryAllByRole('button')).toEqual([]);
    expect(screen.getByRole('heading', { name: 'Shared with this space' })).toBeTruthy();
  });
});

it('says so when agents here have no browser, and when the list cannot be read', async () => {
  setup([], { agentsCanUse: false }); expect(await screen.findByText(/have no browser yet/)).toBeTruthy();
  const list = vi.fn(async () => { throw new CollabError('forbidden', 'Saved logins are managed by a person signed in to tm8 in a browser.'); });
  setup([], { list }); expect((await screen.findByTestId('saved-logins-error')).textContent).toContain('managed by a person');
});

it('asks only the server\'s saved-logins route', async () => {
  const callPath = vi.fn(async () => ({ logins: [], agentsCanUse: true })); const port = createSavedLoginsPort({ callPath } as never, 'space/1');
  await port.list(); await port.save({ site: 's', username: 'u', password: 'p' }); await port.update('id/1', { visibility: 'space' }); await port.remove('id/1');
  expect(callPath.mock.calls).toEqual([['GET', '/v2/spaces/space%2F1/saved-logins'], ['POST', '/v2/spaces/space%2F1/saved-logins', { body: { site: 's', username: 'u', password: 'p' } }],
    ['PATCH', '/v2/saved-logins/id%2F1', { body: { visibility: 'space' } }], ['DELETE', '/v2/saved-logins/id%2F1']]);
});

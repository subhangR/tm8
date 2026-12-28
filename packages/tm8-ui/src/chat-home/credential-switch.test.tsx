// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChatHomeScreen } from './ChatHomeScreen';
import { ChatCredentialPicker } from './ChatCredentialPicker';
import { pickModel } from './composer/pick-model.test-support';
import { CHAT_HOME_FIXTURE_THREAD, createChatHomeFixturePort } from './fixtures';
import type { ChatCredentialSelection } from '@tm8/contract';
import { modelCatalog } from '../domain/model-catalog';

afterEach(cleanup);

type View = ReturnType<typeof render>;
/** The login is a row of "This chat", picked from its own list. */
function openSettings(view: View) {
  if (!view.queryByTestId('tch-credentials')) fireEvent.click(view.getByTestId('tch-settings'));
}
function chooseCredential(view: View, value: string) {
  openSettings(view);
  fireEvent.click(view.getByTestId('tch-credentials'));
  fireEvent.click(view.getByTestId(`tch-credentials-${value}`));
}
function credentialOf(view: View) {
  openSettings(view);
  return view.getByTestId('tch-credentials-value').textContent;
}
const SPACE = '019f0000-0000-7000-8000-000000000090';
const models = [{ model: 'claude-sonnet-4-5', label: 'Sonnet 4.5', provider: 'Anthropic', agentTool: 'claude-code' }];

it('offers a credential choice before the first chat message', async () => {
  const { port } = createChatHomeFixturePort([]);
  const create = vi.fn(port.startThread.create);
  const view = render(<ChatHomeScreen port={{ ...port, startThread: { ...port.startThread, create } }} spaceId={SPACE} models={models} />);
  await waitFor(() => expect(view.getByTestId('tch-model')).toBeTruthy());
  chooseCredential(view, 'member');
  const composer = view.getByLabelText('Message the chat agent');
  fireEvent.change(composer, { target: { value: 'Use my account' } });
  fireEvent.keyDown(composer, { key: 'Enter' });
  await waitFor(() => expect(create).toHaveBeenCalled());
  expect(create.mock.calls[0]![0].credentialSelection).toEqual({ source: 'member' });
});

it('saves a credential change on an existing chat, including during a turn', async () => {
  const { port } = createChatHomeFixturePort();
  const setCredentials = vi.fn(async input => input.credentialSelection as ChatCredentialSelection);
  const view = render(<ChatHomeScreen port={{ ...port, setCredentials }} spaceId={SPACE} models={models}
    routeThreadId={CHAT_HOME_FIXTURE_THREAD.summary.rootId} />);
  await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Sonnet'));
  chooseCredential(view, 'node');
  await waitFor(() => expect(setCredentials).toHaveBeenCalledWith({
    chatId: CHAT_HOME_FIXTURE_THREAD.summary.rootId, credentialSelection: { source: 'node' },
  }));
  await waitFor(() => expect(credentialOf(view)).toBe('This server’s'));
});

it('keeps the prior selection and shows a policy refusal', async () => {
  const { port } = createChatHomeFixturePort();
  const view = render(<ChatHomeScreen port={{ ...port, setCredentials: async () => { throw new Error('Server credential forbidden'); } }}
    spaceId={SPACE} models={models} routeThreadId={CHAT_HOME_FIXTURE_THREAD.summary.rootId} />);
  await waitFor(() => expect(view.getByTestId('tch-model').textContent).toContain('Sonnet'));
  chooseCredential(view, 'node');
  const notice = await view.findByRole('alert');
  expect(notice.textContent).toContain('The login did not change.');
  // The server's sentence is one press away.
  expect(notice.textContent).not.toContain('Server credential forbidden');
  fireEvent.click(within(notice).getByRole('button', { name: 'Details' }));
  expect(notice.textContent).toContain('Server credential forbidden');
  expect(credentialOf(view)).toBe('Automatic');
});

it('lists named space credentials and prevents backend models from choosing a server account', async () => {
  const { port } = createChatHomeFixturePort();
  const changed = vi.fn();
  const view = render(<ChatCredentialPicker port={{ ...port, credentialOptions: async () => [{ id: SPACE, label: 'Shared account' }] }}
    spaceId={SPACE} value={{ source: 'auto' }} onChange={changed} backendKeyOnly={false} />);
  fireEvent.click(view.getByTestId('tch-credentials'));
  await waitFor(() => expect(view.getByText('Shared account')).toBeTruthy());
  fireEvent.click(view.getByTestId(`tch-credentials-space:${SPACE}`));
  expect(changed).toHaveBeenCalledWith({ source: 'space', credentialId: SPACE });
  view.rerender(<ChatCredentialPicker port={port} spaceId={SPACE} value={{ source: 'auto' }} onChange={changed} backendKeyOnly />);
  fireEvent.click(view.getByTestId('tch-credentials'));
  expect(view.queryByTestId('tch-credentials-node')).toBeNull();
  expect(view.queryByTestId('tch-credentials-space')).toBeNull();
  expect(view.queryByText('Shared account')).toBeNull();
  expect(view.getByTestId('tch-credentials-member')).toBeTruthy();
});

it.each([
  ['kimi-k3', 'Moonshot', 'claude-code'],
  ['grok-4.7', 'Grok', 'codex'],
  ['gemini-4-hydrogen-medium', 'Antigravity', 'antigravity'],
])('shows only personal credentials for %s without loading shared accounts', async (model, provider, agentTool) => {
  const { port } = createChatHomeFixturePort([]);
  const credentialOptions = vi.fn(async () => []);
  const view = render(<ChatHomeScreen port={{ ...port, credentialOptions }} spaceId={SPACE}
    models={[{ model, provider, label: provider, agentTool }]} />);
  await view.findByTestId('tch-model');
  fireEvent.click(view.getByTestId('tch-settings'));
  fireEvent.click(view.getByTestId('tch-credentials'));
  expect(view.getByTestId('tch-credentials-auto')).toBeTruthy();
  expect(view.getByTestId('tch-credentials-member')).toBeTruthy();
  expect(view.queryByTestId('tch-credentials-node')).toBeNull();
  expect(view.queryByTestId('tch-credentials-space')).toBeNull();
  expect(credentialOptions).not.toHaveBeenCalled();
});

it.each([
  'grok-4.7', 'grok-4.6', 'gemini-4-hydrogen-medium', 'gemini-4-neon-medium',
  'gemini-4-carbon-medium', 'kimi-k3', 'kimi-k2.6',
])('starts a new chat on %s with its own automatic credential choice', async (model) => {
  const { port } = createChatHomeFixturePort([]);
  const create = vi.fn(port.startThread.create);
  const view = render(<ChatHomeScreen port={{ ...port, startThread: { ...port.startThread, create } }}
    spaceId={SPACE} models={modelCatalog('local')} newChatSeed={{ model: 'gpt-6-astra' }} />);
  await view.findByTestId('tch-model');
  chooseCredential(view, 'node');
  expect(credentialOf(view)).toBe('This server’s');

  pickModel(view, model);
  expect(credentialOf(view)).toBe('Automatic');
  const composer = view.getByLabelText('Message the chat agent');
  fireEvent.change(composer, { target: { value: 'Use this model for a new chat.' } });
  fireEvent.keyDown(composer, { key: 'Enter' });
  await waitFor(() => expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    model, credentialSelection: { source: 'auto' },
  })));
});

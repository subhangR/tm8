// @vitest-environment jsdom
/** ADDING A SERVER has two doors, the menu of the space and Search, and one window behind both. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { retiredWordsIn } from '../domain';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { createMemoryTarget } from '../routes';
import { AddServerDialog, type AddServerInput } from '../servers';
import { resetNav } from '../stores/navStore';
import { NAVIGATOR_STORAGE_KEY } from '../tab-workspace/view/navigatorFlag';
import { GateApp } from './GateApp';

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.localStorage.setItem(NAVIGATOR_STORAGE_KEY, 'rail');
  resetNav();
});
afterEach(cleanup);

async function open(onAddServer?: () => Promise<void>) {
  render(<GateApp routerTarget={createMemoryTarget(`#/s/${FIXTURE_SPACE_ID}/home`)} {...(onAddServer ? { onAddServer } : {})} />);
  await screen.findByTestId('home', undefined, { timeout: 8_000 });
}
async function search(words: string) {
  fireEvent.click(screen.getByTestId('search-button'));
  const found = within(await screen.findByTestId('command-palette'));
  fireEvent.change(found.getByRole('combobox'), { target: { value: words } });
  return found;
}
const windows = () => screen.queryAllByRole('dialog', { name: 'Add a server' });

it('opens the same window from the menu of the space and from Search', async () => {
  await open(vi.fn(async () => undefined));
  fireEvent.click(screen.getByLabelText(/^Space:/));
  fireEvent.click(await screen.findByText('Add a server'));
  await waitFor(() => expect(windows()).toHaveLength(1));
  const fields = within(windows()[0]!).getAllByRole('textbox').length;
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => expect(windows()).toHaveLength(0));

  const found = await search('add a server');
  fireEvent.keyDown(found.getByRole('combobox'), { key: 'Enter' });
  await waitFor(() => expect(windows()).toHaveLength(1));
  expect(within(windows()[0]!).getAllByRole('textbox')).toHaveLength(fields);
  expect(screen.queryByTestId('command-palette')).toBeNull();
});

it('sends what was typed, says in the window why it was refused, and stays open until it is done', async () => {
  const add = vi.fn(async (_: AddServerInput): Promise<unknown> => undefined);
  add.mockRejectedValueOnce(new Error('A server with this name is in the space already.')).mockRejectedValueOnce(new Error('tm8 returned HTTP 502')).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  const onDismiss = vi.fn();
  render(<AddServerDialog open onDismiss={onDismiss} onAdd={add} />);
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const send = async () => {
    fireEvent.submit(windows()[0]!);
    return (await screen.findByRole('alert')).textContent;
  };
  /* What cannot be right is said before anything is sent. */
  type('Name', '1st server');
  expect(await send()).toContain('This name does not work');
  type('Name', 'Staging');
  type('Address', 'https://tm8.example.com/spaces');
  expect(await send()).toContain('This address does not work');
  expect(add).not.toHaveBeenCalled();
  /* Then the server's word, whatever it is. */
  type('Address', 'https://tm8.example.com');
  type('User name, if you like', 'ada');
  expect(await send()).toContain('A server with this name is in the space already.');
  expect(add).toHaveBeenLastCalledWith({ name: 'staging', baseUrl: 'https://tm8.example.com', username: 'ada' });
  await waitFor(async () => expect(await send()).toContain('The server gave no reason.'));
  await waitFor(async () => expect(await send()).toContain('It did not answer.'));
  expect(onDismiss).not.toHaveBeenCalled();
  fireEvent.submit(windows()[0]!);
  await waitFor(() => expect(onDismiss).toHaveBeenCalledOnce());
  expect(retiredWordsIn(windows()[0]!.textContent!)).toEqual([]);
});

it('is offered by neither where a server cannot be added', async () => {
  await open();
  fireEvent.click(screen.getByLabelText(/^Space:/));
  expect((await screen.findByText('Add a server')).closest('button')!.getAttribute('aria-disabled')).toBe('true');
  fireEvent.keyDown(window, { key: 'Escape' });
  const found = await search('add a server');
  expect(found.queryAllByTestId('palette-row')).toHaveLength(0);
});

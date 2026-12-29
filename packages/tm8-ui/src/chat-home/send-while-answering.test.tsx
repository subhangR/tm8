// @vitest-environment jsdom
/**
 * THE NEXT MESSAGE, WHILE AN ANSWER IS WRITTEN. On a phone Return is a new line, so what
 * the button at the end of the row does decides whether anything can be sent at all.
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MobileSurfaceProvider } from '../mobile';
import { ChatHomeScreen } from './ChatHomeScreen';
import { CHAT_HOME_FIXTURE_THREAD, createChatHomeFixturePort } from './fixtures';
import type { ChatHomePort, ChatModelOption, ChatThreadDetail } from './types';

const MODELS: ChatModelOption[] = [{ model: 'claude-sonnet-4-5', label: 'Sonnet 4.5', provider: 'Anthropic', agentTool: 'claude-code' }];
const answering: ChatThreadDetail = { ...CHAT_HOME_FIXTURE_THREAD, summary: { ...CHAT_HOME_FIXTURE_THREAD.summary, state: 'streaming' } };
const NEXT = 'And the price list?';

let now = 1_000_000;
beforeEach(() => { vi.spyOn(Date, 'now').mockImplementation(() => now); });
afterEach(() => { vi.restoreAllMocks(); cleanup(); document.body.innerHTML = ''; });

async function open(phone: boolean, more: Partial<ChatHomePort> = {}) {
  const { port, controls } = createChatHomeFixturePort([answering]);
  const interrupt = vi.fn(async () => undefined);
  const screen = (
    <ChatHomeScreen port={{ ...port, interrupt, ...more } as ChatHomePort} spaceId="019f0000-0000-7000-8000-000000000090" models={MODELS}
      routeThreadId={CHAT_HOME_FIXTURE_THREAD.summary.rootId} />
  );
  const host = document.body.appendChild(document.createElement('div'));
  const view = render(phone ? <MobileSurfaceProvider sheetHost={host}>{screen}</MobileSurfaceProvider> : screen);
  await waitFor(() => expect(view.getByTestId('tch-send-working')).toBeTruthy());
  const field = view.getByLabelText('Message the chat agent') as HTMLTextAreaElement;
  const end = () => [...view.container.querySelectorAll('.tch-send')].map((button) => button.getAttribute('aria-label'));
  const type = (value: string) => fireEvent.change(field, { target: { value } });
  const press = async (name: string) => { await act(async () => { fireEvent.click(view.getByRole('button', { name })); }); };
  return { view, field, end, type, press, interrupt, posts: controls.posts };
}

describe.each([['a phone', true], ['a laptop', false]])('on %s', (_name, phone) => {
  it('an empty field offers Stop; with words in it the same place sends, and Stop stands beside it', async () => {
    const { end, type, press, interrupt, posts } = await open(phone);
    expect(end()).toEqual(['Stop this answer']);
    type(NEXT);
    expect(end()).toEqual(['Stop this answer', 'Send']);
    type('   ');
    expect(end()).toEqual(['Stop this answer']);

    type(NEXT);
    await press('Stop this answer');
    expect(interrupt).toHaveBeenCalledTimes(1);
    expect(posts).toEqual([]);
  });

  it('sends the words without stopping the answer, and a double tap stops nothing either', async () => {
    const { field, end, type, press, interrupt, posts } = await open(phone);
    type(NEXT);
    await press('Send');
    expect(posts.map(({ body }) => body)).toEqual([NEXT]);
    expect(field.value).toBe('');
    // The place is Stop again at once; the second tap of a double tap lands on it.
    expect(end()).toEqual(['Stop this answer']);
    now += 200;
    await press('Stop this answer');
    expect(interrupt).not.toHaveBeenCalled();
    now += 400;
    await press('Stop this answer');
    expect(interrupt).toHaveBeenCalledTimes(1);
  });
});

it('a server that cannot stop an answer still takes the next message', async () => {
  const { end, type, press, posts } = await open(true, { interrupt: undefined });
  type(NEXT);
  expect(end()).toEqual(['Forge is answering', 'Send']);
  await press('Send');
  expect(posts).toHaveLength(1);
});

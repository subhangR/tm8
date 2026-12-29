// @vitest-environment jsdom
/**
 * THE BOX OF A NEW CHAT ON HOME (`NewChatBox`): the chat's own box and nothing else, the
 * words with the page, and no keyboard taken by itself.
 */
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import type { Seam } from '../data/seam';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { NewChatBox } from './NewChatBox';

afterEach(() => { cleanup(); localStorage.clear(); });

const field = () => screen.getByLabelText('Message the chat agent') as HTMLTextAreaElement;

/** A page that holds the words and can turn the box into something else and back, as Home does. */
function Page({ seam, onStarted, autoFocus }: { seam: Seam; onStarted: (id: EntityId) => void; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const [chat, setChat] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setChat(!chat)}>turn</button>
      <p data-testid="words">{text}</p>
      {chat ? <NewChatBox seam={seam} spaceId={FIXTURE_SPACE_ID} nodeKey="local" text={text} onTextChange={setText} onStarted={onStarted} {...(autoFocus ? { autoFocus } : {})} /> : null}
    </>
  );
}

async function mount({ seam = createFixtureSeam() as Seam, ...rest }: { seam?: Seam; autoFocus?: boolean } = {}) {
  const onStarted = vi.fn();
  render(<Page seam={seam} onStarted={onStarted} {...rest} />);
  await screen.findByLabelText('Message the chat agent');
  // Who answers and the model are read: the box can send.
  await waitFor(() => expect(screen.getByTestId('tch-settings').textContent).toMatch(/talks it through/));
  return { onStarted, seam };
}

describe('the box alone', () => {
  it('is the box and nothing around it, and leaves the keyboard where it is', async () => {
    await mount();
    expect(screen.getByTestId('chat-box').querySelector('.tch-transcript, .tch-welcome, header, h1')).toBeNull();
    expect(screen.getByTestId('tch-model')).toBeTruthy();
    expect(screen.getByTestId('tch-add')).toBeTruthy();
    // No question stands over it, so the field asks it.
    expect(field().placeholder).toMatch(/^What should .+ do\?$/);
    expect(document.activeElement).toBe(document.body);
  });

  it('starts a chat on Enter and hands it to the page', async () => {
    const { onStarted, seam } = await mount();
    const start = vi.spyOn(seam.commands, 'startChat');
    fireEvent.change(field(), { target: { value: 'Water the roses.' } });
    expect(screen.getByTestId('words').textContent).toBe('Water the roses.');
    fireEvent.keyDown(field(), { key: 'Enter' });
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0]![0]).toMatchObject({ body: 'Water the roses.' });
    expect(onStarted.mock.calls[0]![0]).toEqual(expect.any(String));
    expect(screen.getByTestId('words').textContent).toBe('');
    // Still only a box: the chat opens where the page takes it.
    expect(document.querySelector('.tch-transcript')).toBeNull();
  });

  it('says under the box why a chat did not start, and gives the words back', async () => {
    const seam = createFixtureSeam() as Seam;
    seam.commands.startChat = async () => { throw new Error('no'); };
    const { onStarted } = await mount({ seam });
    fireEvent.change(field(), { target: { value: 'Water the roses.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Your message was not sent.');
    expect(field().value).toBe('Water the roses.');
    expect(screen.getByTestId('words').textContent).toBe('Water the roses.');
    expect(onStarted).not.toHaveBeenCalled();
  });

  it('keeps the words when the page turns to something else and back, and takes the keyboard behind them when asked', async () => {
    await mount({ autoFocus: true });
    fireEvent.change(field(), { target: { value: 'Water the roses' } });
    fireEvent.click(screen.getByText('turn'));
    expect(screen.queryByTestId('chat-box')).toBeNull();
    expect(screen.getByTestId('words').textContent).toBe('Water the roses');
    await act(async () => { fireEvent.click(screen.getByText('turn')); });
    await waitFor(() => expect(document.activeElement).toBe(field()));
    expect(field().value).toBe('Water the roses');
    expect(field().selectionStart).toBe('Water the roses'.length);
  });
});

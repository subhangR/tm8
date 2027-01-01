// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Mic } from './Mic';
import { wordsToText } from './listen';
import type { FromSpeech, ToSpeech, Word } from './speech/messages';
import { dictation } from './state';

const microphone = vi.hoisted(() => ({ open: 0, closed: 0, refuse: null as string | null, sound: null as null | ((one: Float32Array) => void) }));
vi.mock('./microphone', () => ({
  openMicrophone: async (onSound: (one: Float32Array) => void) => {
    if (microphone.refuse) throw Object.assign(new Error('no'), { name: microphone.refuse });
    microphone.open += 1;
    microphone.sound = onSound;
    return { close: () => { microphone.closed += 1; } };
  },
}));
const here = vi.hoisted(() => ({ missing: false }));
vi.mock('./packs', async (real) => {
  const all = await real<typeof import('./packs')>();
  return { ...all, missing: async (language: 'en') => (here.missing ? all.piecesOf(language) : []) };
});

class Speech {
  static now: Speech | null = null;
  said: ToSpeech[] = [];
  onmessage: ((event: { data: FromSpeech }) => void) | null = null;
  constructor() { Speech.now = this; }
  postMessage(message: ToSpeech) { this.said.push(message); }
  terminate() { /* gone */ }
  get run() { return this.said.reduce((run, one) => (one.type === 'start' ? one.run : run), 0); }
  says(message: FromSpeech) { act(() => this.onmessage?.({ data: message })); }
  hears(sure: string[], open: string[]) { const words = (all: string[]): Word[] => all.map((text) => ({ text })); this.says({ type: 'words', run: this.run, sure: words(sure), open: words(open) }); }
}
const speech = () => Speech.now!;

function Box({ sent, sends = true }: { sent(text: string): void; sends?: boolean }) {
  const [text, setText] = useState('');
  return (
    <form onSubmit={(event) => { event.preventDefault(); sent(text); setText(''); }}>
      <div className="dt-host">
        <textarea aria-label="Box" value={text} onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && sends) { event.preventDefault(); event.currentTarget.form!.requestSubmit(); } }} />
        <Mic />
      </div>
      <button type="submit">Send</button>
    </form>
  );
}
const box = () => screen.getByLabelText<HTMLTextAreaElement>('Box');
const phase = () => dictation.getState().phase;
async function speaking(sends = true) {
  const sent = vi.fn();
  render(<Box sent={sent} sends={sends} />);
  fireEvent.click(screen.getByTestId('mic'));
  await waitFor(() => expect(phase()).toBe('hearing'));
  return sent;
}

beforeEach(() => {
  Object.assign(microphone, { open: 0, closed: 0, refuse: null });
  here.missing = false;
  vi.stubGlobal('Worker', Speech);
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('AudioWorkletNode', class {});
  vi.stubGlobal('DecompressionStream', class {});
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => undefined } });
});
afterEach(async () => { const { close } = await import('./listen'); act(() => { close(); }); if (phase() !== 'off') speech().says({ type: 'ended', run: speech().run }); cleanup(); vi.unstubAllGlobals(); });

describe('speaking into a field', () => {
  it('writes the words while they are said, and sends nothing by itself', async () => {
    const sent = await speaking();
    speech().hears([], ['There', 'is']);
    expect(box().value).toBe('There is');
    speech().hears(['There', 'was', 'little.'], ['Ask', 'Jeff...']);
    expect(box().value).toBe('There was little. Ask Jev');
    expect(sent).not.toHaveBeenCalled();
  });

  it('Escape closes the microphone at once, and the last words still come', async () => {
    await speaking();
    speech().hears([], ['hello']);
    fireEvent.keyDown(box(), { key: 'Escape' });
    await waitFor(() => expect(phase()).toBe('ending'));
    expect(microphone.closed).toBe(1);
    speech().hears(['hello', 'there.'], []);
    speech().says({ type: 'ended', run: speech().run });
    expect(box().value).toBe('hello there.');
    expect(phase()).toBe('off');
  });

  it('Escape does not reach what is around the field', async () => {
    const around = vi.fn();
    window.addEventListener('keydown', around);
    await speaking();
    fireEvent.keyDown(box(), { key: 'Escape' });
    window.removeEventListener('keydown', around);
    expect(around).not.toHaveBeenCalled();
  });

  it.each([['Enter', () => fireEvent.keyDown(box(), { key: 'Enter' })], ['the button', () => fireEvent.click(screen.getByText('Send'))]])('%s sends what is seen, and nothing comes after it', async (_, press) => {
    const sent = await speaking();
    speech().hears([], ['hello']);
    press();
    await waitFor(() => expect(phase()).toBe('off'));
    expect(sent).toHaveBeenCalledExactlyOnceWith('hello');
    expect(microphone.closed).toBe(1);
    speech().hears(['hello', 'there.'], []);
    expect(box().value).toBe('');
  });

  it('Enter that only makes a new line does not stop it', async () => {
    await speaking(false);
    fireEvent.keyDown(box(), { key: 'Enter' });
    await new Promise((done) => setTimeout(done, 5));
    expect(phase()).toBe('hearing');
  });

  it('no word is lost or said twice where the person types in between', async () => {
    await speaking();
    speech().hears([], ['one', 'two']);
    fireEvent.change(box(), { target: { value: 'one two!' } });
    speech().hears(['one', 'two', 'three'], ['four']);
    expect(box().value).toBe('one two! three four');
  });

  it('the key starts and stops it, in the field that has the cursor', async () => {
    render(<Box sent={vi.fn()} />);
    Object.defineProperty(screen.getByTestId('mic'), 'offsetParent', { value: document.body });
    fireEvent.keyDown(box(), { key: ';', code: 'Semicolon', ctrlKey: true });
    await waitFor(() => expect(phase()).toBe('hearing'));
    fireEvent.keyDown(box(), { key: ';', code: 'Semicolon', ctrlKey: true });
    await waitFor(() => expect(microphone.closed).toBe(1));
  });

  it('leaves with the field', async () => {
    await speaking();
    cleanup();
    speech().hears([], ['hello']);
    expect(phase()).toBe('off');
    expect(microphone.closed).toBe(1);
  });
});

describe('before it listens', () => {
  it('says the first time that nothing leaves the device, and opens no microphone and fetches nothing until told', async () => {
    here.missing = true;
    render(<Box sent={vi.fn()} />);
    fireEvent.click(screen.getByTestId('mic'));
    expect(await screen.findByText(/what you say is not sent to tm8 or to anyone else/)).toBeTruthy();
    const before = Speech.now?.said.length ?? 0;
    expect(microphone.open).toBe(0);
    fireEvent.click(screen.getByTestId('mic-fetch'));
    expect(speech().said.slice(before).map((one) => one.type)).toEqual(['load']);
    speech().says({ type: 'loaded', language: 'en' });
    expect(microphone.open).toBe(0);
    fireEvent.click(await screen.findByTestId('mic-start'));
    await waitFor(() => expect(phase()).toBe('hearing'));
  });

  it('says what to do when the microphone is refused', async () => {
    microphone.refuse = 'NotAllowedError';
    render(<Box sent={vi.fn()} />);
    fireEvent.click(screen.getByTestId('mic'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Allow it in the browser/);
  });

  it('says that it needs https', async () => {
    vi.stubGlobal('isSecureContext', false);
    render(<Box sent={vi.fn()} />);
    fireEvent.click(screen.getByTestId('mic'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/https or localhost/);
    expect(microphone.open).toBe(0);
  });
});

it('takes out what the models add and nobody said', () => {
  expect(wordsToText([{ text: 'కల్పిస్తుంది.\'' }, { text: 'ఇది' }], 'te')).toBe('కల్పిస్తుంది. ఇది');
  expect(wordsToText([{ text: '«Little' }, { text: 'Chair»' }], 'en')).toBe('"Little Chair"');
  expect(wordsToText([{ text: 'rebase' }, { text: 'it...' }], 'en')).toBe('rebase it');
  expect(wordsToText([{ text: 'don' }, { text: "'t", join: true }], 'en')).toBe("don't");
});

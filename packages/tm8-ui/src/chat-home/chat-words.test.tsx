// @vitest-environment jsdom
/**
 * WHAT A PERSON CAN READ IN A CHAT: no retired word of the word list, no identifier,
 * no status of the machine, no 'Meta Harness', no raw model identifier. Read on the
 * screen with each menu open, and in the lists of words themselves, so that a sentence
 * only a rare failure shows is held to it too.
 *
 * Text and hover text alike: a tooltip is read as much as a label.
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { retiredWordsIn } from '../domain';
import { modelCatalog } from '../domain/model-catalog';
import { ChatHomeScreen } from './ChatHomeScreen';
import { openAllModels } from './composer/pick-model.test-support';
import { fakeCreatedHereReader, madeSummary } from './created-here/created-here.test-support';
import { CHAT_HOME_FIXTURE_THREAD, createChatHomeFixturePort } from './fixtures';
import { stoppedAnswer } from './sample-cases';
import type { ChatStopKind, ChatThreadDetail, ChatTurn } from './types';
import * as words from './words';

const SPACE_ID = '019f0000-0000-7000-8000-000000000090';
const CHAT = CHAT_HOME_FIXTURE_THREAD.summary.rootId;
const MODELS = [{ model: 'claude-sonnet-4-5', label: 'Sonnet 4.5', provider: 'Anthropic', agentTool: 'claude-code' as const }, ...modelCatalog('local')];

afterEach(() => { cleanup(); localStorage.clear(); });

/** Everything the page says: its text, and what stands on hover, in a field at rest or for a screen reader. */
function said(root: ParentNode = document.body): string {
  const heard = [...root.querySelectorAll('*')].flatMap((element) =>
    ['title', 'aria-label', 'aria-description', 'aria-valuetext', 'placeholder', 'alt'].flatMap((name) => element.getAttribute(name) ?? []));
  return [root.textContent ?? '', ...heard].join('\n');
}

/** An id, the identifier of a model, a status token, an exit code. */
const MACHINE = /[0-9a-f]{8}-[0-9a-f]{4}|\b(?:claude|gpt|gemini|grok|kimi|deepseek)-[a-z0-9]|\b[a-z]+_[a-z_]+\b|\bsqlstate\b|exit code/;

function plain(text = said()): void {
  expect(retiredWordsIn(text)).toEqual([]);
  expect(text).not.toMatch(MACHINE);
  expect(text).not.toMatch(/meta harness/i);
}

const asked = (body: string): ChatTurn => ({ ...CHAT_HOME_FIXTURE_THREAD.turns[0]!, body, attachments: [] });
/** A chat whose own words are everyday ones: what a person or an agent wrote is not ours to hold to the list. */
function thread(turns: ChatTurn[]): ChatThreadDetail {
  return { ...CHAT_HOME_FIXTURE_THREAD, summary: { ...CHAT_HOME_FIXTURE_THREAD.summary, title: 'The garden plan', preview: 'Water the roses' }, turns };
}

async function mount({ turns = [asked('Water the roses.')], fresh = false }: { turns?: ChatTurn[]; fresh?: boolean } = {}) {
  const { port } = createChatHomeFixturePort([thread(turns)]);
  const createdHere = fakeCreatedHereReader({
    roots: [
      madeSummary({ id: '019f0000-0000-7000-8000-0000000000d1', kind: 'work_session', title: 'Plant the roses' }),
      madeSummary({ id: '019f0000-0000-7000-8000-0000000000d2', kind: 'task', title: 'Buy water' }),
      madeSummary({ id: '019f0000-0000-7000-8000-0000000000d3', kind: 'doc', title: 'Notes' }),
    ],
    searchable: [],
  });
  const view = render(
    <ChatHomeScreen
      port={{ ...port, listProjects: async () => [{ id: 'p-1' as EntityId, name: 'Garden' }] }}
      spaceId={SPACE_ID} models={MODELS} soloConversation createdHere={createdHere} routeThreadId={fresh ? null : CHAT}
      skillOptions={[{ id: 'skill-7', display: 'water', meta: 'How much, and when' }]}
      {...(fresh ? { coldStart: 'composer' as const } : {})}
    />,
  );
  await waitFor(() => expect(view.getByTestId('tch-model').textContent).toMatch(/\S/));
  if (!fresh) await waitFor(() => expect(view.getByText(turns[0]!.body)).toBeTruthy());
  return view;
}

describe('the lists of words', () => {
  /** Every sentence of `words.ts`; a sentence with a gap is filled the way a screen fills it. */
  const sentences = (value: unknown, path: string): [string, string][] => {
    if (typeof value === 'string') return [[path, value]];
    if (typeof value === 'function') {
      const fill = value as (...args: unknown[]) => unknown;
      return [['Forge', 3, 9], [2, 3, 9], [null]].flatMap((args) => {
        try { return sentences(fill(...args), path); } catch { return []; }
      });
    }
    return value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => sentences(inner, `${path}.${key}`)) : [];
  };

  it('hold no retired word and nothing of the machine', () => {
    const all = Object.entries(words).flatMap(([name, value]) => sentences(value, name));
    expect(all.length).toBeGreaterThan(200);
    const faults = all.filter(([, text]) => retiredWordsIn(text).length > 0 || MACHINE.test(text));
    expect(faults).toEqual([]);
  });
});

describe('the screen', () => {
  it('an open chat, and each of its menus', async () => {
    const view = await mount();
    plain();
    const open = async (testId: string, inside?: () => void) => {
      fireEvent.click(view.getByTestId(testId));
      await waitFor(() => expect(view.getByTestId(testId).getAttribute('aria-expanded')).toBe('true'));
      plain();
      inside?.();
      plain();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    };
    await open('tch-model', () => openAllModels(view));
    await open('tch-settings');
    await open('tch-add', () => fireEvent.click(view.getByTestId('tch-add-skills')));
    fireEvent.click(view.getByTestId('created-here-toggle'));
    await waitFor(() => expect(view.getAllByTestId('created-here-row').length).toBeGreaterThan(1));
    plain();
  });

  it('a new chat, and the panel of “Split the work”', async () => {
    const view = await mount({ fresh: true });
    plain();
    fireEvent.click(view.getByTestId('tch-settings'));
    fireEvent.click(view.getByTestId('tch-settings-dispatcher'));
    await waitFor(() => expect(view.getByTestId('tch-settings-role').getAttribute('data-mode')).toBe('orchestrate'));
    plain();
  });

  it.each<ChatStopKind>(['provider_limit', 'login_failed', 'restart'])('an answer that stopped (%s)', async (kind) => {
    const answer: ChatTurn = { ...CHAT_HOME_FIXTURE_THREAD.turns[1]!, messageId: '019f0000-0000-7000-8000-0000000000e2' as EntityId, attachments: [], ...stoppedAnswer(kind, null) };
    const view = await mount({ turns: [asked('Water the roses.'), answer] });
    await waitFor(() => expect(view.getByTestId('chat-turn-end')).toBeTruthy());
    plain();
  });

  it('an answer that read, made and changed things says it in everyday words', async () => {
    const parts = CHAT_HOME_FIXTURE_THREAD.turns[1]!.parts.filter((part) => part.kind !== 'text');
    const view = await mount({ turns: [asked('Water the roses.'), { ...CHAT_HOME_FIXTURE_THREAD.turns[1]!, body: '', parts }] });
    await waitFor(() => expect(view.getByTestId('chat-usage-card')).toBeTruthy());
    fireEvent.click(view.getByRole('button', { name: 'Usage' }));
    for (const more of view.queryAllByTestId('chat-steps-head')) fireEvent.click(more);
    plain();
  });
});

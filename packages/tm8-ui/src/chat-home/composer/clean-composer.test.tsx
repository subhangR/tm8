// @vitest-environment jsdom
/**
 * WHAT GOES WITH A MESSAGE, on a phone and on a laptop (t-clean-composer, chat v2
 * mockup 01a14cba).
 *
 * On a phone the box holds the field and its one row and nothing else: files, skills
 * and entries that go with the message are listed in ＋, which carries their number.
 * On a laptop they stand above the field. In both, what is listed is what is sent.
 */
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommandResult, EntityId } from '@tm8/contract';
import type { FileUploadTask, UploadedFile } from '../../files/upload';
import { MobileSurfaceProvider } from '../../mobile';
import { ChatHomeScreen } from '../ChatHomeScreen';
import { fakeCreatedHereReader, madeSummary } from '../created-here/created-here.test-support';
import { createChatHomeFixturePort } from '../fixtures';
import type { ChatHomePort, ChatModelOption, ChatTeammateOption } from '../types';

const SPACE_ID = '019f0000-0000-7000-8000-000000000090';
const MODELS: ChatModelOption[] = [
  { model: 'claude-sonnet-5', label: 'Claude Sonnet 5', provider: 'anthropic', agentTool: 'claude-code', efforts: ['low', 'high'] },
];
const TEAMMATES: ChatTeammateOption[] = [
  { id: '019f0000-0000-7000-8000-00000000a001' as EntityId, label: 'Builder', mode: 'worker', permissionMode: null },
  { id: '019f0000-0000-7000-8000-00000000a002' as EntityId, label: 'Conductor', mode: 'coordinator', permissionMode: 'acceptEdits' },
];
const SKILLS = [{ id: 'skill-7', display: 'triage', meta: 'sort the inbox' }];

function stubTask() {
  let resolve!: (uploaded: UploadedFile) => void;
  const task: FileUploadTask = {
    result: new Promise<UploadedFile>((res) => { resolve = res; }),
    cancel: vi.fn(),
  };
  return { task, resolve };
}

async function openNewChat(phone: boolean, overrides: Partial<ChatHomePort> = {}) {
  const { port, controls } = createChatHomeFixturePort();
  const { task, resolve } = stubTask();
  const screen = (
    <ChatHomeScreen
      port={{ ...port, listTeammates: async () => TEAMMATES, ...overrides } as ChatHomePort}
      spaceId={SPACE_ID}
      models={MODELS}
      skillOptions={SKILLS}
      attach={() => task}
      createdHere={createdHere}
      newMutationId={(p) => `${p}:t`}
    />
  );
  const sheetHost = document.createElement('div');
  document.body.appendChild(sheetHost);
  const view = render(phone ? <MobileSurfaceProvider sheetHost={sheetHost}>{screen}</MobileSurfaceProvider> : screen);
  await waitFor(() => expect(view.getByRole('button', { name: /new chat/i })).toBeTruthy());
  fireEvent.click(view.getByRole('button', { name: /new chat/i }));
  await waitFor(() => expect(view.getByTestId('tch-settings-runs-as').textContent).toBe('Builder'));
  return { view, resolve, sheetHost, controls };
}

const card = (view: ReturnType<typeof render>) => view.container.querySelector('.tch-composer')!;
const toolbarOf = (view: ReturnType<typeof render>) =>
  [...card(view).querySelectorAll('button[aria-label]')].map((b) => b.getAttribute('aria-label')!);

function stageFile(view: ReturnType<typeof render>) {
  const file = new File(['x'], 'screenshot-drawer.png', { type: 'image/png' });
  fireEvent.drop(view.getByLabelText('Message the chat agent'), {
    dataTransfer: { files: [file], items: [], types: ['Files'] },
  });
}

const ENTRY = madeSummary({ id: '019f0000-0000-7000-8000-0000000000e1', kind: 'doc', title: 'Release notes' });
const createdHere = fakeCreatedHereReader({ searchable: [ENTRY] });

afterEach(() => { cleanup(); localStorage.clear(); document.body.innerHTML = ''; });

describe('on a phone', () => {
  it('the row is ＋, how the agent works, the model, Send', async () => {
    const { view } = await openNewChat(true);
    expect(toolbarOf(view)).toEqual(['Add to your message', 'This chat: Builder talks it through', 'Chat model: Claude Sonnet 5, Low', 'Send']);
    expect(view.queryByTestId('tch-refs')).toBeNull();
  });

  it('a skill and a file are listed in ＋, counted on it, and can be taken out there', async () => {
    const { view, sheetHost } = await openNewChat(true);
    stageFile(view);
    // Staged, and not drawn in the box.
    expect(card(view).querySelector('.ri-attachments__list')).toBeNull();
    expect(view.getByTestId('tch-add-badge').textContent).toBe('1');

    fireEvent.click(view.getByTestId('tch-add'));
    const sheet = within(sheetHost);
    const goes = () => sheet.queryByRole('region', { name: 'Goes with your message' });
    expect(goes()!.textContent).toContain('screenshot-drawer.png');
    expect(goes()!.textContent).toContain('Uploading');

    fireEvent.click(sheet.getByTestId('tch-add-skills'));
    fireEvent.click(sheet.getByTestId('tch-add-skill-skill-7'));
    // The pick closes the menu; the number on ＋ says that it landed.
    expect(view.getByTestId('tch-add-badge').textContent).toBe('2');
    fireEvent.click(view.getByTestId('tch-add'));
    expect(goes()!.textContent).toContain('triage');
    fireEvent.click(sheet.getByRole('button', { name: 'Remove triage' }));
    fireEvent.click(sheet.getByRole('button', { name: 'Remove screenshot-drawer.png' }));
    expect(goes()).toBeNull();
    expect(view.queryByTestId('tch-add-badge')).toBeNull();
  });

  it('＋ offers words with an icon, and only what this place can do', async () => {
    const { view, sheetHost } = await openNewChat(true);
    fireEvent.click(view.getByTestId('tch-add'));
    const rows = [...sheetHost.querySelectorAll('[data-testid="tch-add-all"] .tch-choice')].map((row) => row.textContent);
    expect(rows).toEqual(['Picture', 'File', 'Something from this space', 'Skill']);
    expect(sheetHost.querySelector('[aria-disabled]')).toBeNull();
  });

  it('who can help is a row of "This chat", with a page of its own', async () => {
    const { view, sheetHost } = await openNewChat(true);
    fireEvent.click(view.getByTestId('tch-settings'));
    const sheet = within(sheetHost);
    fireEvent.click(sheet.getByTestId('tch-settings-helpers'));
    expect(sheet.getByTestId('tch-team-picker')).toBeTruthy();
    fireEvent.click(sheet.getByRole('button', { name: 'This chat' }));
    expect(sheet.getByTestId('tch-settings-helpers')).toBeTruthy();
  });
});

describe('on a laptop', () => {
  it('files and picks stand above the field, and the picks are in the message', async () => {
    const { view, resolve, controls } = await openNewChat(false);
    stageFile(view);
    expect(card(view).querySelector('.ri-attachments__list')).toBeTruthy();
    await act(async () => {
      resolve({ fileEntityId: 'f-1', name: 'x', mime: 'image/png', sizeBytes: 1, maxSizeBytes: 9, result: {} as CommandResult });
    });

    fireEvent.click(view.getByTestId('tch-add'));
    fireEvent.click(view.getByTestId('tch-add-skills'));
    fireEvent.click(view.getByTestId('tch-add-skill-skill-7'));
    fireEvent.click(view.getByTestId('tch-add'));
    fireEvent.click(view.getByTestId('tch-add-entry'));
    fireEvent.change(view.getByRole('combobox', { name: 'Find something in this space' }), { target: { value: 'release' } });
    fireEvent.click(await view.findByTestId('tch-add-find-result'));
    expect(within(view.getByTestId('tch-refs')).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['triage', 'Release notes']);
    // Nobody reads an identifier in what they type.
    const field = view.getByLabelText('Message the chat agent') as HTMLTextAreaElement;
    expect(field.value).toBe('');

    fireEvent.change(field, { target: { value: 'Tidy up.' } });
    fireEvent.click(view.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(controls.roots).toHaveLength(1));
    expect(controls.roots[0]!.body).toBe(`Tidy up.\n\nSkills: [/triage](tm8://skill/skill-7)\n\nContext: Release notes \`${ENTRY.id}\``);
    expect(controls.roots[0]!.attachmentIds).toEqual(['f-1']);
    expect(view.queryByTestId('tch-refs')).toBeNull();
  });

  it('a message that was not sent keeps what went with it', async () => {
    const { view } = await openNewChat(false, { startThread: { unavailableReason: null, create: async () => { throw new Error('no'); } } });
    fireEvent.click(view.getByTestId('tch-add'));
    fireEvent.click(view.getByTestId('tch-add-skills'));
    fireEvent.click(view.getByTestId('tch-add-skill-skill-7'));
    const field = view.getByLabelText('Message the chat agent') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'Tidy up.' } });
    fireEvent.click(view.getByRole('button', { name: 'Send' }));
    const said = (await view.findByRole('alert')).textContent;
    expect(said).toContain('Your message was not sent.');
    expect(said).toContain('It is still in the box.');
    expect(field.value).toBe('Tidy up.');
    expect(within(view.getByTestId('tch-refs')).getAllByRole('listitem')).toHaveLength(1);
  });
});

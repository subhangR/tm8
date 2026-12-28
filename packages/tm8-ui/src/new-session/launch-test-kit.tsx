/**
 * Shared setup for the tests of the card that starts an agent on a task: one
 * renderer, the one press, and an upload that the test controls.
 * Not a test file — vitest only collects `*.test.*`.
 */
import type { ReactElement } from 'react';
import { expect, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import type { EntityId, ExecutionSpawnInput, ProjectId } from '@tm8/contract';

import type { LaunchProjectOption } from '../domain/launch';
import type { LaunchContextRow } from '../domain/launch-selection';
import type { FileUploadTask, UploadedFile } from '../files/upload';
import { LAUNCH_DEFAULTS, LAUNCH_REFERENCE_CANDIDATES } from '../views/launch-fixtures';
import { LaunchComposerPopup, type LaunchComposerPopupProps } from './LaunchComposerPopup';

export const TEAMMATES = [
  { id: 'tm-forge', label: 'forge', agentTool: 'claude-code', model: 'claude-sonnet-5' },
  { id: 'tm-scout', label: 'scout', agentTool: 'claude-code', model: 'claude-opus-5' },
];
export const PROJECTS: readonly LaunchProjectOption[] = [{ projectId: 'pj-a' as ProjectId, name: 'tm8-ui', trusted: true }];

const row = (id: string, kind: string, title: string): LaunchContextRow => ({ id: id as EntityId, kind, title, text: null, derived: false, via: null });

/** What the field can find: one doc to add, the spec (there already), a memory and a skill. */
export const POOLS = {
  references: [...LAUNCH_REFERENCE_CANDIDATES, row('ent-doc-spec', 'doc', 'Launch spec'), row('ent-task-2', 'task', 'Refresh token rotation')],
  memories: [row('mem-extra', 'memory', 'Never restart 7778')],
  skills: [row('sk-extra', 'skill', 'graphify')],
};

export function renderPopup(
  over: Partial<LaunchComposerPopupProps> = {},
  /** Wraps the card, e.g. in the craft launch scope. */
  wrap: (card: ReactElement) => ReactElement = (card) => card,
) {
  const onSpawn = vi.fn<(input: ExecutionSpawnInput) => void>();
  const onDismiss = vi.fn();
  const load = vi.fn(async () => LAUNCH_DEFAULTS);
  const props: LaunchComposerPopupProps = {
    subject: { id: 'task-9', title: 'Wire the launch flow' },
    spaceId: 'sp-1',
    teammates: TEAMMATES,
    projects: PROJECTS,
    onSpawn,
    onDismiss,
    clientMutationId: 'm:test',
    selection: { load, candidates: POOLS },
    ...over,
  };
  const view = render(<div className="cv2-root">{wrap(<LaunchComposerPopup {...props} />)}</div>);
  const start = () => view.getByTestId('nsx-send');
  /** Why Start cannot be pressed now, or null. */
  const held = () => (start().getAttribute('aria-disabled') === 'true' ? start().getAttribute('title') : null);
  const notes = () => view.getByLabelText('What it should do') as HTMLTextAreaElement;
  const write = (text: string) => fireEvent.change(notes(), { target: { value: text } });
  /** One press starts it. */
  const spawn = async () => {
    const calls = onSpawn.mock.calls.length;
    /* Another teammate brings other things to read, and the start rightly waits for them. */
    await waitFor(() => expect(held()).toBeNull());
    fireEvent.click(start());
    await waitFor(() => expect(onSpawn.mock.calls.length).toBe(calls + 1));
    return onSpawn.mock.calls[onSpawn.mock.calls.length - 1]![0];
  };
  /** What it gets by itself is known, once the choice says how many things that are. */
  const ready = () => waitFor(() => expect(view.getByTestId('run-reads').textContent).toMatch(/^\d+ things?/));
  const reads = async () => {
    await ready();
    if (!view.queryByTestId('run-reads-menu')) fireEvent.click(view.getByTestId('run-reads'));
    return view.getByTestId('run-reads-menu');
  };
  const find = (words: string) => fireEvent.change(view.getByTestId('run-reads-find'), { target: { value: words } });
  /** What it is asked to do, behind More. */
  const way = (name: RegExp) => {
    fireEvent.click(view.getByTestId('nsx-dots'));
    fireEvent.click(view.getByTestId('nsx-mode-row'));
    fireEvent.click(view.getByRole('menuitemradio', { name }));
    fireEvent.click(view.getByTestId('nsx-dots'));
  };
  return { ...view, props, onSpawn, onDismiss, load, start, held, notes, write, spawn, ready, reads, find, way };
}

export function file(name: string, size = 1200): File {
  return new File([new Uint8Array(size)], name, { type: 'image/png' });
}

/** An upload whose completion (or failure) the test controls. */
export function controlledUpload() {
  const settle: Array<{ resolve(done: UploadedFile): void; reject(e: Error): void }> = [];
  const upload = vi.fn((_f: File): FileUploadTask => ({
    result: new Promise<UploadedFile>((resolve, reject) => { settle.push({ resolve, reject }); }),
    cancel: vi.fn(),
  }));
  const complete = async (index: number, id: string, name: string) => {
    await act(async () => {
      settle[index]!.resolve({
        fileEntityId: id as EntityId, name, mime: 'image/png', sizeBytes: 421_888, maxSizeBytes: 1e8,
        result: { patches: [] } as never,
      });
    });
  };
  const failAt = async (index: number, message: string) => {
    await act(async () => { settle[index]!.reject(new Error(message)); });
  };
  return { upload, complete, failAt };
}

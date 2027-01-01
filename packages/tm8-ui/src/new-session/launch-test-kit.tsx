/**
 * Shared setup for the launch card v3 suites: one popup renderer, the
 * one-press commit, and a controllable upload.
 * Not a test file — vitest only collects `*.test.*`.
 */
import type { ReactElement } from 'react';
import { expect, vi } from 'vitest';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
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

/** The pools Attach offers: one doc to add, the spec (already a default), a memory and a skill. */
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
  /** Launch commits on its first press. */
  const spawn = async () => {
    const calls = onSpawn.mock.calls.length;
    /* A teammate change re-reads the defaults, and Launch rightly waits for them. */
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(onSpawn.mock.calls.length).toBe(calls + 1));
    return onSpawn.mock.calls[onSpawn.mock.calls.length - 1]![0];
  };
  /** The defaults have landed once the paper clip counts them. */
  const ready = () => waitFor(() => expect(view.getByTestId('lcd-i-attached').getAttribute('aria-label')).toMatch(/^Attached/));
  /** Opens one of the icons, if it is not open, and answers its panel. */
  const panel = (id: string) => {
    if (view.getByTestId(`lcd-i-${id}`).getAttribute('aria-expanded') !== 'true') fireEvent.click(view.getByTestId(`lcd-i-${id}`));
    return view.getByTestId(`lcd-panel-${id}`);
  };
  /** Opens one closed row of a panel. */
  const row_ = (icon: string, id: string) => { panel(icon); fireEvent.click(view.getByTestId(`lcd-g-${id}`)); };
  const says = (id: string) => view.getByTestId(`lcd-i-${id}`).getAttribute('aria-label') ?? '';
  const pickModel = (label: string) => {
    panel('robot');
    if (!view.queryByTestId('nsx-model-menu')) fireEvent.click(view.getByTestId('lcd-g-model'));
    fireEvent.click(within(view.getByTestId('nsx-model-menu')).getByText(label));
  };
  const tick = (id: string) => fireEvent.click(within(view.getByTestId(`lcd3-row-${id}`)).getByRole('checkbox'));
  return { ...view, props, onSpawn, onDismiss, load, spawn, ready, panel, openRow: row_, says, pickModel, tick };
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

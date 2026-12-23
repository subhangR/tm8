// @vitest-environment jsdom
/** WHAT THE INSPECTOR SAYS OF A STEP'S LINK: a step keeps its own words, so what it is linked to is said here. */
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { blueprintView } from './blueprint-model';
import type { RefInfo } from './blueprint-types';
import { BlueprintNode } from './BlueprintNode';
import { NodeInspector } from './NodeInspector';

afterEach(cleanup);

const REF = '019f0000-0000-7000-8000-00000000aaaa';
const row = { graphType: 'entity', nodes: [{ id: 't-api', ref: REF, spec: { kind: 'task', title: 'Build the API' } }], edges: [] };

/** The step's card, and the inspector on it, when what it is linked to reads as `info`. */
function open(info?: RefInfo) {
  const view = blueprintView(row, info && new Map([[REF, info]]));
  const card = render(<svg><BlueprintNode card={view.cards[0]!} emphasis="none" marked={false} matched={false} tabbable /></svg>).getByTestId('crf-node');
  const inspector = render(<NodeInspector view={view} selectedKey="t-api" onSelect={vi.fn()} onOpenEntity={vi.fn()} onClose={vi.fn()} />);
  return { card, inspector, linked: inspector.queryByTestId('crf-linked-to')?.textContent };
}

it('names the linked item when it is called something else, and says nothing when it is not', () => {
  const other = open({ kind: 'task', title: 'Delete the backups', status: 'done' });
  expect(other.card.textContent).toContain('Build the API');
  expect(other.card.textContent).toContain('✓ BUILT');
  expect(other.linked).toBe('It is linked to “Delete the backups”.');
  expect(other.inspector.getByTestId('crf-inspector').textContent).toContain('Built from spec');
  expect(other.inspector.getByTestId('crf-open-entity')).toBeTruthy();
  cleanup();
  expect(open({ kind: 'task', title: 'Build the API ' }).linked).toBeUndefined();
});

it('a link that cannot be read is not BUILT, says so, and offers nothing to open', () => {
  const { card, inspector, linked } = open({ kind: 'entity', title: 'unavailable entity', unreadable: true });
  expect(card.textContent).toContain('Build the API');
  expect(card.textContent).not.toContain('BUILT');
  expect(card.getAttribute('aria-label')).toContain('linked to something that cannot be read');
  expect(linked).toBe('What it is linked to was deleted, or you have no access to it.');
  expect(inspector.queryByTestId('crf-open-entity')).toBeNull();
});

it('a link that nobody has read is not BUILT either', () => {
  const { card } = open();
  expect(card.textContent).not.toContain('BUILT');
  expect(card.getAttribute('aria-label')).toContain('the link was not read');
});

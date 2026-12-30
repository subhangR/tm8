// @vitest-environment jsdom
/** The map over the shipping screen (`EntityView`) and a team that builds on itself. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CollectionMode } from '../domain/types';
import type { DetailReasons } from '../panels';
import { EntityView } from '../views/EntityView';
import { useGateData } from '../views/useGateData';
import { createMapSeam, type MapSeam } from './map-seam.testkit';
import { withMode } from './with-mode';

const SLOW = { timeout: 15_000 };
const REASONS: DetailReasons = {
  presenceHollow: 'x', versionHistory: 'x', provenanceHollow: 'x', shareUnavailable: 'x', withdrawUnavailable: 'x',
};
afterEach(cleanup);

function Host({ seam, onMode }: { seam: MapSeam; onMode: (mode: CollectionMode | undefined) => void }) {
  const data = useGateData({ leftKind: 'team_member', rightKind: 'work_session', seam });
  if (!data.ready) return null;
  return <EntityView data={data} kind="team_member" mode="graph" reasons={REASONS} onNotice={() => undefined} onMode={onMode} />;
}

async function open() {
  const kit = await createMapSeam();
  const onMode = vi.fn();
  render(<Host seam={kit.seam} onMode={onMode} />);
  const map = await screen.findByTestId('entity-map', undefined, SLOW);
  await within(map).findByText('Web builder', undefined, SLOW);
  const node = (name: string) => within(map).getByText(name).closest('button')!;
  return { ...kit, onMode, node };
}
const panel = () => within(screen.getByTestId('map-inspector'));

describe('the map', () => {
  it('lights the whole chain a teammate draws from, and nothing beside it', async () => {
    const { node } = await open();
    fireEvent.click(node('Web builder'));
    await waitFor(() => expect(node('Web builder').dataset.state).toBe('open'));
    expect([node('Crafter').dataset.state, node('Worker').dataset.state]).toEqual(['source', 'source']);
    expect([node('Tester').dataset.state, node('Coordinator').dataset.state]).toEqual(['aside', 'aside']);
  });

  it('says what a teammate starts with, and which teammate each memory came from', async () => {
    const { node } = await open();
    fireEvent.click(node('Web builder'));
    const own = await screen.findByTestId('memory-row', undefined, SLOW);
    expect(own.textContent).toContain('Wide tables scroll inside their own box');
    const down = await panel().findByRole('list', { name: 'Comes down to it' }, SLOW);
    await waitFor(() => expect(within(down).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Colours come from the tokens file, never from a hex codeFrom Crafter',
      'Run the checks for the package you changed before you say it is doneFrom Worker',
      'Screens are judged on a phone firstFrom Worker',
    ]));
  });

  it('changes what a teammate builds on, never offering itself or one below it', async () => {
    const { node, seam, ids } = await open();
    fireEvent.click(node('Crafter'));
    fireEvent.click(await screen.findByRole('tab', { name: 'Links' }, SLOW));
    const select = (await panel().findByRole('combobox', { name: 'Builds on' }, SLOW)) as HTMLSelectElement;
    const offered = [...select.options].map((o) => o.textContent);
    expect(offered).toContain('Coordinator');
    for (const refused of ['Crafter', 'Web builder', 'Mobile builder']) expect(offered).not.toContain(refused);

    fireEvent.change(select, { target: { value: ids.lead } });
    await waitFor(async () => expect((await seam.entity(ids.crafter!)).parentId).toBe(ids.lead));
    await waitFor(() => expect(panel().getByText('Builds on Coordinator')).toBeTruthy());
  });

  it('says so when the node refuses the link, and keeps the old one', async () => {
    const { node, seam, ids } = await open();
    seam.commands.moveEntity = () => Promise.reject(new Error('not yours to move'));
    fireEvent.click(node('Tester'));
    fireEvent.click(await screen.findByRole('tab', { name: 'Links' }, SLOW));
    const select = (await panel().findByRole('combobox', { name: 'Builds on' }, SLOW)) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: ids.lead } });
    expect((await panel().findByRole('alert', undefined, SLOW)).textContent).toContain('not yours to move');
    expect(select.value).toBe(ids.worker);
  });

  it('saves the name and prompt in one write', async () => {
    const { node, seam, ids } = await open();
    fireEvent.click(node('Tester'));
    fireEvent.click(await screen.findByRole('tab', { name: 'Prompt' }, SLOW));
    fireEvent.click(await panel().findByRole('button', { name: 'Edit name and prompt' }, SLOW));
    fireEvent.change(panel().getByLabelText(/^Name/), { target: { value: 'Breaker' } });
    fireEvent.change(panel().getByLabelText(/^Prompt/, { selector: 'textarea' }), { target: { value: 'Break it on purpose.' } });
    fireEvent.click(panel().getByRole('button', { name: 'Save' }));
    await waitFor(async () => {
      const saved = await seam.entity(ids.tester!);
      expect([saved.title, (saved.content as { identity: string }).identity]).toEqual(['Breaker', 'Break it on purpose.']);
    });
  });

  it('makes a teammate that builds on the open one, ready to be named', async () => {
    const { node, seam, ids } = await open();
    fireEvent.click(node('Reviewer'));
    fireEvent.click(await screen.findByRole('tab', { name: 'Links' }, SLOW));
    fireEvent.click(await panel().findByRole('button', { name: 'Add a teammate that builds on it' }, SLOW));
    const name = (await screen.findByLabelText(/^Name/, undefined, SLOW)) as HTMLInputElement;
    expect(name.value).toBe('Untitled teammate');
    expect(panel().getByText('Builds on Reviewer')).toBeTruthy();
    expect((await seam.entity(ids.reviewer!)).hierarchy.children.items.map((c) => c.title)).toContain('Untitled teammate');
  });

  it('goes back to the list through the layout switch', async () => {
    const { onMode } = await open();
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(onMode).toHaveBeenCalledWith(undefined);
  });
});

it('withMode changes the layout and keeps the rest of the address', () => {
  const at = { type: 'kind' as const, ref: 'k', groupBy: 'status' as const };
  expect(withMode(at, 'graph')).toEqual({ ...at, mode: 'graph' });
  expect(withMode({ ...at, mode: 'graph' }, undefined)).toEqual(at);
});

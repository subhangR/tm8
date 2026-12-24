// @vitest-environment jsdom
/**
 * THE PAGE TABS WHEN THERE ARE MANY: names stay readable, so the bar scrolls,
 * and the page on screen always has its tab in view.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CraftTab, EntityId } from '@tm8/contract';
import type { CraftPageRow } from './craft-source';
import { CraftPageTabs, type CraftPageTabsProps } from './CraftPageTabs';
import { CraftTabStrip } from './CraftTabStrip';

/* jsdom has no layout: each tab is 140 wide, and the bar shows `room` of them. */
const TAB = 140;
let room = 400;
let resized: () => void = () => undefined;

beforeEach(() => {
  room = 400;
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resized = callback; } observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: HTMLElement) {
    const bar = this.closest<HTMLElement>('[role="tablist"]');
    const left = bar && this !== bar ? [...bar.children].indexOf(this) * TAB - bar.scrollLeft : 0;
    const width = this === bar ? room : TAB;
    return { left, right: left + width, width, top: 0, bottom: 32, height: 32, x: left, y: 0, toJSON: () => ({}) };
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const PAGES = ['Brief', 'Solution design', 'Architecture', 'Infrastructure and cost', 'Build plan', 'Test and release plan', 'Runbook', 'First screens']
  .map((title, i): CraftPageRow => ({ id: `p${i + 1}` as EntityId, kind: 'doc', title, version: 1, activityAt: '2026-12-22T10:00:00.000Z', position: i, running: false }));

function bar(props: Partial<CraftPageTabsProps>) {
  return (
    <CraftPageTabs product pages={PAGES} activePageId={null} craftTitle="Shop" craftId="craft-1" updated={new Set()}
      onSelect={vi.fn()} onOverview={vi.fn()} onNew={vi.fn()} onAddExisting={vi.fn()} onRemovePage={vi.fn()} candidates={async () => []} {...props} />
  );
}
/** The tabs that are wholly on screen. */
const inView = (view: ReturnType<typeof render>) => [...view.getByRole('tablist').children].filter((tab) => {
  const { left, right } = tab.getBoundingClientRect();
  return left >= 0 && right <= room;
}).map((tab) => tab.querySelector('[role="tab"]')!.textContent);

describe('the page tabs of a craft', () => {
  it('a tab is as wide as its name and does not shrink; its hidden menu and its dot take no room from the name', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'craft-page-tabs.css'), 'utf8');
    const rules = (selector: string) => [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter(([, selectors]) => selectors!.replace(/\/\*[\s\S]*?\*\//g, '').split(',').some((one) => one.trim() === selector)).map(([, , body]) => body!).join('');
    expect(rules('.cpt__tab')).toMatch(/flex: 0 0 auto;/);
    expect(rules('.cpt__tabs')).toMatch(/overflow-x: auto;/);
    for (const over of ['.cpt__more', '.cpt__updated']) expect(rules(over)).toMatch(/position: absolute;/);
  });

  it('the page on screen has its tab in view: when it is chosen, when the pages arrive, when the bar gets narrower', () => {
    const view = render(bar({ activePageId: 'p8' }));
    expect(inView(view)).toContain('First screens');
    view.rerender(bar({ activePageId: null }));
    expect(inView(view)).toContain('Overview');
    cleanup();

    /* An address names the page before the craft's pages are read. */
    const late = render(bar({ pages: [], activePageId: 'p7' }));
    late.rerender(bar({ activePageId: 'p7' }));
    expect(inView(late)).toContain('Runbook');

    room = 200;
    act(() => resized());
    expect(inView(late)).toEqual(['Runbook']);
  });

  it('the full design has a tab beside the Overview, only while it is on the screen', () => {
    const onOverview = vi.fn();
    const onSelect = vi.fn();
    const view = render(bar({ design: true, onOverview, onSelect }));
    const names = () => view.getAllByRole('tab').slice(0, 3).map((tab) => [tab.textContent, tab.getAttribute('aria-selected')]);
    expect(names()).toEqual([['Overview', 'false'], ['The full design', 'true'], ['Brief', 'false']]);
    fireEvent.keyDown(view.getByRole('tab', { name: 'The full design' }), { key: 'ArrowRight' });
    expect(onSelect).toHaveBeenCalledWith(PAGES[0]);
    fireEvent.click(view.getByRole('tab', { name: 'Overview' }));
    expect(onOverview).toHaveBeenCalled();
    view.rerender(bar({}));
    expect(names()[1]).toEqual(['Brief', 'false']);
  });

  it('in the classic strip the arrow keys lead from the full design to the tabs beside it: it is the only stop there', () => {
    const onSelect = vi.fn();
    const tab = (id: string, pinned: boolean): CraftTab => ({ id, kind: pinned ? 'craft' : 'doc', entityId: id, pinned }) as CraftTab;
    const view = render(
      <CraftTabStrip design tabs={[tab('craft-1', true), tab('p1', false), tab('p2', false)]} activeTabId="craft-1" pages={PAGES} craftTitle="Shop" updated={new Set()}
        onSelect={onSelect} onClose={vi.fn()} onMove={vi.fn()} onOpenPage={vi.fn()} onNew={vi.fn()} onAddExisting={vi.fn()} onRemovePage={vi.fn()} candidates={async () => []} />,
    );
    const design = view.getByRole('tab', { name: 'The full design' });
    expect(view.getAllByRole('tab').filter((one) => one.tabIndex === 0)).toEqual([design]);
    fireEvent.keyDown(design, { key: 'ArrowLeft' });
    expect(onSelect).toHaveBeenLastCalledWith('p2');
    expect(document.activeElement?.textContent).toContain('Solution design');
    fireEvent.keyDown(design, { key: 'ArrowRight' });
    expect(onSelect).toHaveBeenLastCalledWith('craft-1');
    expect(document.activeElement?.textContent).toContain('Overview');
  });

  it('the wheel moves the bar sideways', () => {
    const view = render(bar({}));
    const tabs = view.getByRole('tablist');
    Object.defineProperties(tabs, { scrollWidth: { value: 9 * TAB }, clientWidth: { value: room } });
    fireEvent.wheel(tabs, { deltaY: 200 });
    expect(tabs.scrollLeft).toBe(200);
  });
});

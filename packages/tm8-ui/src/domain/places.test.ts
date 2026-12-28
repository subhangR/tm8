/**
 * EVERY SCREEN HAS A DOOR (28 December 2026). The table is total by its type: a screen without a line does not
 * compile. Here the lines are held to what the bar, More, New and Search really have.
 */
import { describe, expect, it } from 'vitest';
import { NEW_KINDS } from '../keyboard';
import { build, emptyPanels, normalize, type NavView } from '../routes';
import { CRAFT_KIND } from './craft';
import { homeRootKinds, DEFAULT_HOME_RAIL_PINS } from './home-rail';
import { BAR_TYPES, barTypes, isAgentType, MORE_SCREENS, moreTypes, PHONE_BAR_TYPES, placeName, SCREEN_DOORS, type Door } from './places';
import { retiredWordsIn } from './words';

const doors = Object.entries(SCREEN_DOORS) as [NavView['view'], (typeof SCREEN_DOORS)[NavView['view']]][];
const named = (door: Door) => doors.filter(([, screen]) => screen.doors.includes(door)).map(([view]) => view).sort();

describe('the doors', () => {
  it('every screen that exists has one, and most have two', () => {
    for (const [view, { doors: ways }] of doors) expect(ways.length, view).toBeGreaterThan(0);
    const reached = doors.filter(([, { doors: ways }]) => !ways.includes('moved') && !ways.includes('none'));
    expect(reached.filter(([, { doors: ways }]) => ways.length < 2).map(([view]) => view)).toEqual(['graph']);
  });

  it('More has exactly the screens that say so, besides the lists of types', () => {
    const inMore: string[] = MORE_SCREENS.map((screen) => screen.view.view);
    expect(named('more').filter((view) => !['kind', 'channels'].includes(view))).toEqual([...inMore].sort());
  });

  it('the bar has the four that say so', () => {
    expect(named('bar')).toEqual(['agents', 'home', 'kind', 'needsYou']);
  });

  it('New makes agents, and opens what it makes as a tab', () => {
    expect(named('new')).toEqual(['newSession', 'tabs']);
    expect(NEW_KINDS.some(({ kind }) => isAgentType(kind))).toBe(true);
  });

  it('only what has no screen has no door of its own', () => {
    expect(named('none')).toEqual(['feed']);
    expect(named('moved')).toEqual(['board', 'boardV2', 'workspace']);
  });

  it('every screen of More has an address', () => {
    for (const screen of MORE_SCREENS) {
      const { hash } = build(normalize({ spaceId: 'sp-1' as never, target: screen.view, panels: emptyPanels() }));
      expect(hash, screen.id).toMatch(/^#\/s\/sp-1\/.+/);
    }
  });

  it('no name on them is a word the list retired', () => {
    const names = [...MORE_SCREENS.map((screen) => screen.label), ...doors.map(([, screen]) => screen.name), ...homeRootKinds().map(placeName)];
    expect(names.flatMap((name) => retiredWordsIn(name).map((word) => `${name}: ${word}`))).toEqual([]);
  });
});

describe('the types on the bar and in More', () => {
  it('are the first four of the person’s own on the laptop, the first two on the phone', () => {
    const pins = ['doc', 'story', 'chat', 'task', 'work_session', 'artifact'];
    expect(barTypes(pins).map(({ kind }) => kind)).toEqual(pins.slice(0, BAR_TYPES));
    expect(barTypes(pins, PHONE_BAR_TYPES).map(({ kind }) => kind)).toEqual(pins.slice(0, PHONE_BAR_TYPES));
  });

  it('leave out what this server does not know, and a repeat', () => {
    expect(barTypes(['no_such_type', 'task', 'task', 'doc']).map(({ kind }) => kind)).toEqual(['task', 'doc']);
  });

  it('make up all types together, each once, but Craft, which is a screen', () => {
    const bar = barTypes(DEFAULT_HOME_RAIL_PINS);
    const kinds = [...bar, ...moreTypes(bar).flatMap((group) => group.types)].map(({ kind }) => kind);
    expect(new Set(kinds).size).toBe(kinds.length);
    expect([...kinds, CRAFT_KIND].sort()).toEqual(homeRootKinds().map(({ kind }) => kind).sort());
  });
});

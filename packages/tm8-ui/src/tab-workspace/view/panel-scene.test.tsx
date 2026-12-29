// @vitest-environment jsdom
/**
 * THE SCENES (task 01a18396): painted landscapes and photos, chosen per device. They lay behind the head of the list
 * column. That head went on 28 December 2026, so nothing draws them now; what is chosen is kept.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PANEL_SCENE,
  PANEL_SCENE_CATALOG,
  PANEL_SCENE_KEY,
  nextScene,
  readPanelScene,
  setPanelScene,
} from './panelSceneStore';

beforeEach(() => setPanelScene(null));
afterEach(() => window.localStorage.clear());

describe('the scene catalog', () => {
  it('offers painted scenes and photos, each with a unique id', () => {
    const ids = PANEL_SCENE_CATALOG.map((scene) => scene.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(PANEL_SCENE_CATALOG.filter((scene) => scene.set === 'painted').length).toBeGreaterThan(0);
    for (const photo of PANEL_SCENE_CATALOG.filter((scene) => scene.set === 'photo')) {
      expect(photo.src).toMatch(/^\/scenes\/[a-z-]+\.jpg$/);
    }
  });

  it('next wraps from the last scene to the first, and none starts at the first', () => {
    const first = PANEL_SCENE_CATALOG[0]!;
    const last = PANEL_SCENE_CATALOG[PANEL_SCENE_CATALOG.length - 1]!;
    expect(nextScene(null).id).toBe(first.id);
    expect(nextScene(last.id).id).toBe(first.id);
    expect(nextScene(first.id).id).toBe(PANEL_SCENE_CATALOG[1]!.id);
  });

  it('starts plain and remembers a scene or None', () => {
    window.localStorage.clear();
    expect(readPanelScene()).toBe(DEFAULT_PANEL_SCENE);
    setPanelScene('forest');
    expect(window.localStorage.getItem(PANEL_SCENE_KEY)).toBe('forest');
    expect(readPanelScene()).toBe('forest');
    setPanelScene(null);
    expect(readPanelScene()).toBeNull();
    window.localStorage.setItem(PANEL_SCENE_KEY, 'volcano');
    expect(readPanelScene()).toBe(DEFAULT_PANEL_SCENE);
  });
});

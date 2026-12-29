// @vitest-environment jsdom
/**
 * The simple appearance controls: plain names, presets, Light / Dark / Match
 * system, and the "Customize…" door to the style library.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { OFFERED_BUILTIN_STYLES, type PersonalStyleSummary } from '@tm8/contract';

import { StyleEditorHost } from './StyleEditorHost';
import { StyleLibrary } from './StyleLibrary';
import { StylePicker } from './StylePicker';
import { closeStyleLibrary } from './style-library-store';
import {
  STYLE_PRESETS,
  appearanceModeOf,
  builtinDisplayTitle,
  darkHalfOf,
  lightHalfOf,
  nextPersonalStyleTitle,
  personalStyleLabels,
  styleDisplayTitle,
} from './style-presets';
import { __resetStyleStoreForTests, getStyleState, installActiveStyle, selectStyle } from './style-store';
import { __resetStyleSyncForTests, chooseStylePair } from './style-sync';

function stubOs(dark: boolean) {
  const query = { matches: dark, addEventListener: () => {}, removeEventListener: () => {} };
  window.matchMedia = (() => query) as unknown as typeof window.matchMedia;
}

function personal(id: string, title: string): PersonalStyleSummary {
  return {
    id,
    ref: `personal:${id}`,
    title,
    foundation: 'builtin:signal-light',
    varCount: 0,
    hasCss: false,
    tags: [],
    version: 1,
    resolvedHash: null,
    publishedAs: null,
    publishedVersion: null,
    pulledFrom: null,
    updatedAt: '2026-12-01T00:00:00Z',
  };
}

beforeEach(() => {
  localStorage.clear();
  stubOs(false);
  __resetStyleSyncForTests();
  __resetStyleStoreForTests();
  installActiveStyle();
  selectStyle('builtin:signal-light');
});

afterEach(() => {
  cleanup();
  closeStyleLibrary();
});

describe('plain names', () => {
  it('never shows another product’s name for an offered built-in, and keeps the ids', () => {
    for (const b of OFFERED_BUILTIN_STYLES) {
      expect(builtinDisplayTitle(b.id)).not.toMatch(/chatgpt/i);
    }
    expect(builtinDisplayTitle('builtin:signal-light')).toBe('Signal Light');
    expect(builtinDisplayTitle('builtin:signal-dark')).toBe('Signal Dark');
    expect(STYLE_PRESETS.map((p) => p.light.id)).toEqual(['builtin:signal-light', 'builtin:native-light']);
    /* Retired, and still somebody's foundation: its name is a plain one too. */
    expect(styleDisplayTitle('builtin:chatgpt-light', 'ChatGPT Light')).toBe('Soft Light');
  });

  it('labels unnamed personal styles "My style N" without touching named ones', () => {
    const labels = personalStyleLabels([personal('b', 'New style'), personal('a', 'New style'), personal('c', 'Night shift')]);
    expect(labels.get('personal:a')).toBe('My style 1');
    expect(labels.get('personal:b')).toBe('My style 2');
    expect(labels.get('personal:c')).toBe('Night shift');
    expect(nextPersonalStyleTitle([personal('a', 'New style'), personal('b', 'My style 3')])).toBe('My style 4');
  });
});

describe('light, dark and match system', () => {
  it('reads the mode and both halves from the chosen preset', () => {
    selectStyle('builtin:native-dark');
    const state = getStyleState();
    expect(appearanceModeOf(state)).toBe('dark');
    expect(lightHalfOf(state)).toBe('builtin:native-light');
    expect(darkHalfOf(state)).toBe('builtin:native-dark');
  });

  it('the picker switches mode within the preset instead of resetting it', async () => {
    selectStyle('builtin:native-light');
    render(<StylePicker seam={null} spaceId={null} />);
    expect(screen.getByTestId('style-mode-light').getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    });
    expect(getStyleState().current.ref).toBe('builtin:native-dark');
    expect(getStyleState().followOs).toBe(false);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Match system' }));
    });
    const state = getStyleState();
    expect(state.followOs).toBe(true);
    expect(state.current.ref).toBe('builtin:native-light');
    expect(state.dark?.ref).toBe('builtin:native-dark');
    /* A set is a light and a dark one by itself, and says nothing about it. */
    expect(screen.queryByTestId('style-pair-note')).toBeNull();
  });

  it('a preset swatch picks one half, or the pair when matching the system', async () => {
    render(<StylePicker seam={null} spaceId={null} />);
    const group = screen.getByRole('radiogroup', { name: 'Colours' });
    expect(within(group).getByRole('radio', { name: 'Signal' }).getAttribute('aria-checked')).toBe('true');

    await act(async () => {
      fireEvent.click(within(group).getByRole('radio', { name: 'Blue' }));
    });
    expect(getStyleState().current.ref).toBe('builtin:native-light');

    await act(async () => {
      await chooseStylePair('builtin:native-light', 'builtin:native-dark');
    });
    await act(async () => {
      fireEvent.click(within(group).getByRole('radio', { name: 'Signal' }));
    });
    const state = getStyleState();
    expect(state.followOs).toBe(true);
    expect(state.current.ref).toBe('builtin:signal-light');
    expect(state.dark?.ref).toBe('builtin:signal-dark');
  });
});

describe('the style library', () => {
  it('"Customize…" opens it from the shell host, outside the menu', async () => {
    render(
      <>
        <StylePicker seam={null} spaceId={null} />
        <StyleEditorHost seam={{} as never} spaceId={null} members={[]} />
      </>,
    );
    expect(screen.queryByTestId('style-library')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Customize…' }));
    });
    const library = screen.getByRole('dialog', { name: 'Styles' });
    expect(library.textContent).not.toMatch(/chatgpt|follow os/i);
    await act(async () => {
      fireEvent.click(within(library).getByRole('button', { name: 'Close' }));
    });
    expect(screen.queryByTestId('style-library')).toBeNull();
  });

  it('is dark where the app is, though it hangs outside of it', async () => {
    selectStyle('builtin:signal-dark');
    render(<StyleLibrary seam={null} spaceId={null} members={[]} onClose={() => {}} onOpenEditor={() => {}} />);
    const sheet = screen.getByTestId('style-library');
    expect(sheet.closest('[data-theme="dark"]')).not.toBeNull();
    await act(async () => { selectStyle('builtin:signal-light'); });
    expect(sheet.closest('[data-theme="dark"]')).toBeNull();
  });

  it('offers one light slot and one dark slot when matching the system', async () => {
    await chooseStylePair('builtin:signal-light', 'builtin:signal-dark');
    await act(async () => {
      render(<StyleLibrary seam={null} spaceId={null} members={[]} onClose={() => {}} onOpenEditor={() => {}} />);
    });
    const names = (testId: string) => [...screen.getByTestId(testId).querySelectorAll('option')].map((o) => o.textContent);
    expect(names('style-pair-light')).toEqual(['Signal Light', 'Blue Light']);
    expect(names('style-pair-dark')).toEqual(['Signal Dark', 'Blue Dark']);

    await act(async () => {
      fireEvent.change(screen.getByLabelText('When this device is dark'), { target: { value: 'builtin:native-dark' } });
    });
    const state = getStyleState();
    expect(state.current.ref).toBe('builtin:signal-light');
    expect(state.dark?.ref).toBe('builtin:native-dark');
    expect(state.followOs).toBe(true);
  });

  it('lists an unnamed personal style as "My style 1" and opens the editor from it', async () => {
    const opened: unknown[] = [];
    let closed = 0;
    await act(async () => {
      render(
        <StyleLibrary
          seam={{ personalStyles: async () => ({ items: [personal('a', 'New style')] }) as never }}
          spaceId={null}
          members={[]}
          onClose={() => {
            closed += 1;
          }}
          onOpenEditor={(target) => opened.push(target)}
        />,
      );
    });
    expect(await screen.findByText('My style 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit My style 1' }));
    expect(opened).toEqual([{ kind: 'personal', id: 'a' }]);
    expect(closed).toBe(1);
  });
});

describe('switching Light and Dark keeps your own light style', () => {
  afterEach(() => { localStorage.clear(); });
  it('returns to the custom light style after Dark, unless it is a preset', async () => {
    const { lightHalfOf, rememberLightStyle } = await import('./style-presets');
    selectStyle('builtin:signal-dark');
    const dark = getStyleState();
    expect(lightHalfOf(dark)).toBe('builtin:signal-light');
    rememberLightStyle('personal:mine' as never);
    expect(lightHalfOf(dark)).toBe('personal:mine');
    expect(lightHalfOf(dark, () => false), 'a style that no longer exists is not used').not.toBe('personal:mine');
    const { forgetLightStyle } = await import('./style-presets');
    forgetLightStyle();
    expect(lightHalfOf(dark), 'after choosing a preset on purpose, Light is its light half').toBe('builtin:signal-light');
  });
});

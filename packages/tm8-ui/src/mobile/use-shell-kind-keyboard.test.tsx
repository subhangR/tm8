// @vitest-environment jsdom
/**
 * PR 1700 B1 (26 Dec 2026): with interactive-widget=resizes-content the soft
 * keyboard shrinks window.innerHeight. A touch tablet typing in landscape
 * (1024x768 -> 1024x438) flipped to the phone shell, which replaced the page
 * and took the focus, closing the keyboard. The live hook reads the SCREEN.
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useShellKind } from './useShellKind';

function device(screenW: number, screenH: number, innerW: number, innerH: number) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q === '(pointer: coarse)', media: q, addEventListener() {}, removeEventListener() {},
  }));
  Object.defineProperty(window, 'screen', { configurable: true, value: { width: screenW, height: screenH } });
  resize(innerW, innerH);
}
function resize(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: h });
  window.dispatchEvent(new Event('resize'));
}

beforeEach(() => { window.location.hash = ''; window.localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the soft keyboard does not switch the shell', () => {
  it('a touch tablet in landscape stays desktop when the keyboard opens', () => {
    device(1024, 768, 1024, 768);
    const { result } = renderHook(() => useShellKind());
    expect(result.current.shell).toBe('desktop');
    act(() => resize(1024, 438));
    expect(result.current.shell).toBe('desktop');
  });

  it('a phone in landscape is the phone shell, keyboard or not', () => {
    device(390, 844, 844, 390);
    const { result } = renderHook(() => useShellKind());
    expect(result.current.shell).toBe('mobile');
    act(() => resize(844, 150));
    expect(result.current.shell).toBe('mobile');
  });

  it('a phone in portrait stays the phone shell when the keyboard opens', () => {
    device(390, 844, 390, 844);
    const { result } = renderHook(() => useShellKind());
    expect(result.current.shell).toBe('mobile');
    act(() => resize(390, 500));
    expect(result.current.shell).toBe('mobile');
  });
});

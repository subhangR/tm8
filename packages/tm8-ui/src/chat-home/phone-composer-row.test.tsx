// @vitest-environment jsdom
/**
 * THE PHONE'S ROW UNDER THE FIELD, AND THE ENTITY TRAY.
 *
 * WHY MOST OF THIS READS A STYLESHEET. jsdom lays nothing out: no test here can see a
 * 44px control become 36, or a row that started to overflow. That is measured in a browser
 * (`e2e/capture-chat-composer.mjs`); this is the part that runs everywhere, and it fails
 * the moment a declaration goes.
 */
import { readFileSync } from 'node:fs';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { MobileSurfaceProvider } from '../mobile';
import { EntityTray } from './EntityTray';
import type { ChatTurn, ChatTurnPart } from './types';

/* FROM THE CWD, not from `import.meta.url` — in a jsdom environment that URL
   resolves against the DOCUMENT base, not this directory. Same note as
   `phone-chat-defects.test.tsx`. */
const SRC = `${process.cwd()}/src`;
const RAW = readFileSync(`${SRC}/chat-home/chat-home.css`, 'utf8');
/* COMMENTS OUT FIRST, and both halves of that cost a round trip here.
   This file is more prose than CSS, so (a) a rule is preceded by `*​/` far more
   often than by `}`, which broke a "rule starts after the previous one ends"
   boundary, and (b) a guard asserting a selector is ABSENT matched the comment
   ABOVE the rule explaining why that selector was not used. A stylesheet guard
   must read declarations, not the argument for them. */
const CSS = RAW.replace(/\/\*[\s\S]*?\*\//g, '');

/** The declaration block of the first rule whose selector matches `needle`. */
function ruleBody(needle: string): string {
  const at = CSS.indexOf(needle);
  expect(at, `no rule matching ${needle} in chat-home.css`).toBeGreaterThan(-1);
  const open = CSS.indexOf('{', at);
  const close = CSS.indexOf('}', open);
  return CSS.slice(open + 1, close);
}

/** Every rule in the file whose selector is EXACTLY `selector`, given RAW (this
 *  escapes it). A guard that reads only the first match is blind to the defect
 *  coming back in a second rule that overrides it, which is how a first-match
 *  assertion goes green on the regression it was written for — and it is not
 *  hypothetical here: the phone had two `.tch-picks` rules saying opposite
 *  things about `flex-wrap`, and asserting the first one read the arrangement
 *  that lost. Asserting the COUNT is what makes that visible. */
function rulesFor(selector: string): string[] {
  const out: string[] = [];
  const pattern = new RegExp(
    `^\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`,
    'gm',
  );
  for (const m of CSS.matchAll(pattern)) out.push(m[1] ?? '');
  return out;
}

let seq = 0;
const id = (n: number): string => `01900000-00dd-7000-8000-${String(n).padStart(12, '0')}`;

const call = (name: string, args: unknown, result?: unknown): ChatTurnPart[] => {
  const toolCallId = `tc-${(seq += 1)}`;
  const parts: ChatTurnPart[] = [
    { kind: 'tool_call', seq: (seq += 1), toolCallId, name, args, state: 'completed' },
  ];
  if (result !== undefined) {
    parts.push({ kind: 'tool_result', seq: (seq += 1), toolCallId, content: result });
  }
  return parts;
};

const turn = (parts: ChatTurnPart[]): ChatTurn => ({
  messageId: `msg-${(seq += 1)}` as EntityId,
  role: 'assistant',
  author: null,
  createdAt: '2026-08-20T10:00:00.000Z',
  body: '',
  parts,
});

describe('the stylesheet these guards read is actually parseable', () => {
  /**
   * THIS ONE EXISTS BECAUSE IT CAUGHT ME, and the failure it catches is one no
   * other test in this file can see.
   *
   * Editing the prose above a rule left a stray `*​/` after an already-closed
   * comment. Every source guard below stayed GREEN — they match text, and the
   * text was all still there — while the browser reported the pill back at its
   * base 24px, because the orphaned prose is a parse error and a real CSS
   * parser drops the rule that follows it.
   *
   * So: a source-regex guard cannot tell a declaration that APPLIES from one
   * that merely EXISTS. This is the cheapest thing that can, and this file is
   * ~60% prose, so the hazard is structural rather than a one-off slip.
   */
  it('has balanced comments, so no rule is orphaned by a stray terminator', () => {
    let depth = 0;
    for (let i = 0; i < RAW.length - 1; i += 1) {
      if (RAW.startsWith('/*', i) && depth === 0) depth = 1;
      else if (RAW.startsWith('*/', i) && depth === 1) depth = 0;
      else if (RAW.startsWith('*/', i) && depth === 0) {
        const line = RAW.slice(0, i).split('\n').length;
        expect.fail(`stray comment terminator at chat-home.css:${line} — the rule after it is dropped`);
      }
    }
    expect(depth, 'an unterminated comment swallows the rest of the file').toBe(0);
  });

  /** Comment stripping is what every guard below reads through, so a `{` or `}`
   *  left unbalanced by it would silently reshape every `ruleBody` result. */
  it('has balanced braces once the prose is stripped', () => {
    const open = (CSS.match(/\{/g) ?? []).length;
    const close = (CSS.match(/\}/g) ?? []).length;
    expect(open).toBe(close);
  });
});

describe('the entity tray is absent on the phone', () => {
  /**
   * The 01a01c91 ruling ("many chips in horizontal scroll ... remove those
   * chips completely") is now enforced STRUCTURALLY: S4 removed the chips
   * from the tray on every surface — the thread's entities live in the
   * ledger panel, which is handler-gated (D1) and so also absent on a
   * MobileShell that wires no opener. What remains phone-relevant here is
   * the tray's own honesty rule: no handlers ⇒ no row at all, never an
   * empty band or a dead control.
   */
  it('renders no tray row at all when the phone wires nothing', () => {
    const view = render(
      <MobileSurfaceProvider sheetHost={null}>
        <EntityTray />
      </MobileSurfaceProvider>,
    );
    expect(view.queryByTestId('chat-entity-tray')).toBeNull();
    expect(view.queryAllByTestId('chat-entity-chip')).toHaveLength(0);
  });

  /** A phone host that DID wire the stages would still get its tabs — the
   *  gate is handlers, not the device. (Fleet's tab is absorbed by the
   *  ledger panel's scope picker — ruling 11 — so Graph is the one stage.) */
  it('keeps a phone host its stage tab while still drawing no chips', () => {
    const view = render(
      <MobileSurfaceProvider sheetHost={null}>
        <EntityTray onStage={() => {}} />
      </MobileSurfaceProvider>,
    );
    expect(view.queryAllByTestId('chat-entity-chip')).toHaveLength(0);
    expect(view.getByTestId('chat-entity-tray')).toBeTruthy();
    expect(view.getByRole('button', { name: /Graph/ })).toBeTruthy();
    expect(view.queryByRole('button', { name: /Fleet/ })).toBeNull();
  });
});

describe('the row under the field, on the phone', () => {
  const ROW = readFileSync(`${SRC}/chat-home/composer/box-row.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rowRules = (selector: string): string[] => [...ROW.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((rule) => rule[1]!.split(',').some((one) => one.trim() === selector)).map((rule) => rule[2]!);
  const PHONE = ".cv2-root[data-shell='mobile']";

  /**
   * "ask / plan widget is good, but its too height, decrease its height a bit"
   * (01a01c91). The pills are gone altogether: a control is a word with an icon on
   * the box's own ground, so it looks as high as its text, and is 44 to a thumb.
   */
  it('gives every control of the row the 44px floor, with no pill drawn around it', () => {
    expect(rowRules(`${PHONE} .tch-composer .tch-pop__trigger`).join()).toMatch(/min-height:\s*var\(--mobile-touch-min, 44px\)/);
    expect(rowRules(`${PHONE} .tch-composer .tch-attach .tch-pop__trigger`).join()).toMatch(/width:\s*var\(--mobile-touch-min, 44px\)/);
    const base = rowRules('.tch-pop__trigger').join();
    expect(base).toMatch(/border:\s*0/);
    expect(base).toMatch(/background:\s*none/);
  });

  /** The box at rest is 366 by 120 on a phone of 390 by 844. */
  it('keeps the row as high as it was, so the box keeps its size', () => {
    expect(rowRules(`${PHONE} .tch-composer .ri-card__foot`).join()).toMatch(/min-height:\s*46px/);
    expect(rowRules('.tch-pop__trigger').join()).toMatch(/min-height:\s*32px/);
  });

  it('is one row that never scrolls sideways; in a narrow box words go before controls', () => {
    expect(ruleBody(`${PHONE} .ri-card__foot {`)).toMatch(/flex-wrap:\s*nowrap/);
    expect(rowRules(`${PHONE} .tch-picks`).join()).not.toMatch(/overflow-x/);
    // First the project and the effort, which stand one press away, then the sentence becomes one word.
    const wide = ROW.indexOf('@container (max-width: 620px)');
    const narrow = ROW.indexOf('@container (max-width: 460px)');
    expect(wide).toBeGreaterThan(-1);
    expect(narrow).toBeGreaterThan(wide);
    expect(ROW.slice(wide, narrow)).toMatch(/\.tch-project[\s\S]*\.tch-pop__sub:not\(\[data-saving\]\)[\s\S]*display:\s*none/);
    expect(ROW.slice(narrow)).toMatch(/\.tch-settings__does[\s\S]*display:\s*none[\s\S]*\.tch-settings__one\s*\{\s*display:\s*inline/);
  });

  /** Send and the attach control are the row's actions; a misfire on Send costs a message. */
  it('keeps Send on the 44px floor', () => {
    const send = ruleBody(`${PHONE} .tch-send`);
    expect(send).toMatch(/min-block-size:\s*var\(--mobile-touch-min\)/);
    expect(send).toMatch(/min-inline-size:\s*var\(--mobile-touch-min\)/);
  });

  /** Send keeps the 44px target and draws a disc of 36 inside it. */
  it('draws Send as a disc of 36 inside the 44px target', () => {
    const disc = rulesFor(".cv2-root[data-shell='mobile'] .tch-composer .ri-card__foot .tch-send");
    expect(disc.length).toBe(1);
    expect(disc[0]).toMatch(/width:\s*var\(--mobile-touch-min\)/);
    expect(disc[0]).toMatch(/padding:\s*var\(--pn-space-1\)/);
    expect(disc[0]).toMatch(/background-clip:\s*content-box/);
  });
});

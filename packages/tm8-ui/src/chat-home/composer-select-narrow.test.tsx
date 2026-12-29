// @vitest-environment jsdom
/**
 * THE FIELD OF A SHORT LIST SAYS WHAT IS CHOSEN, at every width.
 *
 * It used to hide a teammate's name in a narrow box and keep the face alone. The box
 * has no such field any more ("This chat" took its place), and where it still stands,
 * in the panel of the agents and in the loop form, there is room for the name.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import type { EntityId } from '@tm8/contract';
import { ComposerSelect } from './ComposerSelect';

const ACTOR_ID = '019f0000-0000-7000-8000-0000000000a1' as EntityId;

const TEAMMATES = [
  { id: ACTOR_ID, label: 'Opus 5 Teammate', actor: { id: ACTOR_ID, avatar: null } },
];
const MODELS = [{ id: 'claude-opus-5', label: 'Claude Opus 5', hint: 'Anthropic' }];

describe('ComposerSelect', () => {
  it('a teammate is a face and a name', () => {
    const { getByTestId } = render(
      <ComposerSelect
        label="Who does it"
        testId="crew-teammate"
        options={TEAMMATES}
        value={ACTOR_ID}
        onChange={vi.fn()}
        emptyNote="This space has no teammate yet."
      />,
    );
    expect(getByTestId('crew-teammate').textContent).toContain('Opus 5 Teammate');
    const css = readFileSync(`${process.cwd()}/src/chat-home/composer-select.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/tch-pick__value[^{]*\{[^}]*display:\s*none/);
  });

  it('keeps the full selection reachable as a tooltip, since the visible value is ellipsized or hidden', () => {
    const { getByTestId } = render(
      <ComposerSelect
        label="Chat model"
        testId="tch-model"
        options={MODELS}
        value="claude-opus-5"
        onChange={vi.fn()}
        emptyNote="No model is available from the launch catalog."
      />,
    );

    const trigger = getByTestId('tch-model');
    expect(trigger.getAttribute('title')).toBe('Claude Opus 5');
    /* AND THE ACCESSIBLE NAME IS STILL THE LABEL ALONE. The tooltip is for the
       eye; folding the selection into the name would rename the control on
       every change and break every query that ever found it — the rule this
       component's own docblock sets. Asserting it here is what stops the
       tooltip from drifting into `aria-label` the next time someone wants the
       value announced. */
    expect(trigger.getAttribute('aria-label')).toBe('Chat model');
  });
});

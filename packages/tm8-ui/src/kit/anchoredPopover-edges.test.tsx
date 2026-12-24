// @vitest-environment jsdom
/** A popover as tall as the window ends inside it, whether or not its padding and border are counted in its height. */
import { cleanup, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, it } from 'vitest';
import { POPOVER_MARGIN_PX, useAnchoredPopover } from './anchoredPopover';

afterEach(cleanup);

function Card({ boxSizing }: { boxSizing: 'content-box' | 'border-box' }) {
  const ref = useRef<HTMLDivElement>(null);
  const style = useAnchoredPopover(true, () => ({ top: 700, bottom: 730, left: 0, right: 40 }), ref, { side: 'right', align: 'end' });
  return <div ref={ref} data-testid="card" style={{ padding: 16, border: '1px solid', boxSizing, ...style }} />;
}

it.each([['content-box', 34], ['border-box', 0]] as const)('%s', (boxSizing, around) => {
  render(<Card boxSizing={boxSizing} />);
  expect(screen.getByTestId('card').style.maxHeight).toBe(`${window.innerHeight - 2 * POPOVER_MARGIN_PX - around}px`);
});

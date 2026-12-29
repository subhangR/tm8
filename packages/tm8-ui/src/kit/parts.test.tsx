// @vitest-environment jsdom
/**
 * The shared parts: what each promises a person who presses, reads or listens. Sizes are in the stylesheet, which jsdom
 * does not lay out, so they are held as text here.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, EmptyState, ListHeading, Notice, Row, Rows, StateMark } from './index';

afterEach(cleanup);

describe('Button', () => {
  it('runs on a press, and is no submit button by accident', () => {
    const run = vi.fn();
    render(<Button onClick={run}>Open</Button>);
    const button = screen.getByRole('button', { name: 'Open' });
    fireEvent.click(button);
    expect(run).toHaveBeenCalledTimes(1);
    expect(button.getAttribute('type')).toBe('button');
  });

  it('refused: it says why, stays reachable by the keyboard, and does nothing (D28)', () => {
    const run = vi.fn();
    render(<Button refused="Only an admin can do this" onClick={run}>Delete</Button>);
    const button = screen.getByRole('button', { name: 'Delete' });
    fireEvent.click(button);
    expect(run).not.toHaveBeenCalled();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(button.getAttribute('title')).toBe('Only an admin can do this');
  });
});

describe('Row', () => {
  it('the whole row is one button with its words as the name', () => {
    const open = vi.fn();
    render(<Row title="Write the release notes" detail="Forge" aside="4 min" onOpen={open} />);
    const button = screen.getByRole('button', { name: /Write the release notes.*Forge.*4 min/ });
    fireEvent.click(button);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('a row that opens nothing is no button', () => {
    render(<Row title="Read only" />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Read only')).toBeTruthy();
  });

  it('its action is a button beside it, never one inside the other', () => {
    render(<Row title="One" onOpen={() => undefined} action={<Button>Answer</Button>} />);
    expect(within(screen.getByRole('button', { name: 'One' })).queryByRole('button')).toBeNull();
    expect(screen.getByRole('button', { name: 'Answer' })).toBeTruthy();
  });

  it('the first one is marked, and every other row is not', () => {
    const { container } = render(<Rows label="Needs you"><Row first title="Approve the second step?" /><Row title="Another one" /></Rows>);
    expect([...container.querySelectorAll('.kit-row')].map((row) => row.hasAttribute('data-first'))).toEqual([true, false]);
  });

  it('Rows is a named list with one item for each row', () => {
    render(
      <Rows label="Working">
        {['a', 'b'].map((title) => <Row key={title} title={title} />)}
        {null}
      </Rows>,
    );
    expect(within(screen.getByRole('list', { name: 'Working' })).getAllByRole('listitem')).toHaveLength(2);
  });
});

describe('ListHeading', () => {
  it('says the full count, and has one door', () => {
    const open = vi.fn();
    render(<ListHeading count={2237} door={{ label: 'All agents', onOpen: open }}>Ended</ListHeading>);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Ended 2,237');
    fireEvent.click(screen.getByRole('button', { name: 'All agents' }));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('a count tm8 does not know is no zero', () => {
    render(<ListHeading count={null}>Ended</ListHeading>);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Ended');
  });

  it('a true zero is said', () => {
    render(<ListHeading count={0}>Working</ListHeading>);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Working 0');
  });
});

describe('EmptyState', () => {
  it('is one line, with what to do about it when there is something', () => {
    const run = vi.fn();
    render(<EmptyState action={{ label: 'New task', run }}>No tasks yet.</EmptyState>);
    expect(screen.getByText('No tasks yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New task' }));
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('Notice', () => {
  it('a failure is announced, says what happened and why, and offers what to do now', () => {
    const retry = vi.fn();
    render(
      <Notice title="The model could not be changed" actions={[{ label: 'Try again', run: retry }]} dismiss={{ label: 'Close', run: () => undefined }}>
        The server did not answer. What you wrote is still here.
      </Notice>,
    );
    const notice = screen.getByRole('alert', { name: 'The model could not be changed' });
    expect(notice.textContent).toContain('What you wrote is still here.');
    fireEvent.click(within(notice).getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(within(notice).getAllByRole('button').map((b) => b.textContent)).toEqual(['Try again', 'Close']);
  });

  it('something worth knowing does not interrupt', () => {
    render(<Notice tone="note" title="GitHub is not connected" />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status', { name: 'GitHub is not connected' })).toBeTruthy();
  });

  it('only one that asks stands on the plate; one in trouble has a lamp, and none has a frame', () => {
    const { container, rerender } = render(<Notice tone="wait" title="The account is used up" />);
    expect(container.querySelector('.kit-notice.kit-plate')).toBeTruthy();
    rerender(<Notice title="The model could not be changed" />);
    expect(container.querySelector('.kit-plate')).toBeNull();
    expect(container.querySelector('.kit-notice__lamp')?.getAttribute('aria-hidden')).toBe('true');
    rerender(<Notice tone="note" title="GitHub is not connected" />);
    expect(container.querySelector('.kit-plate, .kit-notice__lamp')).toBeNull();
  });
});

describe('StateMark', () => {
  it('the word carries the state; the dot is decoration, and rest has none', () => {
    const { container, rerender } = render(<StateMark tone="run">Working</StateMark>);
    expect(container.textContent).toBe('Working');
    expect(container.querySelector('.kit-state__dot')?.getAttribute('aria-hidden')).toBe('true');
    rerender(<StateMark tone="quiet">Done</StateMark>);
    expect(container.querySelector('.kit-state__dot')).toBeNull();
  });

  it('the reason reaches a pointer and a screen reader', () => {
    const { container } = render(<StateMark tone="quiet" reason="The server has not answered yet">Checking</StateMark>);
    expect(container.querySelector('.kit-state')?.getAttribute('title')).toBe('The server has not answered yet');
    expect(container.textContent).toBe('Checking. The server has not answered yet');
  });
});

describe('the smallest sizes, in the stylesheet', () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'parts.css'), 'utf8');

  it('nothing pressed is under 32 on a laptop, and a thumb gets the touch floor', () => {
    const [laptop, phone] = [/^\.cv2-root \{([^}]*)\}/m, /^\.cv2-root\[data-shell='mobile'\] \{([^}]*)\}/m].map((block) => block.exec(css)![1]!);
    const sizes = (block: string) => [...block.matchAll(/--kit-(?:ctl|row|row-2): (\d+)px/g)].map((m) => Number(m[1]));
    expect(sizes(laptop!)).toHaveLength(3);
    expect(Math.min(...sizes(laptop!))).toBeGreaterThanOrEqual(32);
    expect(phone).toContain('--kit-ctl: var(--mobile-touch-min, 44px)');
    expect(Math.min(...sizes(phone!))).toBeGreaterThanOrEqual(44);
  });

  it('every height is one of those sizes, so a look sets them in one place', () => {
    expect([...css.matchAll(/min-height: ([^;]+);/g)].map((m) => m[1]).filter((height) => !height!.startsWith('var(--kit-'))).toEqual([]);
  });

  it('type and colour come from the tokens', () => {
    expect(css).not.toMatch(/font-size: \d/);
    expect(css).not.toMatch(/letter-spacing: (?!var\()/);
    expect(css).not.toMatch(/text-transform|gradient|blur/);
  });
});

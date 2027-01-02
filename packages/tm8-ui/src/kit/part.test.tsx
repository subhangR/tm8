// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { part } from './part';

afterEach(cleanup);
/** A file that is there when the test says so. */
function file<T>() {
  let here!: (found: T) => void;
  let gone!: (error: Error) => void;
  const load = vi.fn(() => new Promise<T>((yes, no) => { here = yes; gone = no; }));
  return { load, here: (found: T) => act(async () => { here(found); }), gone: () => act(async () => { gone(new Error('404')); }) };
}
const Hello = ({ to }: { to: string }) => <p>{`Hello ${to}`}</p>;

describe('a part of the app', () => {
  it('is asked for when it is first shown, says so meanwhile with what it knows, and is then there at once', async () => {
    const f = file<typeof Hello>();
    const Part = part<{ to: string }>('The greeting', f.load, ({ to }) => <p>{`Soon ${to}`}</p>);
    expect(f.load).not.toHaveBeenCalled();
    const first = render(<Part to="you" />);
    expect(screen.getByText('Soon you')).toBeTruthy();
    await f.here(Hello);
    expect(screen.getByText('Hello you')).toBeTruthy();
    first.unmount();
    render(<Part to="me" />);
    expect(screen.getByText('Hello me')).toBeTruthy();
    expect(f.load).toHaveBeenCalledTimes(1);
  });

  it('does not begin anew when what is around it draws again', async () => {
    const f = file<typeof Hello>();
    const began = vi.fn();
    const Part = part<{ to: string }>('The greeting', f.load);
    const view = render(<Part to="you" />);
    await f.here(function Counted({ to }) { useEffect(() => { began(); }, []); return <p>{to}</p>; });
    view.rerender(<Part to="all" />);
    view.rerender(<Part to="us" />);
    expect(screen.getByText('us')).toBeTruthy();
    expect(began).toHaveBeenCalledTimes(1);
  });

  it('that cannot be had says so in its place', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const f = file<typeof Hello>();
    const Part = part<{ to: string }>('The greeting', f.load);
    render(<Part to="you" />);
    await f.gone();
    expect(screen.getByRole('alert').textContent).toContain('The greeting could not be loaded.');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    quiet.mockRestore();
  });
});

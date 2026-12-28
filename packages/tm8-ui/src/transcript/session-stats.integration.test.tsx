// @vitest-environment jsdom
/**
 * THE WHOLE CHAIN, ONCE — host helper → seam → hook → panel.
 *
 * Every other test in this lane holds one link to account with the next one
 * faked. That is the right shape for a rule, and it is exactly the shape that
 * ships a surface which is correct in every part and renders nothing: the
 * helper could return `undefined`, the hook could ask for the wrong options,
 * the fixture arm could answer the explained empty, and each unit test would
 * still be green.
 *
 * So this one runs `sessionStatsSurfaceFor` against the REAL fixture seam and
 * reads the numbers back off the DOM. It is deliberately assertion-heavy about
 * values rather than about structure: the fixture's exited arm is built so that
 * `0` and `—` both appear, and a chain that quietly lost the distinction
 * anywhere along it fails here.
 */
import { fireEvent, render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { sessionExited, sessionFailed } from '../fixtures';
import { MobileSurfaceProvider } from '../mobile';
import { sessionStatsSurfaceFor } from '../views/sessionStatsSurface';

/** The page of the agent, with "What it used" opened: it is read only then. */
async function mount(id: string) {
  const seam = createFixtureSeam();
  const view = render(<>{sessionStatsSurfaceFor(seam, id)}</>);
  const used = await waitFor(() => { const found = view.container.querySelector<HTMLDetailsElement>('.ap-figures'); expect(found).toBeTruthy(); return found!; });
  used.open = true;
  fireEvent(used, new Event('toggle'));
  return view;
}

describe('the exited session’s post-mortem, end to end over the fixture seam', () => {
  it('reads real numbers through the real helper, keeping 0 and — apart', async () => {
    const { getByTestId } = await mount(sessionExited.id);
    await waitFor(() => expect(getByTestId('session-stats').dataset.phase).toBe('ready'));

    // A MEASURED ZERO survives the whole chain as a digit…
    const output = getByTestId('session-stats-token-output');
    expect(output.textContent).toContain('0');
    expect(output.dataset.hollow).toBe('false');

    // …and an UNREPORTED field survives it as a dash. Both from one page.
    expect(getByTestId('session-stats-token-cache-read').dataset.hollow).toBe('true');
    expect(getByTestId('session-stats-token-cache-create').dataset.hollow).toBe('true');

    // The total is the sum of the two reported fields, and says it is a floor.
    expect(getByTestId('session-stats-total').textContent).toBe('12,400');
    expect(getByTestId('session-stats-total-partial')).toBeTruthy();

    // The malformed-line marker made it through with its real count.
    expect(getByTestId('session-stats-malformed').textContent).toMatch(/3 lines/);
    // …while `partial: false` means the tail warning correctly stays away.
    expect(getByTestId('session-stats').textContent).not.toMatch(/newest part/i);

    expect(getByTestId('session-stats-models').textContent).toContain('Fable 5');
  });

  it('asks the seam for the file accounting, which only a one-shot read can afford', async () => {
    // Proves the `files: true` option actually reaches the seam: the fixture
    // attaches `fileChanges` ONLY when asked, exactly as the server does.
    const { getByTestId } = await mount(sessionExited.id);
    await waitFor(() => expect(getByTestId('session-stats-files-provenance')).toBeTruthy());
    expect(getByTestId('session-stats-files-provenance').textContent).toMatch(/^\d+, \+\d/);
  });

  it('renders the explained empty, per reason, for a session with no transcript', async () => {
    // Every fixture session but the live one and the exited one answers
    // `no_transcript_file`, so this is the common real-world case: a panel that
    // states why there is nothing rather than a grid of zeroes.
    const { getByTestId } = await mount(sessionFailed.id);
    await waitFor(() => expect(getByTestId('session-stats').dataset.phase).toBe('unavailable'));
    expect(getByTestId('session-stats-unavailable').textContent).toMatch(
      /^It has no record/,
    );
  });

  it('returns nothing at all when the host has no seam — never an empty panel', () => {
    // An absent host must degrade to the canvas as it was, not to a panel of
    // dashes claiming the provider reported nothing.
    expect(sessionStatsSurfaceFor(undefined, sessionExited.id)).toBeUndefined();
    expect(sessionStatsSurfaceFor(createFixtureSeam(), null)).toBeUndefined();
  });

  it('says on a phone which agent it is: the views stand there where a laptop has its name', async () => {
    const surface = () => <>{sessionStatsSurfaceFor(createFixtureSeam(), sessionExited.id)}</>;
    const phone = render(<MobileSurfaceProvider sheetHost={document.body}>{surface()}</MobileSurfaceProvider>);
    await waitFor(() => expect(phone.container.querySelector('h1')?.textContent).toBe(sessionExited.title));
    phone.unmount();
    const laptop = render(surface());
    await waitFor(() => expect(laptop.getByTestId('agent-progress')).toBeTruthy());
    expect(laptop.container.querySelector('h1')).toBeNull();
  });
});

/**
 * HOW FAR A PRODUCT IS: one thin line cut in ten, and the name of the step it is at, under its place. A piece fills as the
 * pages of its step get written. What comes after the start of the build nobody records, so those pieces stay empty and
 * nothing is said about them.
 */
import type { PathStep, ProductPath } from './product-path';

/** A step that has not begun, and one that tm8 cannot see, is `idle` (`productPath`). */
function written(step: PathStep): number {
  if (step.tone === 'idle') return 0;
  const pages = step.partOf ? [step.partOf] : step.pages;
  return pages.filter((page) => page.version !== null).length / pages.length;
}

export function StepLine({ path }: { path: ProductPath }) {
  const { n, name } = path.current;
  return (
    <span className="dsh-line">
      {path.steps.map((step) => (
        <span key={step.id} className="dsh-line__step" aria-hidden>
          <span style={{ width: `${written(step) * 100}%` }} />
        </span>
      ))}
      {/* From the seventh step on it ends under its place: its name would not fit after it. */}
      <span className="dsh-line__at" style={{ gridColumn: n < 7 ? `${n} / -1` : `1 / ${n + 1}`, justifySelf: n < 7 ? 'start' : 'end' }}>
        Step {n}<span className="sr-only"> of {path.steps.length}</span>, {name}
      </span>
    </span>
  );
}

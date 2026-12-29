import { useId, type ReactNode } from 'react';
import { EmptyState, ListHeading } from '../kit';

/** While the server has not answered: one line, and only when it takes long enough to be read. */
export function Wait() {
  return <div className="hm-wait"><EmptyState>Loading</EmptyState></div>;
}

/**
 * One list of Home: its name, how many there are in all, the way to all of them, and a few rows or one line. `count` null:
 * it is not known, and then no number stands there. The door is there as soon as there is something behind it.
 */
export function Part({ name, count, some, all, testId, children }: {
  name: string;
  count: number | null;
  /** Something is in it, whether tm8 knows how much or not. */
  some: boolean;
  all(): void;
  testId: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="hm-part" aria-labelledby={id} data-testid={testId}>
      <ListHeading id={id} count={some ? count : null} door={some ? { label: 'See all', onOpen: all } : null}>{name}</ListHeading>
      {children}
    </section>
  );
}

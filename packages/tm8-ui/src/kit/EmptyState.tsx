import type { ReactNode } from 'react';
import { Button } from './Button';
import './parts.css';

export interface EmptyStateProps {
  /** One line: what is not here. A true sentence about this place, not a greeting. */
  children: ReactNode;
  /** What a person can do about it, when there is something. */
  action?: { label: string; run(): void } | null | undefined;
  testId?: string;
}

/** NOTHING HERE, said in one line where the first row would stand. No picture and no lesson. */
export function EmptyState({ children, action, testId }: EmptyStateProps) {
  return (
    <div className="kit-empty" data-testid={testId}>
      <p className="kit-empty__line">{children}</p>
      {action ? <Button onClick={action.run}>{action.label}</Button> : null}
    </div>
  );
}

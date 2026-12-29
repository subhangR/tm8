import { useId, type ReactNode } from 'react';
import { Button } from './Button';
import './parts.css';

export interface NoticeProps {
  /**
   * `trouble`: something failed; it tells, with a red lamp. `wait`: nothing goes on until the person has chosen; it asks, on
   * the plate, so at most one stands on a screen. `note`: worth knowing, nothing is wrong; one quiet line.
   */
  tone?: 'trouble' | 'wait' | 'note';
  /** What happened, as a sentence. */
  title: string;
  /** Why, when tm8 knows, and what is safe: "What you wrote is still here." */
  children?: ReactNode;
  /** What the person can do now. The first one is the one that helps most. */
  actions?: readonly { label: string; run(): void; refused?: string | null }[];
  /** Puts it away. Its word says what that means here: "Not now", "Close". */
  dismiss?: { label: string; run(): void } | null | undefined;
  testId?: string;
}

/**
 * THE NOTICE: what failed, why, and what to do now. None has a frame: the one frame of a page is the box a person writes in.
 *
 * It takes a title and expects an action: a notice that only says "something went wrong" leaves the person where they
 * were. Where nothing can be done, the text says what tm8 does next.
 */
export function Notice({ tone = 'trouble', title, children, actions = [], dismiss, testId }: NoticeProps) {
  const id = useId();
  return (
    <div className={tone === 'wait' ? 'kit-notice kit-plate' : 'kit-notice'} data-tone={tone} role={tone === 'trouble' ? 'alert' : 'status'} aria-labelledby={id} data-testid={testId}>
      <div className="kit-notice__text">
        <p className="kit-notice__title" id={id}>
          {tone === 'trouble' ? <span className="kit-notice__lamp" aria-hidden="true" /> : null}
          {title}
        </p>
        {children ? <div className="kit-notice__body">{children}</div> : null}
      </div>
      {actions.length > 0 || dismiss ? (
        <div className="kit-notice__acts">
          {actions.map((action) => (
            <Button key={action.label} refused={action.refused} onClick={action.run}>{action.label}</Button>
          ))}
          {dismiss ? <Button look="quiet" onClick={dismiss.run}>{dismiss.label}</Button> : null}
        </div>
      ) : null}
    </div>
  );
}

import type { ButtonHTMLAttributes, ReactNode } from 'react';
import './parts.css';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled'> {
  /**
   * `primary`: the one thing to press on the screen, at most one. `plain`: everything else with an outline.
   * `quiet`: beside another button, or inside a line.
   */
  look?: 'primary' | 'plain' | 'quiet';
  /** Why it cannot be pressed now. It stays in the tab order and says so (D28); a press does nothing. */
  refused?: string | null | undefined;
  children: ReactNode;
}

/** A button with a word on it. A button without one is `IconBtn`, which asks for a name. */
export function Button({ look = 'plain', refused, className, onClick, title, children, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      className={['kit-btn', `kit-btn--${look}`, className].filter(Boolean).join(' ')}
      title={refused ?? title}
      aria-disabled={refused ? true : undefined}
      onClick={(event) => {
        if (refused) event.preventDefault();
        else onClick?.(event);
      }}
    >
      {children}
    </button>
  );
}

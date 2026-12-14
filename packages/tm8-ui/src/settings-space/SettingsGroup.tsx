/**
 * GROUPED SETTINGS: the card-and-row primitives a settings page lays its
 * controls out with.
 *
 *   <SettingsGroup title="Details">        heading outside, card below
 *     <SettingsRow label="Name" htmlFor={id} description="…">
 *       <input id={id} … />                 control on the right
 *     </SettingsRow>
 *   </SettingsGroup>
 *
 * One row per setting: title and an optional grey description on the left,
 * the control on the right, a hairline between rows. A control too wide for
 * the right column (a textarea) passes `stacked` and sits under the text.
 *
 * Everything is drawn from the style tokens (`--pn-surface`, `--pn-line`, …),
 * so the cards follow whichever style the viewer has on, not one palette.
 */
import type { ReactNode } from 'react';
import './settings-group.css';

export function SettingsGroup({
  title,
  footer,
  testId,
  children,
}: {
  /** Shown above the card. Omit for a card that continues the one above. */
  title?: ReactNode;
  /** Small grey text under the card: what the group as a whole does. */
  footer?: ReactNode;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <section className="set-group" data-testid={testId}>
      {title ? <h4 className="set-group__title">{title}</h4> : null}
      <div className="set-group__card">{children}</div>
      {footer ? <p className="set-group__foot">{footer}</p> : null}
    </section>
  );
}

export function SettingsRow({
  label,
  htmlFor,
  description,
  stacked = false,
  testId,
  children,
}: {
  label: ReactNode;
  /** The control's id, so the visible label names it. */
  htmlFor?: string;
  description?: ReactNode;
  /** Put the control under the text, full width (textareas, long lists). */
  stacked?: boolean;
  testId?: string;
  children?: ReactNode;
}) {
  return (
    <div className="set-row" data-stacked={stacked || undefined} data-testid={testId}>
      <div className="set-row__text">
        {htmlFor ? (
          <label className="set-row__label" htmlFor={htmlFor}>{label}</label>
        ) : (
          <span className="set-row__label">{label}</span>
        )}
        {description ? <span className="set-row__desc">{description}</span> : null}
      </div>
      {children !== undefined ? <div className="set-row__control">{children}</div> : null}
    </div>
  );
}

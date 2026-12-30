/**
 * THE ROWS OF THE ··· DRAWER: what a person sets now and then. Closed, a row
 * is its name and its value on one line; one opens at a time.
 */
import { useId, useState, type ReactNode } from 'react';

export interface LaunchGroupDef {
  id: string;
  title: string;
  /** What it is set to, in a few words. */
  value: string;
  /** It differs from what a launch does by itself. */
  changed?: boolean;
  body: ReactNode;
}

export function LaunchGroups({ groups }: { groups: readonly LaunchGroupDef[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const id = useId();
  return (
    <div className="lcd-drawer__body" data-testid="lcd-groups">
      {groups.map((group) => {
        const on = open === group.id;
        return (
          <section key={group.id} className="lcd-g" data-open={on || undefined}>
            <button type="button" className="lcd-g__h" aria-expanded={on} aria-controls={`${id}-${group.id}`} data-testid={`lcd-g-${group.id}`} onClick={() => setOpen(on ? null : group.id)}>
              <span className="lcd-g__t">{group.title}</span>
              <span className="lcd-g__v" data-changed={group.changed || undefined} title={group.value}>{group.value}</span>
            </button>
            {on ? <div id={`${id}-${group.id}`} className="lcd-g__b" role="group" aria-label={group.title}>{group.body}</div> : null}
          </section>
        );
      })}
    </div>
  );
}

export interface LaunchChoice<V extends string> {
  value: V;
  name: string;
  /** What it means, one short sentence. */
  sub?: string | undefined;
  /** Why it cannot be taken now. */
  off?: string | null | undefined;
}

/** One out of a few, written out: name, and what it means. */
export function ChoiceList<V extends string>({ label, choices, value, onChange, testId }: {
  label: string;
  choices: readonly LaunchChoice<V>[];
  value: V;
  onChange(next: V): void;
  testId: string;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} data-testid={testId}>
      {choices.map((choice) => (
        <label key={choice.value} className="lcd-r" data-off={choice.off ? true : undefined}>
          <input type="radio" name={name} value={choice.value} checked={choice.value === value} disabled={Boolean(choice.off)}
            data-testid={`${testId}-${choice.value || 'auto'}`} onChange={() => onChange(choice.value)} />
          <span className="lcd-r__n">{choice.name}{choice.off ?? choice.sub ? <small>{choice.off ?? choice.sub}</small> : null}</span>
        </label>
      ))}
    </div>
  );
}

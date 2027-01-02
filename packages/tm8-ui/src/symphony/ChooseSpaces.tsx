/** THE SPACES TO SEE, chosen from all of them. It stands in the place of their list, and each press counts at once. */
import { Icon } from './parts';
import { turned } from './shown-spaces';

export function ChooseSpaces({ all, chosen, here, onChoose }: { all: readonly { id: string; name: string }[]; chosen: readonly string[] | null; here: string; onChoose(next: readonly string[] | null): void }) {
  return (
    <div className="dk-choose" role="group" aria-label="Spaces to show" data-testid="symphony-choose-spaces">
      <p><span>On the left and in Town, on this device.</span><span className="dk-gap" /><button type="button" className="dk-link" onClick={() => onChoose(null)}>All</button><button type="button" className="dk-link" onClick={() => onChoose([])}>None</button></p>
      {all.map(({ id, name }) => {
        const on = chosen?.includes(id) ?? true;
        return (
          <button key={id} type="button" className="dk-choose__one" role="checkbox" aria-checked={on} onClick={() => onChoose(turned(all, chosen, id))} data-space-choice={id}>
            <span className="dk-check" aria-hidden="true" data-on={on || undefined}>{on ? <Icon art="done" size={12} /> : null}</span><span className="dk-row__title">{name}</span>{!on && id === here ? <small>open now, so it stays</small> : null}
          </button>
        );
      })}
    </div>
  );
}

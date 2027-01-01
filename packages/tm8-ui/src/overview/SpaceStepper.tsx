/** ‹ | › beside the space's name: slides to the space before or after this one, in the order of the dropdown. */
import { isValidElement } from 'react';
import { VectorIcon } from '../kit/VectorIcon';
import type { SpaceSwitcherProps } from '../shell/SpaceSwitcher';
import { useShellFrame } from '../tab-workspace/view/context';
import './overview.css';

const BACK_ART = ['M10 3.5 5.5 8l4.5 4.5'];
const NEXT_ART = ['M6 3.5 10.5 8 6 12.5'];

export function SpaceStepper() {
  const { gate } = useShellFrame();
  if (!isValidElement<SpaceSwitcherProps>(gate.switcherSlot)) return null;
  const { spaces = [], activeSpaceId, onSelectSpace } = gate.switcherSlot.props;
  const at = spaces.findIndex((space) => space.id === activeSpaceId);
  if (at < 0 || spaces.length < 2) return null;
  const step = (by: number, word: string, art: string[]) => {
    const to = spaces[(at + by + spaces.length) % spaces.length]!;
    return (
      <button type="button" className="ov-step__btn" aria-label={`${word} space: ${to.name}`} title={to.name} onClick={() => onSelectSpace(to.id)}>
        <VectorIcon paths={art} size={13} />
      </button>
    );
  };
  return (
    <div className="ov-step" role="group" aria-label="Move between spaces" data-testid="space-stepper">
      {step(-1, 'Previous', BACK_ART)}
      {step(1, 'Next', NEXT_ART)}
    </div>
  );
}

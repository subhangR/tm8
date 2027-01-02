// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddToTurnMenu } from './AddToTurnMenu';

const skills = Array.from({ length: 60 }, (_, i) => ({ id: `s${i}`, display: i === 55 ? 'pro-crisis-playbook' : `pro-skill-${i}` }));

describe('the desktop ＋ menu', () => {
  afterEach(cleanup);
  const open = () => {
    const onToggleSkill = vi.fn();
    render(<AddToTurnMenu enabledSkills={['s58']} skillOptions={skills} onToggleSkill={onToggleSkill} onChooseFiles={vi.fn()} connectors={<p>the plugins</p>} />);
    fireEvent.click(screen.getByTestId('tch-add'));
    return onToggleSkill;
  };

  it('opens as a short list, and plugins on a page with a way back', () => {
    open();
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label')).filter((l) => l !== 'Add to this turn'))
      .toEqual(['Attach a file', 'Add an image', 'Skills', 'Plugins']);
    fireEvent.click(screen.getByTestId('tch-add-connectors'));
    expect(screen.getByText('the plugins')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back from Plugins' }));
    expect(screen.queryByText('the plugins')).toBeNull();
  });

  it('draws what is on first, and the search reaches every skill by its readable name', () => {
    const onToggleSkill = open();
    fireEvent.click(screen.getByTestId('tch-add-skills'));
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes[0]!.checked).toBe(true);
    expect(boxes.length).toBeLessThan(skills.length);
    fireEvent.change(screen.getByTestId('tch-add-skill-search'), { target: { value: 'crisis play' } });
    fireEvent.click(screen.getByLabelText('Pro Crisis Playbook'));
    expect(onToggleSkill).toHaveBeenCalledWith('s55');
  });
});

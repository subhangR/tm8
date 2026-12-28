/** How a person picks a model, for the tests: the control, then the row; "All models" in between when the short list has no such row. */
import { fireEvent, type RenderResult } from '@testing-library/react';

export function openModels(view: RenderResult, testId = 'tch-model'): void {
  if (!view.queryByTestId(`${testId}-short`) && !view.queryByTestId(`${testId}-everything`)) fireEvent.click(view.getByTestId(testId));
}

export function openAllModels(view: RenderResult, testId = 'tch-model'): void {
  openModels(view, testId);
  if (!view.queryByTestId(`${testId}-everything`)) fireEvent.click(view.getByTestId(`${testId}-all`));
}

export function pickModel(view: RenderResult, model: string, testId = 'tch-model'): void {
  openModels(view, testId);
  if (!view.queryByTestId(`${testId}-${model}`)) openAllModels(view, testId);
  fireEvent.click(view.getByTestId(`${testId}-${model}`));
}

/** Locked: reachable, and it says why. */
export function lockedBecause(view: RenderResult, testId = 'tch-model'): string | null {
  const control = view.getByTestId(testId);
  return control.getAttribute('aria-disabled') === 'true' ? control.getAttribute('aria-description') : null;
}

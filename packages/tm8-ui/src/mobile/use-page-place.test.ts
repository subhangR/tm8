// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { readPlace } from './usePagePlace';

it('saves what is written by its place in the page, but not of a field that keeps its own words', () => {
  const root = document.createElement('div');
  root.innerHTML = '<p></p><textarea></textarea><textarea data-keeps-draft></textarea>';
  for (const field of root.querySelectorAll('textarea')) field.value = 'blue';
  expect(readPlace(root).drafts).toEqual([{ path: [1], value: 'blue' }]);
});

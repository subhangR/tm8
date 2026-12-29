import { expect, it } from 'vitest';
import { giveFirstWords, PHONE_CHAT, takeFirstWords } from './first-words';

it('are taken once, by the chat they were sent to', () => {
  giveFirstWords('tab-1', 'Draft the text for the winter page');
  expect(takeFirstWords(PHONE_CHAT)).toBeNull();
  expect(takeFirstWords('tab-1')).toBe('Draft the text for the winter page');
  expect(takeFirstWords('tab-1')).toBeNull();
});

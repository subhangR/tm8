import { describe, expect, it } from 'vitest';
import { corrector, FIRST_WORDS, hints, readWords } from './own-words';

const fix = corrector(readWords(FIRST_WORDS));

describe('own words', () => {
  it.each([
    ['Ask Jeff which model is best.', 'Ask Jev which model is best.'],
    ['ask Java to look', 'Ask Jev to look'],
    ['Java is a language', 'Java is a language'],
    ['Deploy to Athro, not TM8.', 'Deploy to Utho, not tm8.'],
    ['the level up project in a fresh work tree', 'the lvlup project in a fresh worktree'],
    ['use son it and Opas 5.5', 'use Sonnet and Opus 5.5'],
    ['Opusculum and Jeffrey stay', 'Opusculum and Jeffrey stay'],
    ['Jeff को बोलो', 'Jev को बोलो'],
  ])('%s', (heard, written) => expect(fix(heard)).toBe(written));

  it('reads a line with and without what it is heard as', () => {
    expect(readWords('Jev: Jeff, Geoff\n\n Haiku ')).toEqual([{ word: 'Jev', heardAs: ['Jeff', 'Geoff'] }, { word: 'Haiku', heardAs: [] }]);
  });
  it('tells the model the words themselves', () => expect(hints(readWords('Jev: Jeff\nHaiku'))).toBe('Jev, Haiku'));
  it('takes signs as they are, and an empty list', () => {
    expect(corrector(readWords('C++: see plus plus'))('I write see plus plus.')).toBe('I write C++.');
    expect(corrector([])('as it is')).toBe('as it is');
  });
});

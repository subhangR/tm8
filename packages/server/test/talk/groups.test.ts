/** Which helpers belong together, by names as an agent gives them. */
import { describe, expect, it } from 'vitest';

import { groupHelpers, topicOf } from '../../src/talk/groups.js';

const grouped = (...names: string[]): Record<string, string[]> => {
  const groups = groupHelpers(names.map((name, i) => ({ helper: String(i), name })));
  const out: Record<string, string[]> = {};
  names.forEach((name, i) => { const group = groups.get(String(i)); if (group) (out[group.name] ??= []).push(name); });
  return out;
};

describe('the helpers of a session', () => {
  it('belong together when they are about the same, whatever each of them does there', () => {
    expect(grouped('Builder: safe merging', 'Review: safe merging, PR 1635', 'Builder: Craft design pages', 'Review: Craft on a phone, PR 1642', 'Designer: the door')).toEqual({
      'Safe merging': ['Builder: safe merging', 'Review: safe merging, PR 1635'],
      Craft: ['Builder: Craft design pages', 'Review: Craft on a phone, PR 1642'],
      'Designer: the door': ['Designer: the door'],
    });
  });

  it('also when the topic stands in front, with a letter or a number for each', () => {
    expect(grouped('Run, lane A: plan and press', 'Run, lane B: the record', 'Run: technical design', 'Review: Run part 2, the record', 'Session host: agents survive', 'Session host 5: the database',
      'Design: session host and machines')).toEqual({
      Run: ['Run, lane A: plan and press', 'Run, lane B: the record', 'Run: technical design', 'Review: Run part 2, the record'],
      'Session host': ['Session host: agents survive', 'Session host 5: the database', 'Design: session host and machines'],
    });
  });

  it('do not because of small words or their job alone', () => {
    // They begin alike, and the name does not end in the middle of a sentence.
    expect(Object.keys(grouped('Look for the door', 'Look for the key'))).toEqual(['Look']);
    expect(Object.keys(grouped('Builder', 'Reviewer'))).toEqual(['Builder', 'Reviewer']);
    expect(Object.keys(grouped('Read the plan', 'Read all messages'))).toEqual(['Read the plan', 'Read all messages']);
    expect(Object.keys(grouped('Review: the map', 'Review: the list'))).toEqual(['Review: the map', 'Review: the list']);
  });

  it('keep their key when others join them', () => {
    const alone = groupHelpers([{ helper: 'a', name: 'Run: technical design' }]).get('a');
    const together = groupHelpers([{ helper: 'a', name: 'Run: technical design' }, { helper: 'b', name: 'Builder: Run, the press' }]);
    expect(alone).toEqual({ key: 'run', name: 'Run: technical design' });
    expect(together.get('a')).toEqual({ key: 'run', name: 'Run' });
    expect(together.get('b')).toEqual(together.get('a'));
  });

  it('are in none without a name', () => {
    expect(groupHelpers([{ helper: 'a', name: null }, { helper: 'b', name: '...' }]).size).toBe(0);
    expect(topicOf('Ünsere Tür: öffnen')).toEqual(['Ünsere', 'Tür']);
  });
});

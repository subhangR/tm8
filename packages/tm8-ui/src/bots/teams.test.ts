import { describe, expect, it } from 'vitest';
import { jobOf } from './characters';
import { shortName, TEAMS, teamOf } from './teams';

describe('the team a teammate is in', () => {
  it.each([
    ['Agency · Penetration Tester', 'security'], ['Agency · Test Automation Engineer', 'check'], ['Agency · Frontend Developer', 'screens'], ['PI · Frontend Builder (no AI slop)', 'screens'], ['Backend Architect', 'build'],
    ['Agency · Codebase Archaeologist', 'build'], ['ECC · Refactor & Dead-code Cleaner', 'build'], ['Agency · AI Engineer', 'data'], ['Agency · AI Citation Strategist', 'marketing'], ['Agency · Unity Architect', 'games'], ['Agency · Legal Document Review', 'office'],
    ['Agency · GIS QA Engineer', 'maps'], ['Agency · Healthcare Customer Service', 'health'], ['Mkt · Sales & Outbound', 'marketing'], ['Coordinator', 'plan'], ['Dreamer', 'research'], ['Worker', 'build'], ['Chef', 'help'],
  ])('%s: %s', (name, team) => { expect(teamOf(name)).toBe(team); });

  it('goes by the picked character only where the name says nothing', () => {
    expect([teamOf('Mira', 'security'), teamOf('Mira', 'devops'), teamOf('Designer', 'devops')]).toEqual(['check', 'cloud', 'design']);
  });
  it('has a picture for each', () => { expect(TEAMS.filter(({ face }) => !jobOf(face))).toEqual([]); });
  it('leaves out the house a teammate comes from', () => { expect([shortName('Agency · Code Reviewer'), shortName('Code Reviewer')]).toEqual(['Code Reviewer', 'Code Reviewer']); });
});

import { describe, expect, it } from 'vitest';
import { commonDir, isOutsideAnyRepo, relativeTo } from './change-paths';

describe('change-paths', () => {
  it('finds the common directory and strips it', () => {
    const root = commonDir(['/repo/pkg/a.ts', '/repo/pkg/sub/b.ts']);
    expect(root).toBe('/repo/pkg/');
    expect(relativeTo(root, '/repo/pkg/sub/b.ts')).toBe('sub/b.ts');
    expect(commonDir([])).toBe('');
  });

  it('treats temp and credential paths as outside any repo (D9)', () => {
    expect(isOutsideAnyRepo('/tmp/x.txt')).toBe(true);
    expect(isOutsideAnyRepo('/home/tm8/prod-data/credentials/id_x/gh.json')).toBe(true);
    expect(isOutsideAnyRepo('/home/tm8/prod-data/scratch/s/w1/a.ts')).toBe(false);
  });
});

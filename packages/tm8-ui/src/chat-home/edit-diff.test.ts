import { describe, expect, it } from 'vitest';
import { diffRows, editDiffsOf } from './edit-diff';

describe('editDiffsOf', () => {
  it('reads an edit from every runner\'s argument names', () => {
    const claude = editDiffsOf('Edit', { file_path: 'src/a.ts', old_string: 'a\nb\nc', new_string: 'a\nB\nc' });
    const tm8 = editDiffsOf('mcp__tm8__repo_edit', { path: 'src/a.ts', oldText: 'a\nb\nc', newText: 'a\nB\nc' });
    const direct = editDiffsOf('edit_file', { path: 'src/a.ts', old_string: 'a\nb\nc', new_string: 'a\nB\nc' });
    for (const [d] of [claude, tm8, direct]) {
      expect(d).toMatchObject({ path: 'src/a.ts', added: 1, removed: 1, wholeFile: false });
      expect(d!.diff).toBe('@@ -1,3 +1,3 @@\n a\n-b\n+B\n c');
    }
  });

  it('draws a whole-file write as additions, and groups a multi-edit by file', () => {
    expect(editDiffsOf('Write', { file_path: 'n.txt', content: 'x\ny\n' })[0]).toMatchObject({ added: 2, removed: 0, wholeFile: true });
    const multi = editDiffsOf('repo_multi_edit', { edits: [
      { path: 'a', oldText: '1', newText: '2' }, { path: 'b', oldText: 'x', newText: 'y' }, { path: 'a', oldText: '3', newText: '4' },
    ] });
    expect(multi.map((d) => [d.path, d.added, d.removed])).toEqual([['a', 2, 2], ['b', 1, 1]]);
  });

  it('splits a Codex patch per file', () => {
    const patch = '*** Begin Patch\n*** Update File: src/x.ts\n@@\n-old\n+new\n ctx\n*** Add File: src/y.ts\n+hello\n*** End Patch';
    expect(editDiffsOf('apply_patch', { input: patch }).map((d) => [d.path, d.added, d.removed, d.wholeFile]))
      .toEqual([['src/x.ts', 1, 1, false], ['src/y.ts', 1, 0, true]]);
  });

  it('ignores calls that are not file edits, and unreadable arguments', () => {
    expect(editDiffsOf('Read', { file_path: 'a' })).toEqual([]);
    expect(editDiffsOf('Edit', { file_path: 'a' })).toEqual([]);
    expect(editDiffsOf('Edit', null)).toEqual([]);
  });

  it('keeps three lines of context and elides the rest', () => {
    const before = Array.from({ length: 20 }, (_, i) => `l${i}`).join('\n');
    const after = before.replace('l10', 'L10');
    const rows = diffRows(before, after);
    expect(rows.filter((r) => r[0] === '-')).toEqual(['-l10']);
    const d = editDiffsOf('Edit', { file_path: 'f', old_string: before, new_string: after })[0]!;
    expect(d.diff.split('\n')).toEqual(['@@ -1,9 +1,9 @@', ' …', ' l7', ' l8', ' l9', '-l10', '+L10', ' l11', ' l12', ' l13', ' …']);
  });
});

describe('mergeEditDiffs', () => {
  it('shows a write followed by an edit as the file the run ended with', async () => {
    const { mergeEditDiffs } = await import('./edit-diff');
    const [write] = editDiffsOf('write_file', { path: 'm.ts', content: 'export function add(a, b) {\n  return a + b;\n}\n' });
    const [change] = editDiffsOf('edit_file', { path: 'm.ts', old_string: 'add(a, b) {\n  return a + b;', new_string: 'add(...v) {\n  return v.reduce((s, x) => s + x, 0);' });
    const merged = mergeEditDiffs(write!, change!);
    expect(merged).toMatchObject({ wholeFile: true, added: 3, removed: 0 });
    expect(merged.diff).toContain('+  return v.reduce((s, x) => s + x, 0);');
    expect(merged.diff.split('\n').filter((row) => row.startsWith('-'))).toEqual([]);
  });
});

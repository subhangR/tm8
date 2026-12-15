/**
 * WHAT A FILE-EDITING TOOL CALL CHANGED, as unified diff text for `DiffView`.
 *
 * Read from the call's own arguments, so it works the moment the call is made
 * and for every runner: Claude Code (`Edit`, `MultiEdit`, `Write`), tm8's repo
 * tools (`repo_edit`, `repo_multi_edit`, `repo_write`), the direct provider
 * runner (`edit_file`, `write_file`) and Codex patches (`apply_patch`).
 *
 * Line numbers are placeholders: an edit names text, not a position in the
 * file, so the card (`EditDiffCards`) hides the gutter and the hunk header.
 */

export interface EditDiff {
  readonly path: string;
  /** Unified diff text: `@@ … @@` headers and ` `/`-`/`+` rows. */
  readonly diff: string;
  readonly added: number;
  readonly removed: number;
  /** A whole-file write: every line is new as far as the call says. */
  readonly wholeFile: boolean;
  /** A whole-file write's content, so a later edit can be shown applied to it. */
  readonly content?: string;
  /** An edit's text replacements, for the same reason. */
  readonly pairs?: readonly { before: string; after: string }[];
}

/**
 * One file's change across several calls in a run. A write followed by edits
 * shows as the file the run ended with (the edits applied to the written
 * text), not as a write hunk and then edit hunks against text that never
 * existed on disk. Anything else stacks its hunks in call order.
 */
export function mergeEditDiffs(prior: EditDiff, next: EditDiff): EditDiff {
  if (prior.content !== undefined && next.pairs) {
    let content: string | null = prior.content;
    for (const pair of next.pairs) {
      if (content === null || !content.includes(pair.before)) { content = null; break; }
      content = content.replace(pair.before, () => pair.after);
    }
    if (content !== null) return fromHunks(prior.path, 'write', [{ before: '', after: content }], true, content)!;
  }
  if (next.content !== undefined) return next;
  return {
    path: prior.path, diff: `${prior.diff}\n${next.diff}`,
    added: prior.added + next.added, removed: prior.removed + next.removed, wholeFile: false,
  };
}

/** Above this many lines on either side, skip the line match and show old then new. */
const MATCH_LIMIT = 600;
const CONTEXT = 3;

type Args = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const first = (args: Args, keys: readonly string[]): string | null => {
  for (const key of keys) { const v = str(args[key]); if (v !== null) return v; }
  return null;
};
const PATH_KEYS = ['file_path', 'path', 'filePath', 'TargetFile', 'target_file', 'filename'] as const;
const OLD_KEYS = ['old_string', 'oldText', 'old_str', 'old_text', 'TargetContent'] as const;
const NEW_KEYS = ['new_string', 'newText', 'new_str', 'new_text', 'ReplacementContent'] as const;
const CONTENT_KEYS = ['content', 'contents', 'CodeContent', 'file_text', 'text'] as const;

/** `mcp__tm8__repo_edit` → `repo_edit`; `Edit` → `edit`. */
function baseName(name: string): string {
  const parts = name.split('__');
  return (parts[parts.length - 1] ?? name).toLowerCase();
}

const lines = (text: string): string[] => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));

/** Line-level diff of `before` → `after` as ` `/`-`/`+` rows. */
export function diffRows(before: string, after: string): string[] {
  const a = lines(before);
  const b = lines(after);
  if (a.length > MATCH_LIMIT || b.length > MATCH_LIMIT) {
    return [...a.map((l) => `-${l}`), ...b.map((l) => `+${l}`)];
  }
  // Longest common subsequence, then walk it.
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const rows: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { rows.push(` ${a[i]}`); i += 1; j += 1; }
    else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) { rows.push(`-${a[i]}`); i += 1; }
    else { rows.push(`+${b[j]}`); j += 1; }
  }
  while (i < a.length) rows.push(`-${a[i++]}`);
  while (j < b.length) rows.push(`+${b[j++]}`);
  return rows;
}

/** Drops unchanged runs longer than the context window, keeping 3 lines around each change. */
function trimContext(rows: readonly string[]): string[] {
  const keep = rows.map(() => false);
  rows.forEach((row, index) => {
    if (row[0] === ' ') return;
    for (let k = Math.max(0, index - CONTEXT); k <= Math.min(rows.length - 1, index + CONTEXT); k += 1) keep[k] = true;
  });
  const out: string[] = [];
  let skipped = false;
  rows.forEach((row, index) => {
    if (keep[index]) { out.push(row); skipped = false; }
    else if (!skipped) { out.push(' …'); skipped = true; }
  });
  return out;
}

/**
 * `@@ -1,n +1,m @@`: the parser reads only numeric headers. The numbers are
 * placeholders (an edit names text, not a line), so the card hides the gutter.
 */
function numericHeader(rows: readonly string[]): string {
  const context = rows.filter((r) => r[0] === ' ').length;
  const removed = rows.filter((r) => r[0] === '-').length;
  const added = rows.filter((r) => r[0] === '+').length;
  return `@@ -1,${context + removed} +1,${context + added} @@`;
}

function hunk(_label: string, before: string, after: string): { text: string; added: number; removed: number } {
  const rows = trimContext(diffRows(before, after));
  const added = rows.filter((r) => r[0] === '+').length;
  const removed = rows.filter((r) => r[0] === '-').length;
  return { text: [numericHeader(rows), ...rows].join('\n'), added, removed };
}

function fromHunks(path: string, label: string, pairs: readonly { before: string; after: string }[], wholeFile = false, content?: string): EditDiff | null {
  if (pairs.length === 0) return null;
  const parts = pairs.map((p) => hunk(label, p.before, p.after));
  return {
    path,
    diff: parts.map((p) => p.text).join('\n'),
    added: parts.reduce((n, p) => n + p.added, 0),
    removed: parts.reduce((n, p) => n + p.removed, 0),
    wholeFile,
    ...(content !== undefined ? { content } : { pairs }),
  };
}

/** Codex's `*** Begin Patch` format, one diff per file it touches. */
function fromPatch(patch: string): EditDiff[] {
  const out: EditDiff[] = [];
  let current: { path: string; rows: string[]; label: string } | null = null;
  const close = () => {
    if (!current || current.rows.length === 0) { current = null; return; }
    const rows = current.rows;
    const added = rows.filter((r) => r[0] === '+').length;
    const removed = rows.filter((r) => r[0] === '-').length;
    out.push({ path: current.path, diff: [numericHeader(rows), ...rows].join('\n'), added, removed, wholeFile: current.label === 'add' });
    current = null;
  };
  for (const line of patch.split('\n')) {
    const header = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line);
    if (header) { close(); current = { path: header[2]!.trim(), rows: [], label: header[1]!.toLowerCase() }; continue; }
    if (!current || line.startsWith('***') || line.startsWith('@@')) continue;
    if (line[0] === '+' || line[0] === '-' || line[0] === ' ') current.rows.push(line);
  }
  close();
  return out;
}

/** The diffs one tool call makes, or none when it is not a file edit (or its arguments are unreadable). */
export function editDiffsOf(name: string, args: unknown): EditDiff[] {
  if (!args || typeof args !== 'object') return [];
  const a = args as Args;
  const tool = baseName(name);
  const path = first(a, PATH_KEYS);

  if (tool === 'apply_patch') {
    const patch = first(a, ['input', 'patch', 'command']) ?? (Array.isArray(a['command']) ? (a['command'] as unknown[]).map(String).join('\n') : null);
    return patch ? fromPatch(patch) : [];
  }
  if (['edit', 'edit_file', 'repo_edit', 'str_replace', 'replace_file_content', 'str_replace_editor'].includes(tool)) {
    const before = first(a, OLD_KEYS);
    const after = first(a, NEW_KEYS);
    if (!path || before === null || after === null) return [];
    const d = fromHunks(path, 'edit', [{ before, after }]);
    return d ? [d] : [];
  }
  if (['multiedit', 'multi_edit', 'repo_multi_edit', 'multi_replace_file_content'].includes(tool)) {
    const edits = Array.isArray(a['edits']) ? a['edits'] : Array.isArray(a['ReplacementChunks']) ? a['ReplacementChunks'] : [];
    const byPath = new Map<string, { before: string; after: string }[]>();
    for (const edit of edits) {
      if (!edit || typeof edit !== 'object') continue;
      const e = edit as Args;
      const target = first(e, PATH_KEYS) ?? path;
      const before = first(e, OLD_KEYS);
      const after = first(e, NEW_KEYS);
      if (!target || before === null || after === null) continue;
      byPath.set(target, [...(byPath.get(target) ?? []), { before, after }]);
    }
    return [...byPath].flatMap(([target, pairs]) => { const d = fromHunks(target, 'edit', pairs); return d ? [d] : []; });
  }
  if (['write', 'write_file', 'repo_write', 'write_to_file', 'create_file'].includes(tool)) {
    const content = first(a, CONTENT_KEYS);
    if (!path || content === null) return [];
    const d = fromHunks(path, 'write', [{ before: '', after: content }], true, content);
    return d ? [d] : [];
  }
  return [];
}

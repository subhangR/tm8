/** The folders of a path, up to the first pattern: `db/*.sql` can be any file of `db`. */
function foldersOf(path: string): string[] {
  const folders: string[] = [];
  for (const name of path.trim().split('/')) {
    if (name.includes('*')) break;
    if (name === '..') folders.pop();
    else if (name !== '' && name !== '.') folders.push(name);
  }
  return folders;
}

/** Whether two tasks can change the same file: a path of one is a path of the other, or a folder around it. */
export function filesMeet(a: readonly string[], b: readonly string[]): boolean {
  const others = b.map(foldersOf);
  return a.map(foldersOf).some((one) => others.some((other) => {
    const [around, inside] = one.length <= other.length ? [one, other] : [other, one];
    return around.every((name, at) => name === inside[at]);
  }));
}

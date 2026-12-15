import { basename } from 'node:path';

// Command examples follow the executable the caller used. Discovery records,
// machine-readable schemas, credentials and resource URIs stay interoperable.
export const sadhanCli = basename(process.argv[1] ?? '') === 'sadhan';

export function formatHelp(text: string): string {
  if (!sadhanCli) return text;
  return text
    .replace('tm8 — the graph-native CLI for a tm8 Server', 'sadhan — workspace CLI')
    .replace(/(?<![\w@./-])tm8(?= |$)/gm, 'sadhan');
}

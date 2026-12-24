/** What a recorded start runs in the end, seen through the few lines that `execClean` of @tm8/host puts before it. */
export function startedProgram(call: unknown[] | undefined): { file: string; args: string[]; env: Record<string, string> } {
  const [file, args, { env }] = call as [string, string[], { env: Record<string, string> }];
  if (file !== process.execPath) return { file, args, env };
  const [, program, , ...rest] = args.slice(args.indexOf('--') + 1);
  return { file: program!, args: rest, env: Object.fromEntries(Object.entries(env).map(([name, value]) => [name.slice(1), value])) };
}

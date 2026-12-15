import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { launchModel } from '@tm8/contract';
import { SpawnError } from '../spawn/types.js';

export const ANTIGRAVITY_BINARY = 'agy';
export const ANTIGRAVITY_STATUS_ARGS = ['login', '--status'] as const;
export const ANTIGRAVITY_INSTALL = 'Install Google Antigravity CLI 1.5.28 or newer from https://antigravity.google/docs/cli/getting-started/ and make agy available on the node.';
export const ANTIGRAVITY_TOKEN_FILE = ['.gemini', 'antigravity-cli', 'antigravity-oauth-token'] as const;

// Verified in 1.5.30. File storage keeps this login out of the shared OS keyring.
export const ANTIGRAVITY_PROCESS_ENV = {
  AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
  AGY_CLI_DISABLE_AUTO_UPDATE: '1',
} as const;

export function antigravityHomeEnv(profile: string): Record<string, string> {
  return {
    HOME: profile,
    XDG_CONFIG_HOME: join(profile, '.config'),
    XDG_CACHE_HOME: join(profile, '.cache'),
    ...ANTIGRAVITY_PROCESS_ENV,
  };
}

export function antigravityModelArgs(model: string | null, effort: string | null): string[] {
  if (!effort) return model ? ['--model', model] : [];
  const entry = launchModel(model);
  if (entry?.provider === 'antigravity') {
    if (!entry.efforts.some(stop => stop === effort)) {
      throw new SpawnError(`Model ${entry.model} does not support reasoning effort ${effort}`, 'invalid_input');
    }
    // Pick the exact sibling slug so a pinned --model and --effort cannot disagree.
    return ['--model', entry.model.replace(/-medium$/, `-${effort}`)];
  }
  if (!['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) {
    throw new SpawnError('Antigravity does not support the selected reasoning effort', 'invalid_input');
  }
  return [...(model ? ['--model', model] : []), '--effort', effort];
}

const exec = promisify(execFile);

export async function hasAntigravityToken(profile: string): Promise<boolean> {
  try {
    const token = join(await realpath(profile), ...ANTIGRAVITY_TOKEN_FILE);
    const info = await lstat(token);
    return info.isFile() && info.size > 0 && await realpath(token) === token;
  } catch {
    return false;
  }
}

/** Fail before opening an agent process that could fall through to sign-in. */
export async function assertAntigravityLogin(
  command: string,
  prefix: readonly string[],
  env: NodeJS.ProcessEnv,
  cwd: string,
): Promise<void> {
  if (!env.HOME || !(await hasAntigravityToken(env.HOME))) {
    throw new SpawnError('Connect your Google Antigravity login in Settings → Agent logins.', 'conflict');
  }
  try {
    await exec(command, [...prefix, ...ANTIGRAVITY_STATUS_ARGS], { cwd, env, timeout: 10_000, maxBuffer: 64 * 1024 });
  } catch (error) {
    const { code, stderr } = error as { code?: string | number; stderr?: string };
    if (code === 'ENOENT' || (code === 1 && /unknown (?:command|subcommand)/i.test(stderr ?? ''))) {
      throw new SpawnError(ANTIGRAVITY_INSTALL, 'invalid_input');
    }
    throw new SpawnError('Could not verify the isolated Google Antigravity login. Reconnect it in Settings → Agent logins.', 'conflict');
  }
}

/**
 * A session that the server brings back by itself after a restart (480) is as it was, or it does not come back.
 *
 * A person who resumes a session gets what holds for them now: their login of today, the access this server gives its
 * agents today. That is their choice, and they see it. Nobody chose anything here, so a session must not wake up on
 * another account, with more access than it was given, or in another folder.
 */
import type { ResolvedLaunchConfig } from './manifest.js';
import type { SandboxAvailability } from './sandbox-probe.js';
import { SpawnError, type SessionLaunchPosture, type WorkSessionResumeInfo } from './types.js';

const refusal = (why: string): SpawnError => new SpawnError(why, 'conflict', { reason: 'not_as_it_was' });

/** Its recorded start, with the logins it really ran on as its choice: what was left open then is not decided anew. */
export function heldToItsLogin(recorded: SessionLaunchPosture | null): SessionLaunchPosture {
  if (recorded === null) throw refusal('tm8 has no record of how it was started.');
  const ranOn = recorded.effectiveCredentialSources;
  if (!ranOn || Object.keys(ranOn).length === 0) throw refusal('tm8 has no record of the login it ran on.');
  return { ...recorded, credentialSources: { ...recorded.credentialSources, ...ranOn } };
}

/** Everything that is worked out again for a resume, and could come out differently on this server today. */
export function assertAsItWas(info: WorkSessionResumeInfo, recorded: SessionLaunchPosture, launch: ResolvedLaunchConfig, cwd: string): void {
  const compare = (what: string, was: string | null | undefined, now: string | null | undefined): void => {
    if ((was ?? null) !== (now ?? null)) {
      throw refusal(`Its ${what} was “${was ?? 'not recorded'}”, and would be “${now ?? 'none'}” now.`);
    }
  };
  compare('model', info.model, launch.model);
  compare('effort', recorded.reasoningEffort, launch.reasoningEffort);
  compare('access', recorded.accessMode, launch.accessMode);
  if (launch.agentTool === 'claude-code') compare('set of tools', recorded.harnessSurface, launch.harnessSurface);
  if (info.workdirMode === 'project') compare('folder', info.workdirPath, cwd);
}

/**
 * Codex in a sandbox goes on without one where the server has none, and says so (`resolveSandboxPosture`). Not here. It
 * waits, because the usual reason passes: a busy machine did not answer in time.
 */
export function assertItsSandbox(recorded: SessionLaunchPosture, sandbox: SandboxAvailability): void {
  if (sandbox.usable || recorded.sandboxDegraded) return;
  throw new SpawnError('It ran in a sandbox, and this server cannot give it one now.', 'conflict', { reason: 'no_sandbox' });
}

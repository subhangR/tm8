/**
 * The production gate: what must be TRUE, at boot, before TM8_VAULT_MODE=production is allowed
 * (review F03; design doc 01a1fe13 section 4; deploy/vault/README.md "Relay key isolation").
 *
 * WHY A GATE AND NOT A REFUSAL. Until this module existed, config.ts refused `production`
 * outright: agent sessions ran as the server's own user, so they could read the relay's signing
 * key, its TLS key and the memory of the process holding both, and a key an agent can read lets
 * it sign as any member. The README named four things that had to be true before a code change
 * could lift that refusal:
 *   1. agent execution runs outside the key holder's reach, behind a boundary agents cannot change;
 *   2. reach checks show no agent process can read the keys, the server's memory, host credentials
 *      or docker and root paths (R1 to R9);
 *   3. the relay keys are rotated at cutover, because every key a pre_review relay held is exposed;
 *   4. the cross-member identity forgery test passes in staging.
 * The refusal is gone. In its place, production boots only when all four have an answer on THIS
 * host, at THIS boot. Three of them are checks; the fourth is a recorded attestation, and it is
 * labelled as one below. Nothing here is a default: every check must be positively met.
 *
 * WHAT EACH GATE CHECK ANSWERS.
 * - G1 covers (1). The spawner — the only thing that knows where agent processes end up — reports
 *   one {@link AgentIsolationFact}, and production requires `enforced` AND a plan that matches
 *   TM8_VAULT_AGENT_RUN_AS exactly. The fact is INJECTED (see {@link AgentIsolationProbe}), and
 *   the default is {@link unenforcedAgentIsolation}: a caller that wires nothing gets a refusal,
 *   never a pass. R1 to R8 in boundary.ts are this process's reads of its own host and cannot
 *   answer (1): they prove facts ABOUT the uid range, never that an agent lands in it.
 * - G2 covers (3). TM8_VAULT_RETIRED_KEY_SHA256 must name at least one key. An empty list on a
 *   node that has ever run dev or pre_review means the exposed keys were never retired. R7 then
 *   refuses the listed keys themselves, after the reads.
 * - G3 covers (4), as an ATTESTATION AND NOT A PROOF. No code at boot can know whether a forgery
 *   test ran in staging, so TM8_VAULT_PRODUCTION_ATTESTATION carries the operator's record of it
 *   (the tm8 id of the probe and forgery reports, and the date) and the boot log prints it. It
 *   forces a deliberate act and leaves an audit trail. It does not verify anything, and a node
 *   whose operator writes a false attestation is not protected by this check.
 * - (2) is R1 to R8 in boundary.ts, which config.ts runs before this gate, plus the agent-side
 *   reach probe (deploy/vault/boundary-probe.py), which only staging can run.
 *
 * WHAT THIS GATE STILL DOES NOT COVER. R9 (the signer socket's peer) waits on owner decision D3.
 * The host facts R3 to R5 read can drift after boot; the design's 10-minute re-check is a
 * follow-up. A loopback broker on the server's own host is NOT the documented Topology A, which
 * puts the broker on a host of its own; this gate does not refuse it, and the owner has to accept
 * that deviation knowingly (deploy/vault/RUNBOOK-OPERATIONS.md, host separation).
 */
import { AGENT_RUN_AS_KNOB, type AgentRunAs } from './boundary.js';

export const PRODUCTION_ATTESTATION_KNOB = 'TM8_VAULT_PRODUCTION_ATTESTATION';

/** The longest attestation the gate accepts, and the longest reason it will print from a fact. */
const MAX_ATTESTATION = 300;
const MAX_REASON = 300;
const MAX_REASONS = 8;

/**
 * Where the spawner will actually put an agent process. The shape is the contract packages/execution
 * builds to (`agentIsolationFact`), and it is structural on purpose: packages/server does not
 * import the spawner's types, so neither side's internals leak into the other.
 *
 * `mechanism` names HOW privilege is dropped — a root-owned launcher path, `systemd-run --uid`, a
 * gVisor runtime — and is printed in the boot log, never parsed here. node-pty's own `uid`/`gid`
 * options are NOT a sufficient mechanism on their own: its child calls setgid and setuid and never
 * setgroups (src/unix/pty.cc), so an agent keeps every supplementary group the server holds.
 */
export interface AgentIsolationPlan {
  readonly variant: 'uid' | 'uids' | 'gvisor';
  readonly first: number;
  readonly last: number;
  readonly mechanism: string;
}

/**
 * The spawner's own answer to "do agent processes run outside this server's uid".
 *
 * `enforced` is true only when EVERY process the spawner starts — agent session, terminal and tool
 * — ends up with a host uid inside the plan's range, this server's uid is outside it, and the
 * mechanism was verified present rather than assumed. Anything less is `false` with `reasons`
 * saying why, and those reasons are printed verbatim in the refusal: they are what an operator has
 * to act on.
 */
export interface AgentIsolationFact {
  readonly enforced: boolean;
  readonly plan: AgentIsolationPlan | null;
  readonly reasons: readonly string[];
}

/** Reads the environment the server booted with and reports where agents will run. */
export type AgentIsolationProbe = (env: NodeJS.ProcessEnv) => AgentIsolationFact;

/**
 * The default, and the only safe default: no spawner has reported anything, so production refuses.
 * A caller that forgets to wire the real probe gets a refused boot, not an unguarded production.
 */
export const unenforcedAgentIsolation: AgentIsolationProbe = () => Object.freeze({
  enforced: false,
  plan: null,
  reasons: Object.freeze(['no spawner reported agent isolation to this boot (the probe was not wired)']),
});

/** A gate check, named apart from the boundary's R1 to R8 so a refusal says which half refused. */
export type GateCheck = 'G1' | 'G2' | 'G3';

/**
 * A refused gate check: the check, the knob to change, and why. Deliberately the same shape as
 * boundary.ts's BoundaryFailure, and deliberately NOT that type: the boundary's `check` is one of
 * R1 to R8, so a gate failure cannot be mistaken for a host fact this process read.
 */
export interface GateFailure {
  readonly check: GateCheck;
  readonly knob: string;
  readonly rule: string;
}

/** One line of text with no control character in it, bounded, for a message the operator reads. */
function printable(text: string, limit: number): string {
  // eslint-disable-next-line no-control-regex
  const flat = text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
}

/**
 * The production gate, every failure collected (config.ts lists them all, as it does for the
 * boundary). `runAs` is the parsed TM8_VAULT_AGENT_RUN_AS, which production already requires;
 * `retiredKeys` is the parsed TM8_VAULT_RETIRED_KEY_SHA256. Nothing here opens a file: it runs
 * where the old blanket refusal ran, before any key is read.
 */
export function checkProductionGate(
  env: NodeJS.ProcessEnv, runAs: AgentRunAs, retiredKeys: ReadonlySet<string>, isolation: AgentIsolationFact,
): GateFailure[] {
  const failures: GateFailure[] = [];
  const fail = (check: GateCheck, knob: string, rule: string): void => { failures.push(Object.freeze({ check, knob, rule })); };

  // G1: the spawner puts agents outside this server's reach, on exactly the range the relay checked.
  const { plan } = isolation;
  if (!isolation.enforced) {
    const reasons = isolation.reasons.slice(0, MAX_REASONS).map((reason) => printable(reason, MAX_REASON)).filter((reason) => reason !== '');
    const because = reasons.length > 0 ? `: ${reasons.join('; ')}` : ' and gave no reason';
    fail('G1', AGENT_RUN_AS_KNOB, `names where agents must run, but the spawner does not enforce it${because}`);
  } else if (plan === null) {
    fail('G1', AGENT_RUN_AS_KNOB, 'is enforced by a spawner that reported no uid range, so the two cannot be compared');
  } else if (plan.variant !== runAs.variant || plan.first !== runAs.first || plan.last !== runAs.last) {
    fail('G1', AGENT_RUN_AS_KNOB, `does not match where the spawner puts agents (${plan.variant}:${plan.first}-${plan.last}): `
      + 'the relay would check one range and agents would run in another');
  }

  // G2: the keys a dev or pre_review relay held are exposed, so at least one must be retired.
  if (retiredKeys.size === 0) {
    fail('G2', 'TM8_VAULT_RETIRED_KEY_SHA256', 'is empty: every key a dev or pre_review relay held is exposed to agents and '
      + 'must be rotated and listed before production (review F03 R7)');
  }

  // G3: the staging forgery test, as an operator attestation. Not verified here, only required
  // and recorded; `productionAttestation` is what the boot log prints.
  const attestation = printable(env[PRODUCTION_ATTESTATION_KNOB] ?? '', MAX_ATTESTATION + 1);
  if (attestation === '') {
    fail('G3', PRODUCTION_ATTESTATION_KNOB, 'is required in production (review F03): record the tm8 ids and date of the staging '
      + 'reach probe and cross-member forgery test. It is an operator attestation, which nothing here can verify');
  } else if (attestation.length > MAX_ATTESTATION) {
    fail('G3', PRODUCTION_ATTESTATION_KNOB, `must be at most ${MAX_ATTESTATION} characters`);
  }

  return failures;
}

/** The attestation as the boot log should print it: one bounded, printable line, or null when unset. */
export function productionAttestation(env: NodeJS.ProcessEnv): string | null {
  const attestation = printable(env[PRODUCTION_ATTESTATION_KNOB] ?? '', MAX_ATTESTATION);
  return attestation === '' ? null : attestation;
}

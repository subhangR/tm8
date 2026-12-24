// Stable app-server v2 subset, generated/checked against codex-cli 0.161.0 and 0.177.4.
// Unknown optional fields are tolerated; consumed identities/discriminants are validated.
import { harnessFailure } from './HarnessRegistry.js';
/** Stored with every GPT chat as its history format, so it does not follow the installed version. */
export const CODEX_PROTOCOL_REVISION = 'app-server-v2/0.161.0';
/** The newest Codex whose protocol was compared with what tm8 uses. */
export const CODEX_TESTED_VERSION = '0.177.4';
const OLDEST: readonly number[] = [0, 161, 0];
const TESTED: readonly number[] = CODEX_TESTED_VERSION.split('.').map(Number);
const warned = new Set<string>();
const compare = (a: readonly number[], b: readonly number[]): number =>
  a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;
/**
 * Refuses a Codex too old for the protocol tm8 speaks. A newer one is admitted:
 * its number says nothing about what it lost. What tm8 reads from it is checked
 * where it is read (`object`, `string`, `turn`, `codexLacksMethod`), and the log
 * says once per version that nobody has compared it yet.
 */
export function admitCodexVersion(userAgent: unknown): void {
  const found = typeof userAgent === 'string' ? /(\d+)\.(\d+)\.(\d+)/.exec(userAgent) : null;
  const version = found?.slice(1, 4).map(Number);
  if (version && compare(version, OLDEST) < 0)
    throw harnessFailure(
      'protocol_mismatch',
      'open',
      `Codex ${version.join('.')} is too old for GPT chats. Install 0.161.0 or newer: npm install -g @openai/codex@${CODEX_TESTED_VERSION}`,
    );
  if (version && compare(version, TESTED) <= 0) return;
  const name = version?.join('.') ?? 'of an unknown version';
  if (warned.has(name)) return;
  warned.add(name);
  console.warn(`[chat] tm8 was tested with Codex up to ${CODEX_TESTED_VERSION}, not with the installed Codex ${name}. GPT chats go on with it.`);
}
/** Codex 0.161 and 0.177 answer a method they do not know with -32600 and "unknown variant"; -32601 is the standard. */
export function codexLacksMethod(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return code === -32601 || (code === -32600 && typeof message === 'string' && message.includes('unknown variant'));
}
export type WireObject = Record<string, unknown>;
export function object(value: unknown): WireObject {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw harnessFailure(
      'protocol_error',
      'stream',
      'Expected a protocol object',
      'reconcile_before_retry',
    );
  return value as WireObject;
}
export function string(value: unknown): string {
  if (typeof value !== 'string' || !value)
    throw harnessFailure(
      'protocol_error',
      'stream',
      'Expected a protocol identity',
      'reconcile_before_retry',
    );
  return value;
}
export function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}
export function turn(
  value: unknown,
): WireObject & { id: string; status: string; items: unknown[] } {
  const data = object(value),
    id = string(data['id']),
    status = string(data['status']);
  if (
    !['inProgress', 'completed', 'failed', 'interrupted'].includes(status) ||
    !Array.isArray(data['items'])
  )
    throw harnessFailure(
      'protocol_error',
      'stream',
      'Invalid turn status or items',
      'reconcile_before_retry',
    );
  return { ...data, id, status, items: data['items'] };
}

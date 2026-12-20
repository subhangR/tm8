import { createHash } from 'node:crypto';

/**
 * One line per security event, for the service journal. It names a connection by a short hash and never holds
 * a username, token, title or message, so the journal cannot become a copy of anyone's workspace.
 */
export function log(event: string, grantId?: string, detail: Record<string, string | boolean> = {}): void {
  console.log(JSON.stringify({ event, ...(grantId ? { connection: createHash('sha256').update(grantId).digest('hex').slice(0, 12) } : {}), ...detail }));
}

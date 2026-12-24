/**
 * Folders of Spaces that run as a system user of their own (TM8_TENANT_USERS). tm8 opens, lists, writes or records none
 * of them itself: only that customer's host may (packages/execution/src/folders). And a folder among the customers'
 * folders is never one of another Space. Without the setting nothing here refuses anything.
 */
import { CollabError } from '@tm8/contract';
import { tenantFolderRefusal, tenantUsersInUse } from '@tm8/execution';

/** Refuses before any file is touched. `spaceIds`: every Space the folder is for. */
export function refuseTenantFolder(spaceIds: readonly string[], path: string, what: string): void {
  const why = tenantFolderRefusal(tenantUsersInUse(), spaceIds, path, what);
  if (why !== null) throw new CollabError('invalid_input', why, { details: { reason: 'tenant_not_ready' } });
}

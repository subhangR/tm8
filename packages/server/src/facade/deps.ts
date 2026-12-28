/**
 * What every handler is given, and nothing more.
 *
 * Handlers receive `db` and a memoized `owner()` — no pool, no config beyond
 * what they need, no registry. A handler that cannot reach the composition
 * root cannot quietly grow a second database connection or a second identity
 * path, which is the failure this narrow shape exists to prevent.
 */
import type { Db } from '../db/types.js';
import type { ServerConfig } from '../http/config.js';
import type { LoopbackOwner } from '../identity/loopback.js';
import type { RemoteInvokeForwarder } from '../remote/forwarder.js';
import type { BridgeAsks } from '../bridges/asks/service.js';
import type { BridgePostApprovals } from '../bridges/post-approvals/service.js';
import type { BridgeCommandHook } from '../bridges/runtime/command-hook.js';
import type { SearchCapabilities } from '../search/query.js';

export interface FacadeDeps {
  readonly db: Db;
  readonly config: ServerConfig;
  /** The v1 loopback auto-owner, resolved once per process. */
  readonly owner: () => Promise<LoopbackOwner>;
  /**
   * W8: forwards `spaceLinks.invoke` to a link whose target is on another
   * server. W7 passes it into `SpaceLinkInvokeOptions.forwarder`. Today it
   * refuses every call with `remote_links_disabled` (remote/forwarder.ts).
   */
  readonly remoteInvokeForwarder?: RemoteInvokeForwarder;
  /**
   * Bridges (§2.3 step 2): the command executor (B1b-4). main.ts injects it;
   * the runtime's inbound door and the watchdog read it from the same slot.
   * Absent: nothing a group sends is a command.
   */
  readonly bridgeCommands?: BridgeCommandHook;
  /** L4 bridge asks (448). main.ts builds it only with TM8_BRIDGE_ASKS=1; absent, the ask ops refuse. */
  readonly bridgeAsks?: BridgeAsks;
  /**
   * Search (510/511): what this node can do beyond keyword search. main.ts
   * owns the object and fills it in when the model host is up; absent, search
   * is keyword-only.
   */
  readonly search?: SearchCapabilities;
  /** 494 post approvals (TM8_BRIDGE_POST_APPROVALS=1). */
  readonly bridgePostApprovals?: BridgePostApprovals;
}

/**
 * The handler registry — the seam W2 plugs into.
 *
 * The frame routes every catalog operation. The registry decides which of
 * them are actually BUILT. An operation with no registered handler answers an
 * honest `501 not_implemented` (DEV-13) — never a 404, never a fake 200.
 *
 * This is the entire reason the skeleton is useful before the graph engine
 * exists: the router, envelope, error taxonomy, WS frame and static seam are
 * real and testable today, and W2 lands semantics one `register()` call at a
 * time. The conformance suite's shape stays meaningful throughout — each
 * handler that lands turns exactly one red assertion green.
 *
 * What is mounted is decided by `registerFacadeHandlers` (./index.ts); an
 * empty registry still reproduces the conformance stub's profile exactly
 * (taxonomy/envelope/501-honesty assertions pass, v1 semantics red).
 */
import { CollabError, RESERVED_OPERATIONS, getOperation, isOperationName, type OperationName } from '@tm8/contract';
import type { OperationHandler, RequestContext } from '../http/types.js';
import { requireWriteApiScope } from '../identity/api-scope.js';
import { refuseLinkBearerOp } from '../identity/link-bearer.js';

const RESERVED = new Set<string>(RESERVED_OPERATIONS.map((op) => op.name));

/**
 * A check every dispatch passes before its handler, after the link-bearer and
 * scope refusals. `applies` is synchronous and cheap (no I/O), so an
 * operation it does not apply to keeps its handler's own timing; `check`
 * refuses by throwing. Bridges L's authority gate (loops/authority.ts) is one.
 */
export interface OperationGuard {
  applies(name: OperationName, ctx: RequestContext): boolean;
  check(name: OperationName, ctx: RequestContext): Promise<void>;
}

export class HandlerRegistry {
  protected readonly handlers = new Map<OperationName, OperationHandler>();
  private readonly guards: OperationGuard[] = [];

  /** Install a guard every operation passes through (see {@link OperationGuard}). */
  addGuard(guard: OperationGuard): this {
    this.guards.push(guard);
    return this;
  }

  /**
   * Bind an implementation to a catalog operation.
   *
   * Two tripwires, both deliberate:
   * - registering an unknown operation name throws — handlers cannot invent
   *   surface the catalog does not declare (T-L12);
   * - registering a `reserved` operation throws — `bridge.fetchBlob`, the one
   *   reserved row left, is contractually unbuilt in v1 and must answer 501
   *   until it is un-reserved by a contract amendment, the way `search.query`
   *   was when it was built. Quietly implementing a reserved row would make
   *   the deployment lie about its own contract.
   */
  register(name: OperationName, handler: OperationHandler): this {
    if (!isOperationName(name)) {
      throw new Error(`cannot register handler: ${name} is not an operation in the catalog`);
    }
    if (RESERVED.has(name)) {
      throw new Error(
        `cannot register handler for reserved operation ${name} — reserved ops must answer ` +
          `501 not_implemented (DEV-13) until un-reserved by a contract amendment`,
      );
    }
    if (this.handlers.has(name)) {
      throw new Error(`duplicate handler registration for ${name}`);
    }
    this.handlers.set(name, handler);
    return this;
  }

  registerAll(handlers: Partial<Record<OperationName, OperationHandler>>): this {
    for (const [name, handler] of Object.entries(handlers)) {
      if (handler) this.register(name as OperationName, handler);
    }
    return this;
  }

  /**
   * The handler the frame dispatches — the single point every transport's
   * operation passes through. 256 (W7p, deny-by-default): an identity of
   * authKind `link` is refused here on every operation, before the handler
   * runs — so before `claimsFor`, any write, mint or rpc — unless the
   * `spaceLinks.invoke` executor marked this context in-process for this op
   * (#884). See identity/link-bearer.ts.
   */
  get(name: OperationName): OperationHandler | undefined {
    const handler = this.handlers.get(name);
    if (!handler) return undefined;
    const op = getOperation(name);
    return (ctx) => {
      // A context with no identity (in-process callers and tests that build
      // one by hand) is not a link bearer: it passes through, as before.
      refuseLinkBearerOp(name, ctx);
      // 398 (§2.5): default-deny for the connector runtime, behind the
      // resolver's refusal. Its doors are routes, never catalog ops.
      if (ctx.identity?.authKind === 'bridge_runtime') {
        throw new CollabError('forbidden', 'a bridge runtime session may only call the bridgeRuntime doors');
      }
      if (op.kind !== 'read') requireWriteApiScope(ctx.identity);
      const applying = this.guards.filter((guard) => guard.applies(name, ctx));
      if (applying.length === 0) return handler(ctx);
      return (async () => {
        for (const guard of applying) await guard.check(name, ctx);
        return handler(ctx);
      })();
    };
  }

  has(name: OperationName): boolean {
    return this.handlers.has(name);
  }

  /** Operations with a handler — the honest answer to "what does this node do?". */
  implemented(): OperationName[] {
    return [...this.handlers.keys()].sort();
  }

  get size(): number {
    return this.handlers.size;
  }
}

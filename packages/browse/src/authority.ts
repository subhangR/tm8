import type { Scope } from "./contract.js";
import { equal } from "./canonical.js";
import { refuse } from "./errors.js";
/** All ports are trusted control-plane capabilities. No route accepts these from JSON. */
export interface ScopeAuthority {
  current(): Scope | null;
}
export interface OwnerAuthority {
  verify(credential: unknown, scope: Scope, questionId: string): boolean;
  questionDelivered(questionId: string): boolean;
}
export function assertCurrent(authority: ScopeAuthority, scope: Scope): void {
  const current = authority.current();
  if (!current) refuse("revoked");
  if (!equal(scope, current)) refuse("outside_task");
}
export const liveOwnerUnavailable: OwnerAuthority = {
  verify: () => false,
  questionDelivered: () => false,
};

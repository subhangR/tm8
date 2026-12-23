/**
 * A PAGE WITH A ROLE, as its own head and the full design tell it: its version, where it stands, and which approval covers it.
 * What an approval says is the contract's rule (`craftApprovals`), and what a page says is the overview's (`productPath`).
 */
import { craftApprovals, type CraftApproval, type CraftPageRole, type CraftPageRoleInfo, type CraftProductState, type EntityId } from '@tm8/contract';
import { productPath, type PathTone } from '../product-path';

export interface RolePage {
  info: CraftPageRoleInfo;
  /** Null while no page has the role. */
  id: EntityId | null;
  /** Null while nothing is written on it. */
  version: number | null;
  tone: PathTone;
  word: string;
  /** The approval that covers it. A runbook has none. */
  approval: CraftApproval | null;
  /** The version a person approved, when the page says something else since. */
  approved: number | null;
}

export function rolePages(product: CraftProductState): RolePage[] {
  const approvals = craftApprovals(product);
  return productPath(product).steps.flatMap((step) => step.pages).map(({ info, id, version, tone, word }) => {
    const approval = approvals.find(({ covers }) => covers.includes(info.role)) ?? null;
    /* Written, and nobody said yes to it: then it stands where its approval stands. */
    const at = tone === 'open' && approval && (approval.state.needsYou || approval.state.key === 'changes-asked') ? approval.state : { tone, word };
    const last = approval?.last;
    return {
      info, id, version, approval, tone: at.tone, word: at.word,
      approved: last?.decision === 'approved' && last.moved.includes(info.role) ? last.pages.find((page) => page.role === info.role)?.version ?? null : null,
    };
  });
}

/** The pages that the approval of the full design covers. */
export const DESIGN_ROLES = ['solution', 'architecture', 'infrastructure'] as const satisfies readonly CraftPageRole[];
export type DesignRole = (typeof DESIGN_ROLES)[number];
export const isDesignRole = (role: CraftPageRole | undefined): role is DesignRole => (DESIGN_ROLES as readonly (CraftPageRole | undefined)[]).includes(role);

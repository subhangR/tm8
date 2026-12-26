/**
 * Approving a campaign post by a quoted WhatsApp reply (task 01a2b1b5-912b,
 * design doc 01a2b1b0-fc0f option A, migration 494). The campaign-post tool
 * opens a card for one exact post version; a code-linked human the key owner's
 * policy allows replies "approve" to that card; a later run of the same tool
 * consumes the approval once and schedules the post.
 *
 * The digest binds what the card shows (`card`), the tool's post fingerprint and
 * the Buffer draft. The server renders the card ONLY from `card`, and recomputes
 * the digest itself at open and at consume, so a tool cannot show one thing and
 * spend an approval for another.
 */
import { z } from 'zod';

import { gatedCanonicalJson } from './gated-action.js';
import { sha256Hex } from './artifact-manifest.js';

const Uuid = z.string().uuid();
const Command = { clientMutationId: z.string().min(1), actorId: Uuid.optional() };
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
/** One line: no control characters (what the chat shows must be what is hashed). */
const Line = (max: number) => z.string().min(1).max(max).regex(/^[^\u0000-\u001f\u007f]*$/);

export const POST_APPROVAL_POLICIES = ['owner_only', 'named', 'any_linked_human'] as const;
export type PostApprovalPolicy = (typeof POST_APPROVAL_POLICIES)[number];

/** What the card shows, all of it hashed. Times are ISO with an offset; the card shows them in GST. */
export const PostCardSchema = z.object({
  postNumber: z.number().int().min(1).max(9999),
  network: Line(40),
  account: Line(200),
  publishAt: z.string().datetime({ offset: true }),
  title: Line(300).nullable(),
  /** The full post text. 9,000 at most: a bridge notice holds 9,990 characters (398), and the card must show all of it. */
  text: z.string().max(9000).regex(/^[^\u0000-\u0008\u000b-\u001f\u007f]*$/),
  ai: z.boolean(),
  /** sha256 of each file in posting order (the same as in the fingerprint). */
  files: z.array(Sha256).max(4),
}).strict();
export type PostCard = z.infer<typeof PostCardSchema>;

const Version = {
  postKey: Line(200),
  card: PostCardSchema,
  fingerprint: Sha256,
  draftId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
};

export const BridgePostApprovalOpenInputSchema = z.object({
  ...Command,
  ...Version,
  /** tm8 file entities to show before the card, in order; each sha256 must be in card.files. */
  fileIds: z.array(Uuid).max(4).optional(),
}).strict();
export type BridgePostApprovalOpenInput = z.infer<typeof BridgePostApprovalOpenInputSchema>;

/** The post as it is NOW; the server recomputes the digest from it. */
export const BridgePostApprovalConsumeInputSchema = z.object({ ...Command, ...Version }).strict();
export type BridgePostApprovalConsumeInput = z.infer<typeof BridgePostApprovalConsumeInputSchema>;

export const BridgePostApprovalPolicySetInputSchema = z.object({
  ...Command,
  policy: z.enum(POST_APPROVAL_POLICIES),
  memberIds: z.array(Uuid).max(50).optional(),
  /** The one bridged chat (the "Post approvals" group) cards may be sent to. */
  bridgeId: Uuid,
}).strict();
export type BridgePostApprovalPolicySetInput = z.infer<typeof BridgePostApprovalPolicySetInputSchema>;

export type PostApprovalStatus = 'open' | 'approved' | 'change_requested' | 'stopped' | 'superseded' | 'voided' | 'used' | 'expired';

export interface BridgePostApprovalView {
  id: string;
  bridgeId: string;
  toolId: string;
  postKey: string;
  code: string;
  card: PostCard;
  fingerprint: string;
  draftId: string;
  digest: string;
  publishAt: string;
  expiresAt: string;
  ownerMemberId: string;
  status: PostApprovalStatus;
  voidReason?: string;
  approvedByMemberId?: string;
  approvedByLinkId?: string;
  approvedAt?: string;
  changeRequest?: string;
  decidedByMemberId?: string;
  lateRequest?: 'stop' | 'change';
  lateRequestAt?: string;
  usedAt?: string;
  noticeMessageId?: string;
}

export type BridgePostApprovalConsumeResult =
  | { ok: true; approval: BridgePostApprovalView }
  | { ok: false; reason: string; approval?: BridgePostApprovalView };

export interface BridgePostApprovalPolicyView {
  toolId: string;
  credentialId?: string;
  ownerMemberId?: string;
  policy: PostApprovalPolicy;
  memberIds: string[];
  /** The approval chat. Absent: no rule the current key owner set, so no card can be sent. */
  bridgeId?: string;
  setBy?: string;
  setAt?: string;
}

/** sha256 of the canonical JSON of what an approval is for. The server's only digest. */
export function postApprovalDigest(v: { postKey: string; card: PostCard; fingerprint: string; draftId: string }): string {
  return sha256Hex(new TextEncoder().encode(gatedCanonicalJson({
    postKey: v.postKey, card: v.card, fingerprint: v.fingerprint, draftId: v.draftId,
  })));
}

/** The short code on the card: P<post number>-<first four hex of the digest>. */
export function postApprovalCode(postNumber: number, digest: string): string {
  return `P${postNumber}-${digest.slice(0, 4).toUpperCase()}`;
}

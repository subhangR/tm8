/**
 * Campaign posts approved by a quoted WhatsApp reply (task 01a2b1b5-912b,
 * migration 494, contract packages/contract/src/bridge-post-approvals.ts).
 * Off by default: main.ts builds this only when TM8_BRIDGE_POST_APPROVALS=1.
 *
 *   open       a running campaign-post run opens a card for one post version.
 *              The card is rendered HERE, only from the hashed `card` fields;
 *              its pictures and films go first, then the card.
 *   intercept  the inbound door asks, inside its transaction and before the
 *              message is stored, whether a reply quotes a card of THIS chat
 *              and says approve / stop / change: … . It reads the frame as
 *              first received, never a stored copy (an edit changes those).
 *   edited     after an edit is mirrored: an approval given by the edited
 *              message is void; an edited "approve" is told it never counts.
 *   consume    a run of the same tool spends the approval once; the digest is
 *              recomputed here from the post as the tool sees it NOW.
 *   policy     the Buffer key's owner sets who may approve (SQL holds the rule).
 *
 * Who counts is decided in SQL (494 §3, bridge_post_approval_answer), never here.
 */
import { randomUUID } from 'node:crypto';

import {
  CollabError,
  postApprovalCode,
  postApprovalDigest,
  type BridgePostApprovalConsumeInput,
  type BridgePostApprovalConsumeResult,
  type BridgePostApprovalOpenInput,
  type BridgePostApprovalPolicySetInput,
  type BridgePostApprovalPolicyView,
  type BridgePostApprovalView,
  type InboundFrame,
  type PostCard,
} from '@tm8/contract';

import type { Db, DbClaims, Querier } from '../../db/types.js';
import type { BridgeInterception } from '../asks/service.js';
import { BRIDGE_MARK } from '../commands/parse.js';
import { bridgesWorkerClaims, postBridgeNotice } from '../outbox.js';

export type PostVerb = { verb: 'approve' } | { verb: 'stop' } | { verb: 'change'; text: string };

/** The three answers a card takes. Anything else quoting a card is ordinary chat. Pure, exported for the unit test. */
export function parsePostVerb(raw: string): PostVerb | null {
  const t = raw.trim();
  if (/^approved?[.!]*$/i.test(t)) return { verb: 'approve' };
  if (/^stop[.!]*$/i.test(t)) return { verb: 'stop' };
  const m = /^change\s*:\s*([\s\S]+)$/i.exec(t);
  if (m && m[1]!.trim()) return { verb: 'change', text: m[1]!.trim() };
  return null;
}

const GST = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const GST_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** "26 Dec 18:00 GST". Pure, exported for the unit test. */
export function gst(iso: string | number | Date): string {
  const parts = Object.fromEntries(GST.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts['day']} ${parts['month']} ${parts['hour']}:${parts['minute']} GST`;
}

/** The card, only from the hashed fields. Pure, exported for the unit test. */
export function renderCard(card: PostCard, code: string): string {
  return [
    `📣 Post ${card.postNumber} · ${card.network} · code ${code}`,
    `Account: ${card.account}`,
    `Goes out: ${gst(card.publishAt)}`,
    ...(card.title ? [`Title: ${card.title}`] : []),
    `Media: ${card.files.length === 1 ? '1 file' : `${card.files.length} files`}${card.files.length ? ', sent just before this card' : ''}`,
    `Made with AI: ${card.ai ? 'yes' : 'no'}`,
    '',
    card.text,
    '',
    'Swipe to reply to THIS card and write:',
    '• approve',
    '• change: what you want changed',
    '• stop',
  ].join('\n');
}

/** Why a reply did not count, in the words the chat gets. Every reason code 494 answers has one. */
export const REFUSAL_TEXT: Record<string, string> = {
  forwarded: 'A forwarded message never counts. Reply to the card itself.',
  edited: 'An edited message never counts. Please write a new reply to the card.',
  bot: 'A bot or an app cannot approve posts.',
  own_number: 'Messages from this WhatsApp link\'s own number never count.',
  not_linked: 'This number is not linked to a tm8 account with a one-time code (tm8 → Account → Linked identities).',
  asserted_link: 'This number was only noted by an admin. Its owner must link it with a one-time code first.',
  no_phone_number: 'WhatsApp did not show this sender\'s phone number, so it cannot be matched to a linked number.',
  not_member: 'This number\'s tm8 account is not a member of this Space.',
  key_changed: 'The Buffer key or the person who saved it has changed since this card. A new card is needed.',
  not_allowed: 'You are not one of the people allowed to approve posts made with this Buffer key.',
  wrong_chat: 'Approvals count only in the approval chat the person who saved the Buffer key named.',
  runtime_outdated: 'This WhatsApp link runs an older version that cannot tell forwarded messages apart, so no reply counts until it is updated.',
  superseded: 'This card is out of date: a newer card for this post was sent. Reply to that one.',
  expired: 'This card has expired. Ask the agent for a new one.',
  already_approved: 'This post is already approved.',
  stopped: 'This card was stopped. Ask the agent for a new one.',
  change_requested: 'A change was asked for on this card. A new card comes once the post is changed.',
  voided: 'This approval no longer counts. Ask the agent for a new card.',
  used: 'This post is already handed to Buffer.',
};

interface AnswerResult {
  outcome: 'approved' | 'stopped' | 'change_requested' | 'late_request' | 'refused';
  reason?: string;
  approval: BridgePostApprovalView;
  memberId?: string;
  name?: string;
}

export interface BridgePostApprovals {
  open(claims: DbClaims, bridgeId: string, input: BridgePostApprovalOpenInput): Promise<BridgePostApprovalView & { delivery: string | null }>;
  get(claims: DbClaims, id: string): Promise<BridgePostApprovalView>;
  consume(claims: DbClaims, id: string, input: BridgePostApprovalConsumeInput): Promise<BridgePostApprovalConsumeResult>;
  policyGet(claims: DbClaims, toolId: string): Promise<BridgePostApprovalPolicyView>;
  policySet(claims: DbClaims, toolId: string, input: BridgePostApprovalPolicySetInput): Promise<BridgePostApprovalPolicyView>;
  /** Inside the inbound transaction. Null: not an answer to a card of this chat. */
  intercept(frame: InboundFrame, ctx: { q: Querier; bridgeId: string }): Promise<BridgeInterception | null>;
  /** After an edit or a delete was mirrored (bridge_runtime_inbound_change). */
  edited(frame: InboundFrame, bridgeId: string, messageId: string | null): Promise<void>;
}

export interface BridgePostApprovalsDeps {
  db: Db;
  notice?: typeof postBridgeNotice;
  log?: (line: string) => void;
}

const POLICY_WORDS: Record<string, string> = {
  owner_only: 'only the person who saved the Buffer key',
  named: 'the person who saved the Buffer key and the people they named',
  any_linked_human: 'any member of the Space in this chat whose own number is linked to tm8 with a one-time code',
};

function sqlReason(error: unknown): string | null {
  const detail = (error as { detail?: string })?.detail;
  if (!detail) return null;
  try { return (JSON.parse(detail) as { reason?: string }).reason ?? null; } catch { return null; }
}

export function createBridgePostApprovals(deps: BridgePostApprovalsDeps): BridgePostApprovals {
  const notice = deps.notice ?? postBridgeNotice;
  const worker = <T>(fn: string, args: unknown[]) => deps.db.rpc<T>(bridgesWorkerClaims(), fn, args);

  /**
   * A notice is idempotent by its key, so a transient database refusal (a deadlock with a burst of inbound replies
   * on the same chat, a serialization failure) is simply tried again; only a lasting failure is logged.
   */
  async function say(bridgeId: string, text: string, replyTo: string | null, key: string): Promise<string | null> {
    for (let attempt = 1; ; attempt++) {
      try {
        return (await notice(deps.db, { bridgeId, text, replyToMessageId: replyTo, idempotencyKey: key })).messageId;
      } catch (error) {
        const e = error as { retryable?: boolean; details?: { sqlstate?: string }; message?: string };
        const transient = e.retryable === true || ['40P01', '40001', '55P03'].includes(e.details?.sqlstate ?? '');
        if (!transient || attempt >= 6) {
          deps.log?.(`[post approvals] notice ${key} failed (${e.details?.sqlstate ?? 'no sqlstate'}): ${e.message}`);
          return null;
        }
        await new Promise((r) => setTimeout(r, 25 * attempt + Math.floor(Math.random() * 50)));
      }
    }
  }

  function label(a: BridgePostApprovalView): string {
    return `Post ${a.card.postNumber} (${a.code})`;
  }

  return {
    async open(claims, bridgeId, input) {
      const digest = postApprovalDigest(input);
      const code = postApprovalCode(input.card.postNumber, digest);
      const id = randomUUID();
      let row: BridgePostApprovalView;
      try {
        row = await deps.db.rpc<BridgePostApprovalView>(claims, 'bridge_post_approval_open', [JSON.stringify({
          id, bridgeId, postKey: input.postKey, code, card: input.card, fingerprint: input.fingerprint,
          draftId: input.draftId, digest, publishAt: input.card.publishAt, fileIds: input.fileIds ?? [],
        })]);
      } catch (error) {
        const reason = sqlReason(error);
        if (reason) throw new CollabError(reason === 'tool_run_only' ? 'forbidden' : 'invalid_input', (error as Error).message, { details: { reason } });
        throw error;
      }
      // Pictures and films first, then the card: one outbox per connection, in order.
      for (const [i, fileId] of (input.fileIds ?? []).entries()) {
        await worker('bridge_post_approval_media', [id, fileId, `Post ${input.card.postNumber} · ${input.card.network} · ${i + 1}/${input.fileIds!.length}`]);
      }
      const posted = await notice(deps.db, { bridgeId, text: renderCard(input.card, code), replyToMessageId: null, idempotencyKey: `post-approval:${id}:card` });
      await worker('bridge_post_approval_set_notice', [id, 'card', posted.messageId]);
      return { ...row, noticeMessageId: posted.messageId, delivery: posted.delivery.status };
    },

    async get(claims, id) {
      try {
        return await deps.db.rpc<BridgePostApprovalView>(claims, 'bridge_post_approval_get', [id]);
      } catch (error) {
        if (sqlReason(error) === 'tool_run_only') throw new CollabError('forbidden', 'only a running tool run may read post approvals');
        if ((error as { code?: string }).code === 'P0002') throw new CollabError('not_found', 'post approval not found');
        throw error;
      }
    },

    async consume(claims, id, input) {
      try {
        return await deps.db.rpc<BridgePostApprovalConsumeResult>(claims, 'bridge_post_approval_consume', [id, postApprovalDigest(input)]);
      } catch (error) {
        if (sqlReason(error) === 'tool_run_only') throw new CollabError('forbidden', 'only a running tool run may use post approvals');
        throw error;
      }
    },

    async policyGet(claims, toolId) {
      try {
        return await deps.db.rpc<BridgePostApprovalPolicyView>(claims, 'bridge_post_approval_policy_get', [toolId]);
      } catch (error) {
        const reason = sqlReason(error);
        if (reason === 'not_key_owner' || reason === 'tool_run_only') throw new CollabError('forbidden', (error as Error).message, { details: { reason } });
        throw error;
      }
    },

    async policySet(claims, toolId, input) {
      let out: BridgePostApprovalPolicyView & { bridgeIds?: string[] };
      try {
        out = await deps.db.rpc(claims, 'bridge_post_approval_policy_set', [toolId, input.policy, input.memberIds ?? [], input.bridgeId]);
      } catch (error) {
        const reason = sqlReason(error);
        if (reason === 'not_key_owner') throw new CollabError('forbidden', (error as Error).message, { details: { reason } });
        if (reason) throw new CollabError('invalid_input', (error as Error).message, { details: { reason } });
        throw error;
      }
      const { bridgeIds, ...view } = out;
      for (const b of new Set(bridgeIds ?? [])) {
        await say(b, `ℹ️ Who may approve campaign posts here changed: from now on ${POLICY_WORDS[view.policy]}. Changed by the person who saved the Buffer key.`,
          null, `post-approval-policy:${toolId}:${view.setAt}:${b}`);
      }
      return view;
    },

    async intercept(frame, ctx) {
      if (!frame.replyTo?.externalMessageId || typeof frame.body !== 'string') return null;
      // tm8's own mark: written by an agent through a bridge, whoever's number carried it. Refused as a bot, every verb.
      const marked = frame.body.includes(BRIDGE_MARK);
      const verb = parsePostVerb(marked ? frame.body.split(BRIDGE_MARK).join('') : frame.body);
      if (!verb) return null;
      const asSent: InboundFrame = marked && frame.sender ? { ...frame, sender: { ...frame.sender, bot: true } } : frame;
      const r = await ctx.q.rpc<AnswerResult | null>('bridge_post_approval_answer', [
        ctx.bridgeId, JSON.stringify(asSent), verb.verb, verb.verb === 'change' ? verb.text : null,
      ]);
      if (!r) return null;
      const a = r.approval;
      const bridgeId = ctx.bridgeId;
      const key = `post-approval:${a.id}:${frame.externalMessageId}`;
      let text: string;
      let route = true;
      if (r.outcome === 'approved') {
        route = false;
        text = `✓ ${label(a)} approved by ${r.name} at ${GST_TIME.format(new Date(a.approvedAt!))} GST. Goes out ${gst(a.publishAt)}. `
          + 'Reply stop to this message to hold it.';
      } else if (r.outcome === 'stopped') {
        route = false;
        text = `■ ${label(a)} stopped by ${r.name}. It will not be scheduled from this card.`;
      } else if (r.outcome === 'change_requested') {
        text = `✎ ${label(a)}: change noted from ${r.name}. The agent changes the post and sends a new card.`;
      } else if (r.outcome === 'late_request') {
        text = `${label(a)} is already with Buffer. ${r.name}'s ${a.lateRequest === 'stop' ? 'stop' : 'change'} is recorded: `
          + `the posting tool takes it back from Buffer on its next run, before ${gst(a.publishAt)}.`;
      } else {
        // Not routed: the ✗ reply is the whole answer, so nothing reacts to it as if it had been taken.
        route = false;
        text = `✗ Not counted for ${label(a)}: ${REFUSAL_TEXT[r.reason ?? ''] ?? 'it does not meet the approval rules.'} [${r.reason}]`;
      }
      const confirms = r.outcome === 'approved';
      return {
        body: frame.body,
        dropMedia: false,
        route,
        afterCommit: async (mid) => {
          const said = await say(bridgeId, text, mid, key);
          if (confirms && said) await worker('bridge_post_approval_set_notice', [a.id, 'confirmation', said]);
        },
      };
    },

    async edited(frame, bridgeId, messageId) {
      try {
        const deleted = frame.deleted === true;
        const voided = await worker<BridgePostApprovalView | null>('bridge_post_approval_edited', [bridgeId, frame.externalMessageId, deleted]);
        if (voided) {
          await say(bridgeId, `✗ The message that approved ${label(voided)} was ${deleted ? 'deleted' : 'edited'}, so that approval no longer counts. `
            + 'If you still want it out, reply approve to the card again.', deleted ? null : messageId,
            `post-approval:${voided.id}:${deleted ? 'deleted' : 'edited'}:${frame.externalMessageId}`);
          return;
        }
        if (deleted) return;
        const verb = frame.replyTo?.externalMessageId && typeof frame.body === 'string' ? parsePostVerb(frame.body) : null;
        if (!verb) return;
        const r = await worker<AnswerResult | null>('bridge_post_approval_answer', [bridgeId, JSON.stringify(frame), verb.verb, null]);
        if (r?.outcome === 'refused') {
          await say(bridgeId, `✗ Not counted for ${label(r.approval)}: ${REFUSAL_TEXT['edited']} [edited]`, messageId,
            `post-approval:${r.approval.id}:edit:${frame.externalMessageId}:${frame.edit?.editedAt ?? 0}`);
        }
      } catch (error) {
        deps.log?.(`[post approvals] edit of ${frame.externalMessageId} failed: ${(error as Error).message}`);
      }
    },
  };
}

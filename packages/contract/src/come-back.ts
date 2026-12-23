/**
 * Sessions that a restart of tm8 ended come back by themselves (480).
 *
 *   node.comeBack.get   GET /v2/node/come-back   the switch, and what became of each session
 *   node.comeBack.set   PUT /v2/node/come-back   the switch
 *
 * Both are for a server admin, a person. Everybody else reads on the session itself why it did not come back:
 * `endedReason`.
 */
import { z } from 'zod';

import { IsoTimestamp } from './schemas.js';

/** `waiting`: it is not its turn yet, or there is no room. `coming`: begun just now. */
export const COME_BACK_STATES = ['waiting', 'coming', 'back', 'not_back'] as const;

export const ComeBackEntrySchema = z.object({
  sessionId: z.string().uuid(),
  /** Null: a session of a Space this reader is not in. */
  title: z.string().nullable(),
  /** When the restart ended it. */
  endedAt: IsoTimestamp,
  state: z.enum(COME_BACK_STATES),
  /** What it waits for, or why it did not come back: a sentence. */
  reason: z.string().nullable(),
  /** When it was back, or left to a person. Null while it waits. */
  settledAt: IsoTimestamp.nullable(),
  /** It came back, and has ended since with its work still open. */
  endedAgainAt: IsoTimestamp.nullable(),
}).strict();
export type ComeBackEntry = z.infer<typeof ComeBackEntrySchema>;

export const ComeBackViewSchema = z.object({
  on: z.boolean(),
  /** The newest first, at most 100. */
  entries: z.array(ComeBackEntrySchema),
}).strict();
export type ComeBackView = z.infer<typeof ComeBackViewSchema>;

export const ComeBackSetInputSchema = z.object({ on: z.boolean(), clientMutationId: z.string().min(1) }).strict();
export type ComeBackSetInput = z.infer<typeof ComeBackSetInputSchema>;
export const ComeBackSwitchSchema = z.object({ on: z.boolean() }).strict();
export type ComeBackSwitch = z.infer<typeof ComeBackSwitchSchema>;

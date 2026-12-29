/**
 * Attention v2 — the kind facts the attention surfaces need (chapter 4), kept
 * here because kind literals live in domain/ (§15.2).
 *
 * · An ASKER is a kind that raises requests of its own: a work session or a
 *   chat (F1). Its tile carries `waiting on you: …` and its detail shows the
 *   banner for what it raised.
 * · A FORM rolled up onto a task gets **Answer form** in the detail block.
 * · What tm8 asks by itself is answered somewhere: `TM8_ASKS`.
 */
const ASKERS: ReadonlySet<string> = new Set(['work_session', 'chat']);

export function raisesAttention(kind: string | null | undefined): boolean {
  return kind != null && ASKERS.has(kind);
}

export function isAnswerableForm(kind: string | null | undefined): boolean {
  return kind === 'form';
}

/** A request of tm8, by the first word of its mark (`AttentionRequest.signal`). */
export interface Tm8Asks {
  /** Whose question it is: the one it names, the session behind it, or tm8's own. */
  for: 'requester' | 'session' | 'tm8';
  /** Where it is answered: in the craft, in the settings of space links, on a page of Observe, or on the item it is about. */
  door: 'craft' | 'space-links' | 'server' | 'alerts' | 'item';
  /** What it is about, when no item stands for that. Then a note on it reaches nobody, and there is no Undo. */
  about?: string;
  /** What the way there is called, when "Open the …" does not say it. */
  open?: string;
  /** What the person does there, or what ends the request by itself. */
  next: string;
  /** The same on a phone, while a phone cannot do it. */
  phone?: string;
  /** It is answered there and nowhere else. Resolved, it would be gone without an answer: Resolve leaves it, and says this. */
  only?: string;
  /** What is said in the place of `next` to a person who may not decide it. */
  others?: string;
  /** Its words name what it is about by id. */
  names?: true;
}

/** To whoever runs the server, in each of their Spaces (488). */
const SERVER = { for: 'tm8', about: 'This server', next: 'Gone by itself once it is fine again. If you resolve it, it stays away until it gets worse.' } as const;

const TM8_ASKS: Readonly<Record<string, Tm8Asks>> = {
  'server.data_disk': { ...SERVER, door: 'server', open: 'Look at the server' },
  'server.system_disk': { ...SERVER, door: 'server', open: 'Look at the server' },
  'server.nightly_copy': { ...SERVER, door: 'alerts', open: 'Look at the alerts' },
  merge: {
    for: 'requester', door: 'item',
    next: 'You merge it there, for this commit only. Then this is gone by itself.',
    phone: 'You merge it on a computer: a phone shows the pull request, without a button to merge.',
  },
  craft_approval: {
    for: 'tm8', door: 'craft', open: 'Go to the approval',
    only: 'The request to approve stays: it is answered in the craft.',
    next: 'You approve it there, or ask for changes with a note.',
  },
  form: { for: 'requester', door: 'item', open: 'Answer the form', next: 'Your answers go to whoever opened it. Then this is gone by itself.' },
  conflict: { for: 'requester', door: 'item', next: 'Gone by itself once the same step runs without a conflict.' },
  depends_on: { for: 'tm8', door: 'item', next: 'Gone by itself once what is in the way is done.' },
  tracking_stale: { for: 'tm8', door: 'item', next: 'Gone by itself once tm8 can read the pull request again.' },
  'loop.approval': { for: 'session', door: 'item', names: true, next: 'tm8 does not let a loop do this, also not after a yes. If you agree, do it yourself.' },
  'loop.owner_left': { for: 'tm8', door: 'item', next: 'Switch it on again there, and it runs in your name.' },
  space_link: { for: 'tm8', door: 'space-links', open: 'Open Space links', next: 'You sign in there again, or take the link away. Then this is gone by itself.' },
  'bridge.handover': {
    for: 'requester', door: 'item', next: 'You accept or decline it there.',
    only: 'The offer stays: it is accepted or declined on the bridge’s page.',
  },
  bridge_memory_proposal: {
    for: 'requester', door: 'item', next: 'You accept or drop it there.',
    only: 'The proposed memory stays: it is accepted or dropped on the bridge’s page.',
    others: 'A member of the group decides it there. Resolve puts it away for you alone.',
  },
  'bridge.runtime_down': { for: 'tm8', door: 'item', next: 'Gone by itself once the connection is back.' },
  'bridge.connection_down': { for: 'tm8', door: 'item', next: 'Gone by itself once the connection is linked again.' },
  'bridge.turn_failed': { for: 'tm8', door: 'item', next: 'You can answer the group there.' },
  'bridge.fix_notice_failed': { for: 'tm8', door: 'item', next: 'The group was not told. Write to it if it waits for this.' },
};

/** Null for a question of a person or an agent. A mark this app does not know yet is tm8's too, and leads to its item. */
export function tm8Asks(signal: string | null | undefined): Tm8Asks | null {
  if (!signal) return null;
  return TM8_ASKS[signal] ?? { for: 'tm8', door: 'item', next: '' };
}

const CONNECTOR: Tm8Asks = { for: 'requester', door: 'item', next: 'An admin of this space approves it there.' };

/** A member asks the admins for a connector (345), in their own name and without a mark. An answer to it approves nothing. */
export function connectorAsks(kind: string | null | undefined, actionType: string | null | undefined): Tm8Asks | null {
  return kind === 'mcp_server' && actionType === 'approve' ? CONNECTOR : null;
}

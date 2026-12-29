/**
 * ONE CHAT TURN — byline, body, attachments and parts — as Chat Home draws it.
 *
 * Lifted out of `ChatHomeScreen` unchanged so every surface that shows a
 * conversation draws its turns with THIS component rather than a copy of its
 * geometry: Chat Home's thread, the work-session Transcript surface
 * (`transcript/TranscriptTurns.tsx`, which maps transcript entries onto
 * `ChatTurn`), and any other host that holds `ChatTurn`-shaped data. A copy
 * drifts; the transcript's old lifted `.tr-turn` block had already drifted in
 * type size, column width and byline before this existed.
 *
 * The styles are `chat-home.css` (`.tch-turn`, `.tch-user-body`, `.tch-parts`
 * and the part sheets `TurnParts` brings). Every rule a turn needs is scoped to
 * its own `.tch-*` classes, not to the Chat Home grid, so importing the sheet
 * here is what lets a host outside Chat Home render a turn correctly.
 */
import { memo, type ReactNode } from 'react';
import type { ChatMode, EntityId, Mention } from '@tm8/contract';
import { actorName } from '../domain';
import { BridgeDeliveryTick, BridgeProviderMark, BridgeVia } from '../bridges/bridge-marks';
import { Avatar, Markdown, Timestamp, type MarkdownComponents } from '../kit';
import { chatMarkdownSource } from '../channel-screen/feed-model';
import { MessageAttachments } from '../files/MessageAttachments';
import { EntityChip, type ChatEntityResolver } from './EntityChip';
import type { ChatLedger } from './ledger';
import { readCrewBrief } from './composer/composer-model';
import { TurnEnd } from './TurnEnd';
import { TurnParts, useProseChips, type TurnPartsProps } from './TurnParts';
import { projectTurnParts } from './turn-model';
import type { ChatTurn as ChatTurnModel } from './types';
import { CHAT_WORDS } from './words';
import './chat-home.css';
import './conversation.css';

export const ChatTurn = memo(function ChatTurn({
  turn,
  mode,
  pending,
  live,
  testId,
  viewerId,
  onOpenEntity,
  resolveEntity,
  suppressEntityIds,
  assetHref,
  ledger,
  toolNote,
  mentions,
  markdownComponents,
  unanswered,
  readAgain,
  stopped,
  bylineEnd,
  footer,
}: {
  turn: ChatTurnModel;
  /** The chat's way of working, for a host that looks for it (`data-mode`). It is not drawn: it is the chat's
   *  setting today and says nothing about how this one answer was made. */
  mode?: ChatMode | undefined;
  /** This turn is the one the pulse is already announcing. */
  pending?: boolean;
  /** This is the agent turn in progress — the shell, or the real message
   *  while it streams. */
  live?: boolean;
  testId?: string;
  viewerId?: string | undefined;
  onOpenEntity?: ((id: EntityId) => void) | undefined;
  resolveEntity?: ChatEntityResolver | undefined;
  suppressEntityIds?: ReadonlySet<string> | undefined;
  assetHref?: ((fileEntityId: EntityId) => string | null) | undefined;
  /** The whole thread's ledger fold, for cross-turn memory in the lines. */
  ledger?: ChatLedger | undefined;
  toolNote?: TurnPartsProps['toolNote'];
  /** The message's canonical mentions, so `@name` in the body renders as the
   *  mention it is (the channel feed's `chatMarkdownSource` preparation). */
  mentions?: readonly Mention[] | undefined;
  /** Tag overrides for the body — the channel feed rebuilds mention links. */
  markdownComponents?: MarkdownComponents | undefined;
  /** Nobody answered this message. `putBack` takes it into the box again; absent where that would be the wrong one. */
  unanswered?: { putBack?: (() => void) | undefined } | undefined;
  /** This answer stopped and the cause could not be read: the press that asks once more. */
  readAgain?: (() => void) | undefined;
  /** The reader pressed Stop on this answer, and the server has not stored its end yet. */
  stopped?: boolean | undefined;
  /** HOST CHROME after the timestamp — a channel's "edited", "saving…" or a
   *  delivery problem. Small facts, never a second byline. */
  bylineEnd?: ReactNode;
  /** HOST CHROME after the parts — a channel's thread footer, context line or
   *  reply preview. The turn itself stays chat's. */
  footer?: ReactNode;
}) {
  /**
   * A BRIDGED SENDER (§4.5, D4). A guest's message is authored by the bridge,
   * so the author's name is the bridge's: the participant's name is the one
   * to show, on an avatar of initials in the idle tone (keyed per participant,
   * so two guests are never one colour-identity). A linked member keeps their
   * own name and avatar, with the provider's mark overlaid.
   */
  const bridgedIn = turn.bridge?.direction === 'in' ? turn.bridge : null;
  const guest = bridgedIn?.trust === 'guest';
  const label = (guest && bridgedIn?.participant)
    || ((turn.author ? actorName(turn.author) : null) ?? (turn.role === 'assistant' ? 'Agent' : 'You'));
  const actorId = guest && bridgedIn
    ? `bridge-guest:${bridgedIn.bridgeId}:${label}`
    : turn.author?.id ?? `chat-${turn.role}`;
  const agent = turn.author?.isAgent ?? turn.role === 'assistant';
  /**
   * Sidedness is decided by AUTHOR IDENTITY, not role — in a shared thread
   * another human's turn is also `role: 'user'` and must land right. A null
   * author on a user turn is your own message rendered optimistically before
   * the server echo; treating it as self prevents a visible left→right flip
   * on send. No `viewerId` degrades to the role heuristic — never crash,
   * never guess.
   */
  /**
   * THIRD PARTY — this turn was written from SOMEWHERE ELSE.
   *
   * A chat is a routing target since 176, so a message here may have been
   * posted by a work session reporting back, or by another chat. Neither is
   * the person this conversation is with, and neither is its agent — but the
   * AUTHOR cannot tell them apart: a session's persona resolves to the same
   * `team_member` summary the chat's own agent carries. The port reads the
   * `authored_from` edge instead and drops the chat's own id (its agent turns
   * carry provenance too, pointing at the chat), so presence here means
   * exactly "not from this conversation".
   *
   * IT OVERRIDES SIDEDNESS. A third-party turn is `role: 'user'` and, with no
   * `viewerId` supplied, the role heuristic would land it on the viewer's own
   * side — a worker's report drawn as something you said. Neither side is
   * right for it, so it renders in the middle lane and says who sent it.
   */
  const thirdParty = turn.sourceEntityId != null;
  const isSelf = thirdParty
    ? false
    : viewerId
      ? turn.author
        ? turn.author.id === viewerId
        : turn.role === 'user'
      : turn.role === 'user';
  /**
   * AN ANSWER IS ITS RENDERED PARTS. The server writes the assistant message
   * body twice — 'Agent turn in progress.' when the turn is claimed, the
   * finished text when it completes — because feeds, previews and
   * notifications have no parts to read. Here they do, so printing the body
   * alongside them said the same thing twice: the answer duplicated on every
   * re-read, and a redundant placeholder bubble under the thinking pulse.
   *
   * The test is what the transcript actually DRAWS, not how many rows were
   * stored. `projectTurnParts` folds a call and its result into one card and
   * drops `done` entirely, so a turn that terminated without producing output
   * holds one part and renders nothing — suppressing its body on `length` left
   * an empty bubble where the durable 'Agent turn completed.' should be.
   *
   * A turn that draws nothing is not an answer: either an ordinary message
   * posted into this thread by a teammate, whose body is all it has to say, or
   * the claimed-but-silent turn the pulse is already covering.
   *
   * `turnInFlight` is the server's wire marker for that claim (133 projects
   * `chat_turns.agent_message_id` onto `messages.list`): while it is set the
   * body IS the placeholder, on any read — a reload or thread switch mid-turn
   * included, where the heuristics below have no snapshot to lean on.
   */
  const bodyIsContent =
    (turn.role !== 'assistant' || (projectTurnParts(turn.parts).length === 0 && !pending))
    && !turn.turnInFlight;
  const chips = useProseChips({ onOpenEntity, resolveEntity, suppressEntityIds });
  const { text, brief } = readCrewBrief(turn.body);
  return (
    <article
      className="tch-turn"
      data-role={turn.role}
      data-mode={mode}
      data-self={isSelf ? 'true' : 'false'}
      data-third-party={thirdParty ? 'true' : undefined}
      data-live={live ? 'true' : undefined}
      aria-busy={live || undefined}
      data-testid={testId}
    >
      <header className="tch-turn__byline">
        {bridgedIn ? (
          <span className="bridge-avatar" data-testid="bridge-avatar">
            <Avatar
              actorId={actorId}
              provenance="human"
              label={label}
              size={20}
              initials={guest ? initialsOf(label) : undefined}
              src={guest ? null : turn.author?.avatar}
              className={guest ? 'bridge-avatar--guest' : undefined}
            />
            {guest ? null : <BridgeProviderMark provider={bridgedIn.provider} />}
          </span>
        ) : (
          <Avatar
            actorId={actorId}
            provenance={agent ? 'agent' : 'human'}
            label={label}
            size={20}
            src={turn.author?.avatar}
          />
        )}
        <strong>{label}</strong>
        {bridgedIn ? <BridgeVia bridge={bridgedIn} onOpen={onOpenEntity} /> : null}
        {/* THE SOURCE, AS A CHIP — the same `EntityChip` a tool call's entity
            reference gets, resolving kind mark and title through the same
            cached reader. A bare id would say "this came from elsewhere"
            without saying from where, which is the half of the fact that
            matters when a worker reports into a chat you are watching. */}
        {turn.sourceEntityId ? (
          <span className="tch-turn__source" data-testid="chat-turn-source">
            <span>{CHAT_WORDS.from}</span>
            <EntityChip
              refInfo={{ id: turn.sourceEntityId }}
              resolve={resolveEntity}
              onOpen={onOpenEntity}
            />
          </span>
        ) : null}
        <Timestamp at={turn.createdAt} />
        {bylineEnd}
      </header>
      {bodyIsContent && turn.body ? (
        /* A typed message is MARKDOWN, exactly as the channel feed already
           treats every author — `**bold**` must not print its asterisks here
           while rendering bold one surface over. Same preparation the feed
           uses (empty mention list): a lone newline stays a line break, a
           fenced block keeps its bytes. */
        <Markdown
          source={chatMarkdownSource(text, mentions ?? []).source}
          {...(assetHref ? { fileHref: assetHref } : {})}
          components={markdownComponents ?? chips}
          className="tch-user-body"
          testId="chat-user-body"
        />
      ) : null}
      {bodyIsContent && brief ? (
        <details className="tch-brief">
          <summary>{CHAT_WORDS.briefToAgent}</summary>
          <pre>{brief}</pre>
        </details>
      ) : null}
      {/*
        THE FILES THE MESSAGE CARRIES, under the body it was sent with. They
        belong to the durable message, not to the streamed parts, so they sit
        outside `TurnParts` and render on a turn that has no parts at all —
        which is exactly the reporter's case: a human turn that is an image and
        one line of text. `assetHref` is already the transcript's bytes
        resolver (`ChatHomeSurface` hands it `seam.files.downloadHref`); no
        second prop, and no URL built here.
      */}
      <MessageAttachments
        attachments={turn.attachments ?? []}
        downloadHref={assetHref}
        onOpenEntity={onOpenEntity}
        className="tch-turn__attachments"
        testId="chat-turn-attachments"
      />
      {turn.parts.length > 0 ? <TurnParts
        parts={turn.parts}
        onOpenEntity={onOpenEntity}
        resolveEntity={resolveEntity}
        suppressEntityIds={suppressEntityIds}
        assetHref={assetHref}
        ledger={ledger}
        turnMessageId={turn.messageId}
        toolNote={toolNote}
        /* One source of truth for which turn is live (L1's turn-in-progress,
           which also drives `aria-busy`): every other turn is over, and a call
           it left `running` reads as stopped — a runtime that died never
           closes the calls it abandoned. */
        settled={!live}
        notTheAgent={turn.stoppedSaid}
      /> : null}
      {live ? null : <TurnEnd turn={turn} readAgain={readAgain} stopped={stopped} />}
      {unanswered ? (
        <p className="tch-unanswered" data-testid="chat-unanswered">
          {CHAT_WORDS.notAnswered}
          {unanswered.putBack ? <button type="button" className="tch-textbtn" onClick={unanswered.putBack}>{CHAT_WORDS.putBack}</button> : null}
        </p>
      ) : null}
      {/* THE DELIVERY TICK, under the message it is about (§4.5): an agent's
          turn answer or a post that crosses back carries the outbox state. */}
      {turn.bridge?.direction === 'out' && turn.bridge.delivery ? (
        <BridgeDeliveryTick delivery={turn.bridge.delivery} provider={turn.bridge.provider} />
      ) : null}
      {footer}
    </article>
  );
});

/** Two letters for a guest: *Rahul Mehta* → RM, *Rahul* → R. */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const first = [...words[0]!][0] ?? '';
  const last = words.length > 1 ? ([...words[words.length - 1]!][0] ?? '') : '';
  return (first + last).toUpperCase();
}

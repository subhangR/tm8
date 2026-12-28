/**
 * THE TURN RECEIPT, DRAWN: what an answer did in the space, one line per entry
 * (`turn-receipt.ts` folds the rows). It stands for every write of the run: made,
 * moved, changed, linked, refused.
 *
 *   Made  [type or thumbnail] title ……… [facts] [its agents] [its state now]
 *
 * - The first word says what happened. A sign (+ → ✎) would have to be learned.
 * - The trailing slot is the entity's state NOW: a task's status in the
 *   registry's words (re-read while its worker is live), a session's verdict
 *   from the seam (the liveness law: `live` only from a `live` verdict).
 * - A doc, artifact or drawing made here shows a 44×32 thumbnail and one line
 *   of what is inside; the row opens it.
 * - On a phone the meta and state wrap under the title (a container query, so
 *   a narrow side panel gets the same treatment as a narrow screen).
 *
 * Rows are buttons only where the host can open entities; otherwise inert
 * text, as the cards were. Never a tool name, never a payload (R8).
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { EntityId } from '@tm8/contract';
import { KindIcon } from '../domain/KindIcon';
import { getKind } from '../domain/registry';
import { capital, kindWord, type ChatLedger, type LedgerCreate, type LedgerPreview } from './ledger';
import {
  kindLabel,
  statusWord,
  useEnterOnce,
  useLedgerLabel,
  useModelLabel,
  useSessionVerdict,
  useStatusNow,
  type SessionVerdict,
} from './ledger-host';
import { flattenReceipt, type ReceiptMark, type ReceiptRow, type TurnReceipt as Receipt } from './turn-receipt';
import { ComposerIcon } from './composer/ComposerIcons';
import { AGENT_STATE_WORDS, WORDS, type StateTone } from '../domain/words';
import { StateMark } from '../kit';
import './turn-receipt.css';

/** Past this many rows the receipt shows `RECEIPT_HEAD` and a "+N more". */
export const RECEIPT_CAP = 6;
export const RECEIPT_HEAD = 5;

const MARK: Record<ReceiptMark, string> = {
  made: 'Made',
  moved: 'Moved',
  edited: 'Changed',
  linked: 'Linked',
  pending: 'Doing',
  failed: 'Failed',
};

export function TurnReceipt({
  receipt,
  ledger,
  onOpenEntity,
}: {
  receipt: Receipt;
  ledger: ChatLedger;
  onOpenEntity?: ((id: EntityId) => void) | undefined;
}) {
  const [showAll, setShowAll] = useState(false);
  const flat = useMemo(() => flattenReceipt(receipt.rows), [receipt]);
  if (flat.length === 0) return null;
  const capped = !showAll && flat.length > RECEIPT_CAP;
  const visible = capped ? flat.slice(0, RECEIPT_HEAD) : flat;
  const hidden = capped ? flat.slice(RECEIPT_HEAD) : [];
  return (
    <div className="tch-receipt" data-testid="chat-receipt">
      <ul className="tch-receipt__rows">
        {visible.map(({ row, depth }) => (
          <ReceiptRowView key={row.key} row={row} depth={depth} ledger={ledger} onOpenEntity={onOpenEntity} />
        ))}
      </ul>
      {hidden.length > 0 ? (
        <button
          type="button"
          className="tch-receipt__more"
          data-testid="chat-receipt-more"
          aria-expanded={false}
          onClick={() => setShowAll(true)}
        >
          {`+${hidden.length} more: ${moreSentence(hidden.map(({ row }) => row))}`}
          <ComposerIcon name="chevronRight" size={14} />
        </button>
      ) : null}
    </div>
  );
}

/** `1 task, 1 doc, 1 link` — what the "+N more" button is hiding. */
function moreSentence(rows: readonly ReceiptRow[]): string {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const word = row.mark === 'linked' ? 'link' : row.kind ?? 'entity';
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([word, count]) => `${count} ${word === 'link' ? (count === 1 ? 'link' : 'links') : kindWord(word, count)}`)
    .join(', ');
}

function ReceiptRowView({
  row,
  depth,
  ledger,
  onOpenEntity,
}: {
  row: ReceiptRow;
  depth: number;
  ledger: ChatLedger;
  onOpenEntity?: ((id: EntityId) => void) | undefined;
}) {
  const self = useLedgerLabel(row.entityId, ledger);
  const enter = useEnterOnce(row.key + (row.entityId ?? ''));
  const kind = row.session ? 'work_session' : (self.kind ?? row.kind ?? undefined);
  const [verdicts, setVerdicts] = useState<Readonly<Record<string, SessionVerdict | null>>>({});
  const reportVerdict = useMemo(
    () => (id: string, verdict: SessionVerdict | null) =>
      setVerdicts((prev) => (prev[id] === verdict ? prev : { ...prev, [id]: verdict })),
    [],
  );
  const workerLive = Object.values(verdicts).some((v) => v === 'live' || v === 'waiting');
  const nudge = row.sessions.length > 0 ? row.sessions.map((s) => verdicts[s.id] ?? '-').join(',') : null;
  const foldStatus = row.entityId ? (ledger.statusNow.get(row.entityId) ?? null) : null;
  const statusful = kind !== undefined && getKind(kind).panel.statusPill?.source === 'status';
  const status = useStatusNow(statusful && row.mark !== 'failed' ? row.entityId : null, foldStatus, {
    watch: workerLive,
    nudge,
  });

  const preview = row.create?.preview;
  const thumb = preview && kind ? <Thumbnail kind={kind} preview={preview} /> : null;
  const failedOrPending = row.mark === 'failed' || row.mark === 'pending';
  const title = failedOrPending ? row.text ?? MARK[row.mark] : row.session ? null : (self.title ?? row.title ?? kindLabel(kind));
  const line = failedOrPending ? row.reason : (preview?.line ?? null);

  const face = (
    <>
      <span className="tch-rrow__mark" data-mark={row.mark}>{MARK[row.mark]}</span>
      <span className="tch-rrow__icon" aria-hidden data-thumb={thumb ? '' : undefined}>
        {thumb ?? (kind ? <KindIcon kind={kind} size={16} /> : null)}
      </span>
      <span className="tch-rrow__text">
        <span
          className="tch-rrow__title"
          data-placeholder={!failedOrPending && !row.session && self.title === undefined && !row.title ? '' : undefined}
        >
          {row.session ? <SessionRowTitle session={row.session} ledger={ledger} /> : title}
        </span>
        {line ? <span className="tch-rrow__line">{line}</span> : null}
      </span>
    </>
  );

  const meta = metaOf(row, kind, preview, depth);
  return (
    <li
      className="tch-rrow"
      data-testid={row.create ? 'chat-ledger-create' : 'chat-receipt-row'}
      data-mark={row.mark}
      data-kind={kind}
      data-depth={depth > 0 ? depth : undefined}
      data-enter={enter ? '' : undefined}
      style={depth > 0 ? ({ '--tch-rrow-depth': depth } as CSSProperties) : undefined}
      title={row.move ? moveTitle(kind, row.move) : undefined}
    >
      {row.entityId && onOpenEntity ? (
        <button type="button" className="tch-rrow__main" onClick={() => onOpenEntity(row.entityId as EntityId)}>
          {face}
        </button>
      ) : (
        <span className="tch-rrow__main">{face}</span>
      )}
      <span className="tch-rrow__end">
        {meta.length > 0 ? (
          <span className="tch-rrow__meta" data-testid="chat-receipt-meta">
            {meta.map((part, i) => (
              part.relId
                ? <RelFact key={i} id={part.relId} ledger={ledger} lead={part.text} />
                : <span key={i}>{part.text}</span>
            ))}
          </span>
        ) : null}
        {row.sessions.map((session) => (
          <SessionPill key={session.id} session={session} onOpenEntity={onOpenEntity} onVerdict={reportVerdict} />
        ))}
        {row.session ? <SessionState id={row.session.id} /> : null}
        {statusful && status && !row.session ? (
          <span data-testid="chat-receipt-state" data-status={status}>
            <StateMark tone={statusTone(kind, status)}>{capital(statusWord(kind, status))}</StateMark>
          </span>
        ) : null}
      </span>
    </li>
  );
}

/** One fact of a row's meta; `relId` renders as the named entity after `text`. */
interface Fact {
  text: string;
  relId?: string;
}

/**
 * The row's one or two short facts: what an edit changed, how big a content
 * create is, where a create landed when its parent is not a row here (a
 * nested row's indentation already says it; the root is never said), or what
 * a link joined it to.
 */
function metaOf(row: ReceiptRow, kind: string | undefined, preview: LedgerPreview | undefined, depth: number): Fact[] {
  const facts: Fact[] = row.edits.map((what) => ({ text: editFact(what) }));
  if (row.create && depth === 0) {
    if (row.create.parentId) facts.push({ text: 'under ', relId: row.create.parentId });
    else if (row.create.subjectId) facts.push({ text: 'on ', relId: row.create.subjectId });
  }
  if (row.create && kind) {
    const size = sizeFact(kind, preview);
    if (size) facts.push({ text: size });
    else if (!statusPilled(kind)) facts.push({ text: kindWord(kind, 1) });
  }
  if (row.link?.otherId) facts.push({ text: `${linkWord(row.link.type)} `, relId: row.link.otherId });
  else if (row.link && row.mark === 'linked') facts.push({ text: 'linked' });
  return facts;
}

function statusPilled(kind: string): boolean {
  return getKind(kind).panel.statusPill?.source === 'status';
}

function sizeFact(kind: string, preview: LedgerPreview | undefined): string | null {
  if (!preview) return null;
  if (kind === 'doc' && preview.words !== undefined) return `${preview.words.toLocaleString('en-US')} ${preview.words === 1 ? 'word' : 'words'}`;
  if (kind === 'artifact') return preview.files !== undefined ? `${preview.files} ${preview.files === 1 ? 'file' : 'files'}` : 'artifact';
  if (kind === 'drawing') {
    const parts = [
      preview.shapes ? `${preview.shapes} ${preview.shapes === 1 ? 'shape' : 'shapes'}` : null,
      preview.connectors ? `${preview.connectors} ${preview.connectors === 1 ? 'connector' : 'connectors'}` : null,
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(', ') : 'drawing';
  }
  return null;
}

/** What was changed, as something that happened: `acceptance criteria` → `criteria ticked`. */
function editFact(what: string): string {
  if (what === 'acceptance criteria') return 'criteria ticked';
  if (what === 'pull request') return 'pull request linked';
  if (what === 'commit') return 'commit linked';
  return what;
}

function linkWord(type: string): string {
  return type.replace(/_/g, ' ');
}

function moveTitle(kind: string | undefined, move: { from: string | null; to: string }): string {
  const state = (value: string) => `“${capital(statusWord(kind, value))}”`;
  return move.from !== null ? `From ${state(move.from)} to ${state(move.to)}` : `Now ${state(move.to)}`;
}

/** What an entry stands at is a quiet word; only what holds the work up has a colour. */
function statusTone(kind: string | undefined, status: string): StateTone {
  return kind && getKind(kind).panel.statusPill?.tones?.[status] === 'block' ? 'trouble' : 'quiet';
}

/** "under Containers program". While the name is not known there is nothing to say: "under Entry" tells nobody anything. */
function RelFact({ id, ledger, lead }: { id: string; ledger: ChatLedger; lead: string }) {
  const { kind, title } = useLedgerLabel(id, ledger);
  return title ? <span>{lead}<Named kind={kind} title={title} /></span> : null;
}

const Named = ({ kind, title }: { kind: string | undefined; title: string }) => (
  <span className="tch-rrow__rel">
    {kind ? <span className="tch-rrow__relmark" aria-hidden><KindIcon kind={kind} size={14} /></span> : null}
    {title}
  </span>
);

/* ── sessions ────────────────────────────────────────────────────────────── */

/** An agent whose task has no row here: "Agent on Opus 5.5, for Graph seeds". */
function SessionRowTitle({ session, ledger }: { session: LedgerCreate; ledger: ChatLedger }) {
  const agent = agentWords(useModelLabel(session.model));
  const { kind, title } = useLedgerLabel(session.subjectId, ledger);
  return title ? <>{agent}, for <Named kind={kind} title={title} /></> : <>{agent}</>;
}

const agentWords = (model: string | undefined): string => (model ? `Agent on ${model}` : 'Agent');

/** The words and colours an agent's state has on every screen (`domain/words.ts`); what broke is red. */
const VERDICTS: Record<SessionVerdict, { word: string; tone: StateTone }> = {
  live: AGENT_STATE_WORDS.working,
  waiting: AGENT_STATE_WORDS['needs-you'],
  completed: AGENT_STATE_WORDS.done,
  stopped: AGENT_STATE_WORDS.unfinished,
  crashed: { ...AGENT_STATE_WORDS.unfinished, tone: 'trouble' },
  ended: { word: WORDS.ended, tone: 'quiet' },
};

const AgentState = ({ verdict }: { verdict: SessionVerdict }) => (
  <span data-testid="chat-ledger-session-status" data-tone={verdict}>
    <StateMark tone={VERDICTS[verdict].tone}>{VERDICTS[verdict].word}</StateMark>
  </span>
);

function SessionState({ id }: { id: string }) {
  const verdict = useSessionVerdict(id);
  return verdict ? <AgentState verdict={verdict} /> : null;
}

/**
 * "Agent on Opus 5.5, Working": an agent started for the row's task. It is a control
 * of its own: it opens the agent, where the row opens the task. It reports its
 * verdict up so that the task's state is read again while the agent works.
 */
function SessionPill({
  session,
  onOpenEntity,
  onVerdict,
}: {
  session: LedgerCreate;
  onOpenEntity?: ((id: EntityId) => void) | undefined;
  onVerdict: (id: string, verdict: SessionVerdict | null) => void;
}) {
  const verdict = useSessionVerdict(session.id);
  useEffect(() => onVerdict(session.id, verdict), [onVerdict, session.id, verdict]);
  const model = useModelLabel(session.model);
  const body = (
    <>
      <span className="tch-rpill__icon" aria-hidden>
        <KindIcon kind="work_session" size={14} />
      </span>
      <span className="tch-rpill__name">{agentWords(model)}</span>
      {verdict ? <AgentState verdict={verdict} /> : null}
    </>
  );
  const label = session.title ?? agentWords(model);
  return onOpenEntity ? (
    <button
      type="button"
      className="tch-rpill"
      data-testid="chat-receipt-session"
      data-tone={verdict ?? undefined}
      title={label}
      onClick={() => onOpenEntity(session.id as EntityId)}
    >
      {body}
    </button>
  ) : (
    <span className="tch-rpill" data-testid="chat-receipt-session" data-tone={verdict ?? undefined} title={label}>
      {body}
    </span>
  );
}

/* ── thumbnails ──────────────────────────────────────────────────────────── */

/**
 * 44×32 and drawn from the create's own args, so it is there on first paint
 * and costs no read: a doc's first lines as text bars, a drawing's shapes,
 * an artifact's frame. A kind with nothing to draw keeps its glyph.
 */
function Thumbnail({ kind, preview }: { kind: string; preview: LedgerPreview }) {
  if (kind === 'doc' && preview.outline && preview.outline.length > 0) {
    return (
      <span className="tch-rthumb" data-kind="doc" data-testid="chat-receipt-thumb">
        {preview.outline.map((line, i) => (
          <span
            key={i}
            className="tch-rthumb__bar"
            data-heading={line.heading ? '' : undefined}
            style={{ width: `${Math.round(line.width * 100)}%` }}
          />
        ))}
      </span>
    );
  }
  if (kind === 'drawing' && preview.boxes && preview.boxes.length > 0) {
    return (
      <span className="tch-rthumb" data-kind="drawing" data-testid="chat-receipt-thumb">
        <DrawingSvg boxes={preview.boxes} />
      </span>
    );
  }
  if (kind === 'artifact') {
    return (
      <span className="tch-rthumb" data-kind="artifact" data-testid="chat-receipt-thumb">
        <span className="tch-rthumb__chrome" />
        <span className="tch-rthumb__block" />
        <span className="tch-rthumb__block" data-wide="" />
      </span>
    );
  }
  return null;
}

function DrawingSvg({ boxes }: { boxes: NonNullable<LedgerPreview['boxes']> }) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x, b.x + b.w);
    minY = Math.min(minY, b.y, b.y + b.h);
    maxX = Math.max(maxX, b.x, b.x + b.w);
    maxY = Math.max(maxY, b.y, b.y + b.h);
  }
  const pad = Math.max(maxX - minX, maxY - minY, 1) * 0.08;
  const view = `${minX - pad} ${minY - pad} ${maxX - minX + pad * 2 || 1} ${maxY - minY + pad * 2 || 1}`;
  return (
    <svg viewBox={view} preserveAspectRatio="xMidYMid meet" width="100%" height="100%" aria-hidden>
      {boxes.map((b, i) =>
        b.type === 'arrow' || b.type === 'line' ? (
          <line key={i} x1={b.x} y1={b.y} x2={b.x + b.w} y2={b.y + b.h} className="tch-rthumb__line" vectorEffect="non-scaling-stroke" />
        ) : b.type === 'ellipse' ? (
          <ellipse key={i} cx={b.x + b.w / 2} cy={b.y + b.h / 2} rx={Math.abs(b.w) / 2} ry={Math.abs(b.h) / 2} className="tch-rthumb__shape" vectorEffect="non-scaling-stroke" />
        ) : (
          <rect key={i} x={Math.min(b.x, b.x + b.w)} y={Math.min(b.y, b.y + b.h)} width={Math.abs(b.w)} height={Math.abs(b.h)} rx={Math.abs(b.w) * 0.08} className="tch-rthumb__shape" vectorEffect="non-scaling-stroke" />
        ),
      )}
    </svg>
  );
}

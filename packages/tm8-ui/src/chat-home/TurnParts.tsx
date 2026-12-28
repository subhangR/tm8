import { Fragment, memo, useId, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import type { EntityId } from '@tm8/contract';
import { Markdown, MARKDOWN_COMPONENTS, type MarkdownComponents } from '../kit';
import { EntityChip, type ChatEntityResolver } from './EntityChip';
import { ExplanationToolCard } from './ExplanationToolCard';
import { LedgerTree } from './ledger-tree';
import { buildChatLedger, foldChatLedger, kindWord, readCountPairs, type ChatLedger } from './ledger';
import { isEntityIdLike } from './payload-walk';
import { buildTurnReceipt, type TurnReceipt as TurnReceiptModel } from './turn-receipt';
import { TurnReceipt } from './TurnReceipt';
import { projectTurnParts } from './turn-model';
import {
  buildStepLines,
  buildStepViews,
  foldFailures,
  isStepTool,
  segmentTurn,
  summarizeRun,
  type RunItem,
  type StepView,
} from './turn-step-lines';
import { toolStepState, turnEndSeq, type ToolStepPart, type ToolStepState } from './turn-steps';
import { StepErrorLine, TurnSteps } from './TurnSteps';
import { EditDiffCards } from './EditDiffCards';
import { ComposerIcon } from './composer/ComposerIcons';
import { modelName } from '../domain/model-catalog';
import { CHAT_WORDS } from './words';
import type { ChatTurn, ChatTurnPart, ChatUsage } from './types';

export interface TurnPartsProps {
  parts: readonly ChatTurnPart[];
  /** Opens the entity detail panel; absent renders ledger lines as inert text. */
  onOpenEntity?: ((id: EntityId) => void) | undefined;
  /** Lazily resolves title/kind for bare-id references. */
  resolveEntity?: ChatEntityResolver | undefined;
  /** Ids that must never surface — this thread's own messages. */
  suppressEntityIds?: ReadonlySet<string> | undefined;
  /** Resolves authenticated tm8 file bytes for an inline asset preview. */
  assetHref?: ((fileEntityId: EntityId) => string | null) | undefined;
  /**
   * The whole thread's fold, when the host has one. Cross-turn memory lives
   * here: a transition's `from` side read three turns ago, a create indented
   * under a parent created last turn. Absent (a lone message row, a test), the
   * turn folds itself — same rules, thread memory honestly missing.
   */
  ledger?: ChatLedger | undefined;
  /** Which of the ledger's turns this is. Required to mean anything with
   *  `ledger`; ignored without it. */
  turnMessageId?: EntityId | undefined;
  /**
   * A HOST's one-line note under a tool call — Craft names the blueprint
   * nodes a patching call changed. Called for plain tool calls only; null ⇒
   * nothing extra. Never a box and never the payload (the no-tool-boxes law):
   * the host renders a sentence, not the call.
   */
  toolNote?: ((call: ToolNoteInput) => ReactNode) | undefined;
  /**
   * The HOST knows this turn is over — the thread is not streaming, or a newer
   * turn exists. Absent, the turn ends at its own last `done`/`error` part.
   * Either way a call still `running` in an ended turn reads as STOPPED: an
   * interrupted or dead runtime never writes a terminal record for the calls
   * it abandoned, and a pulse on a call that will never finish is a lie.
   */
  settled?: boolean | undefined;
  /** Words of the provider that the server names as such: not printed as if the agent had said them. */
  notTheAgent?: string | undefined;
}

/** What a host's `toolNote` sees of one call. `state` is what the reader
 *  sees (`toolStepState`): a call whose result landed is never `running`, and
 *  a call its turn abandoned is `stopped`. */
export interface ToolNoteInput {
  name: string;
  args: unknown;
  result?: unknown;
  state: ToolStepState;
}

/** Fallback identity for a turn folding itself outside any thread. */
const SOLO_TURN_ID = 'solo-turn' as EntityId;

export function TurnParts({
  parts,
  onOpenEntity,
  resolveEntity,
  suppressEntityIds,
  assetHref,
  ledger,
  turnMessageId,
  toolNote,
  settled = false,
  notTheAgent,
}: TurnPartsProps) {
  const projected = useMemo(() => projectTurnParts(parts), [parts]);
  /**
   * THE LEDGER, NOT THE CALLS. A turn says what happened to the graph, never
   * which tools it called (design ruling 1; graph-seeds R8):
   *
   *   Read 3 tasks, 4 docs, 5 memories          ← ONE quiet counted line per turn
   *   ┌ + ☐ Task 1        [Worker ● live] working ← ONE receipt per run, one row
   *   └ → ☐ Task 2   criteria ticked · ● done     per entity (proposal 01a14a8d)
   *
   * Everything comes from the ledger fold (`ledger.ts`) — the same model the
   * sticky panel and the graph stage project — so the transcript can never
   * disagree with them. No tool name, no box, no payload ever renders
   * (`no-tool-boxes.test.tsx` pins all three bans).
   */
  const threadLedger = useMemo(() => {
    if (ledger) return ledger;
    const solo: ChatTurn = {
      messageId: SOLO_TURN_ID,
      role: 'assistant',
      author: null,
      createdAt: '',
      body: '',
      parts: [...parts],
    };
    return buildChatLedger([solo]);
  }, [ledger, parts]);
  const ownId = ledger ? turnMessageId : SOLO_TURN_ID;
  const turnLedger = useMemo(
    () => threadLedger.turns.find((t) => t.messageId === ownId),
    [threadLedger, ownId],
  );

  /* The read line anchors at the FIRST plain call, exactly where the chip row
     anchored: it fills in live, in place, as results land. */
  const plainTools = useMemo(() => projected.filter(isStepTool), [projected]);
  const readAnchorSeq = plainTools[0]?.seq ?? null;
  const readPairs = useMemo(
    () => (turnLedger ? readCountPairs(turnLedger.reads) : []),
    [turnLedger],
  );

  /* A host's note is its own sentence for its call — Craft's names the
     blueprint nodes a patch changed — so the receipt's generic edit steps
     aside for any edit a host already narrated, rather than saying it twice. */
  const narratedSeqs = useMemo(() => {
    const seqs = new Set<number>();
    if (!toolNote) return seqs;
    for (const edit of turnLedger?.edits ?? []) {
      const call = plainTools.find((tool) => tool.seq === edit.seq);
      if (call && toolNote({ name: call.name, args: call.args, result: call.result, state: call.state }) != null) {
        seqs.add(edit.seq);
      }
    }
    return seqs;
  }, [turnLedger, toolNote, plainTools]);

  /**
   * THE STEP LIST (advisor D7/D8/D15). Every plain call is a STEP with a
   * reader-visible state, and each run of steps between two pieces of content
   * draws one quiet block: a running step pulses from its first `running`
   * part, before any result; a failed one is ✕; completed reads fold into
   * counted lines. A write the run's receipt draws is not a line: its row is
   * its step. The turn is live until its last part is a `done`/`error` or the
   * host says it is over.
   */
  const endSeq = useMemo(() => turnEndSeq(parts), [parts]);
  const lastSeq = useMemo(() => parts.reduce((max, part) => Math.max(max, part.seq), -1), [parts]);
  const turnLive = !settled && !(endSeq >= 0 && endSeq === lastSeq);
  const views = useMemo(
    () => buildStepViews(plainTools, { settled, endSeq, labels: threadLedger.labels }),
    [plainTools, settled, endSeq, threadLedger],
  );
  const segments = useMemo(() => segmentTurn(projected), [projected]);
  /* One usage card per turn. A done frame's usage and a replayed usage part
     can both survive a reconnect's reconcile under different seqs; the turn
     had one usage, so it draws one — the latest. */
  const lastUsageSeq = useMemo(() => {
    let last: number | null = null;
    for (const part of projected) if (part.kind === 'usage') last = part.seq;
    return last;
  }, [projected]);

  /** One receipt per run, folded from the run's slice of the turn ledger. */
  const receipts = useMemo(() => {
    const out = new Map<string, TurnReceiptModel>();
    for (const segment of segments) {
      if (segment.kind !== 'run') continue;
      const steps = segment.items.flatMap((item) => (item.kind === 'step' ? [item.part] : []));
      out.set(
        segment.key,
        buildTurnReceipt({ steps, views, turn: turnLedger, labels: threadLedger.labels, skipEdits: narratedSeqs }),
      );
    }
    return out;
  }, [segments, views, turnLedger, threadLedger, narratedSeqs]);
  const receiptSeqs = useMemo(() => {
    const retried = new Set<number>();
    const drawn = new Set<number>();
    for (const receipt of receipts.values()) {
      for (const seq of receipt.retried) retried.add(seq);
      for (const seq of receipt.seqs) drawn.add(seq);
    }
    return { retried, drawn };
  }, [receipts]);

  /** The quiet lines ONE call carries outside the receipt: the turn's read
   *  sentence, at its first plain call, and a host's note under its call. */
  const ledgerLines = (part: ToolStepPart, view: StepView | undefined) => {
    const readsHere = part.seq === readAnchorSeq && readPairs.length > 0;
    const note = toolNote?.({
      name: part.name,
      args: part.args,
      result: part.result,
      state: view?.state ?? part.state,
    }) ?? null;
    if (!readsHere && note == null) return null;
    return (
      <div className="tch-ledger" key={part.seq}>
        {readsHere && turnLedger ? (
          <ReadLine
            pairs={readPairs}
            ledger={threadLedger}
            turnMessageId={turnLedger.messageId}
            onOpenEntity={onOpenEntity}
            resolveEntity={resolveEntity}
          />
        ) : null}
        {note}
      </div>
    );
  };

  /**
   * THE TURN'S ONE FOLD (tool-call rules R2–R7, doc 01a0ddb5, signed off by
   * Subhang). Every run of the turn answers to ONE header on its first run:
   * - null ⇒ follow the turn: while it is live only the CURRENT run is open
   *   (R4), and once it ends every run folds into the header (R2);
   * - a press opens every run's list, or folds them all (R3).
   * Failures never fold away: each keeps its errline at its run (R5 signed
   * off as "never recovered", R6 folds identical ones, R7 holds by
   * construction) and counts in the header's `· N failed`. A refused WRITE
   * is its receipt's red row instead, and one a later call fixed is only
   * `· N retried`.
   */
  const [turnOpen, setTurnOpen] = useState<boolean | null>(null);
  const runKeys = useMemo(
    () => segments.flatMap((segment) => (segment.kind === 'run' ? [segment.key] : [])),
    [segments],
  );
  const lastSegment = segments[segments.length - 1];
  const currentRunKey = turnLive && lastSegment?.kind === 'run' ? lastSegment.key : null;
  /* The head counts every step and names what no line above it has named: the reads
     have a line of their own, like the writes in the receipt. */
  const turnSummary = useMemo(() => {
    const drawn = new Set(receiptSeqs.drawn);
    if (readPairs.length > 0) for (const view of views.values()) if (view.words.category === 'graph-read') drawn.add(view.seq);
    return summarizeRun(
      segments.flatMap((segment) => (segment.kind === 'run' ? segment.items : [])),
      views,
      { retried: receiptSeqs.retried, drawn },
    );
  }, [segments, views, receiptSeqs, readPairs]);
  // A turn whose only run is the one it is in reads as open; a press folds it.
  const turnExpanded = turnOpen ?? (currentRunKey !== null && runKeys.length === 1);
  const runOpen = (key: string): boolean => turnOpen ?? key === currentRunKey;

  /* The prose's id chips read the host through ONE stable ref: a text block
     must not re-render (and remount its links) on every streaming delta just
     because the fold's labels moved on. */
  const proseChips = useRef<ProseChipHost>({});
  proseChips.current = { onOpenEntity, resolveEntity, suppressEntityIds, labels: threadLedger.labels };

  const renderRun = (key: string, items: readonly RunItem[]) => {
    const steps = items.flatMap((item) => (item.kind === 'step' ? [item.part] : []));
    const receipt = receipts.get(key);
    const drawn = receipt?.seqs;
    const failed = steps.flatMap((part) => {
      const view = views.get(part.seq);
      return view?.state === 'error' && !drawn?.has(part.seq) ? [view] : [];
    });
    /* The run's outcomes first — its read line and host notes, then ONE
       receipt for every write, then any other failure (D13, folded per R6) —
       and the step block last, so the live step is the last thing on screen. */
    return (
      <Fragment key={key}>
        {steps.map((part) => ledgerLines(part, views.get(part.seq)))}
        {receipt && receipt.rows.length > 0 ? (
          <TurnReceipt receipt={receipt} ledger={threadLedger} onOpenEntity={onOpenEntity} />
        ) : null}
        <EditDiffCards steps={steps} settled={(part) => views.get(part.seq)?.state === 'completed'} />
        {foldFailures(failed).map((group) => (
          <StepErrorLine key={`err:${group.first.seq}`} view={group.first} count={group.count} retried={group.retried} />
        ))}
        <TurnSteps
          lines={buildStepLines(items, views, drawn)}
          head={
            key === runKeys[0]
              ? { summary: turnSummary, expanded: turnExpanded, onToggle: () => setTurnOpen(!turnExpanded) }
              : undefined
          }
          open={runOpen(key)}
          live={turnLive}
        />
      </Fragment>
    );
  };

  return (
    <div className="tch-parts">
      {segments.map((segment) => {
        if (segment.kind === 'run') return renderRun(segment.key, segment.items);
        const part = segment.part;
        if (part.kind === 'thinking') {
          return (
            <details className="tch-thinking" key={part.seq}>
              <summary>Thinking</summary>
              {/* pre-wrap, not markdown: reasoning is quoted verbatim, and its
                  line breaks are the only structure it reliably has. */}
              <p className="tch-thinking__text">{part.text}</p>
            </details>
          );
        }
        if (part.kind === 'text') {
          if (notTheAgent !== undefined && part.text.trim() === notTheAgent.trim()) return null;
          return (
            <TurnText
              key={part.seq}
              source={part.text}
              chips={proseChips}
              assetHref={assetHref}
            />
          );
        }
        if (part.kind === 'tool') {
          // Only the `explain_*` presentations reach here (`isStepTool`).
          // Their card reads the state the reader must see: a result that
          // landed is not pending, and a call its turn abandoned is not
          // "Preparing…" forever.
          const seen = toolStepState(part, settled || part.seq < endSeq);
          const state = seen === 'stopped' ? 'error' : seen;
          return (
            <ExplanationToolCard
              key={`${part.toolCallId}:${part.seq}`}
              part={state === part.state ? part : { ...part, state }}
              onOpenEntity={onOpenEntity}
              resolveEntity={resolveEntity}
              suppressEntityIds={suppressEntityIds}
              assetHref={assetHref}
            />
          );
        }
        if (part.kind === 'usage') {
          return part.seq === lastUsageSeq ? <UsageCard key={part.seq} usage={part.usage} /> : null;
        }
        // How an answer ended is said once, under it (`TurnEnd`).
        return null;
      })}
    </div>
  );
}

/**
 * A text part, memoised on its source. A streaming turn re-renders on every
 * delta, and `Markdown` hands react-markdown a fresh `a` component on every
 * render — so an UNmemoised text block remounted every link it contained on
 * every delta: a hovered link lost hover, a selection spanning one collapsed,
 * focus on one was dropped. Settled text must not move while the turn streams
 * below it.
 */
const TurnText = memo(function TurnText({
  source,
  chips,
  assetHref,
}: {
  source: string;
  chips: MutableRefObject<ProseChipHost>;
  assetHref: TurnPartsProps['assetHref'];
}) {
  const components = useMemo(() => proseChipComponents(chips), [chips]);
  return <Markdown source={source} className="tch-answer" testId="chat-turn-text" components={components}
    {...(assetHref ? { fileHref: assetHref } : {})} />;
});

/** What a prose chip needs from the host, read at render time. */
interface ProseChipHost {
  onOpenEntity?: ((id: EntityId) => void) | undefined;
  resolveEntity?: ChatEntityResolver | undefined;
  /** This thread's own message ids — never chipped. */
  suppressEntityIds?: ReadonlySet<string> | undefined;
  /** What the fold already knows of an id, so a chip is titled on first paint. */
  labels?: ChatLedger['labels'] | undefined;
}

/**
 * AN ENTITY ID IN THE PROSE IS AN ENTITY CHIP. Agents paste the id of what
 * they made in a code span — `01a14a83-…` — beside a title they already
 * restated; the chip names it (resolving a late title), opens it, and turns a
 * raw UUID into the one thing a reader can use. Only a code span that is
 * EXACTLY an id: a fence, or code that merely contains one, stays code. This
 * thread's own message ids stay code too (`suppressEntityIds`).
 */
function proseChipComponents(chips: MutableRefObject<ProseChipHost>): MarkdownComponents {
  const fallback = MARKDOWN_COMPONENTS.code as (props: Record<string, unknown>) => ReactNode;
  return {
    code(props) {
      const text = String(props.children ?? '').trim();
      const { onOpenEntity, resolveEntity, suppressEntityIds, labels } = chips.current;
      if (!props.className && isEntityIdLike(text) && !suppressEntityIds?.has(text)) {
        const known = labels?.get(text);
        return (
          <EntityChip
            refInfo={{ id: text as EntityId, ...(known?.kind ? { kind: known.kind } : {}), ...(known?.title ? { title: known.title } : {}) }}
            resolve={resolveEntity}
            onOpen={onOpenEntity}
          />
        );
      }
      return fallback(props as Record<string, unknown>);
    },
  };
}

/**
 * `Read 3 tasks, 4 docs, 5 memories` — the whole surviving trace of every
 * plain read in the turn, and the door to it: activating the line expands,
 * in place, the list of THIS turn's reads (`LedgerTree`).
 *
 * A BUTTON now, where S3 shipped a span, by the same honesty rule read
 * forwards: the expansion is the press's destination, and it exists on every
 * host — including one that cannot open entities, where the tree's rows fall
 * to spans and the view stays view-only. Collapse state lives HERE, one line
 * one toggle, so no turn's expansion can leak into another's. Not a
 * `<details>`: that shape is banned with the payload dumps it used to carry
 * (no-tool-boxes.test.tsx), and the ban stays honest by never being resembled.
 */
function ReadLine({
  pairs,
  ledger,
  turnMessageId,
  onOpenEntity,
  resolveEntity,
}: {
  pairs: readonly { kind: string; count: number }[];
  ledger: ChatLedger;
  turnMessageId: string;
  onOpenEntity?: ((id: EntityId) => void) | undefined;
  resolveEntity?: ChatEntityResolver | undefined;
}) {
  const [open, setOpen] = useState(false);
  const regionId = useId();
  const sentence = pairs
    .map(({ kind, count }) => `${count} ${kindWord(kind, count)}`)
    .join(', ');
  return (
    <>
      <button
        type="button"
        className="tch-ledger__reads"
        data-testid="chat-ledger-reads"
        aria-expanded={open}
        aria-controls={open ? regionId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        Read {sentence}
        <ComposerIcon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
      </button>
      {open ? (
        <div id={regionId} className="tch-ledger__readtree" data-testid="chat-ledger-readtree">
          <LedgerTree
            model={ledger}
            turnMessageId={turnMessageId}
            onOpenEntity={onOpenEntity}
            resolveEntity={resolveEntity}
          />
        </div>
      ) : null}
    </>
  );
}

/**
 * One turn's usage, each count under its own name. These are the TURN's
 * figures — the step in the runtime's running totals, not the totals — and
 * they are the provider's categories: Claude bills a cached prefix as cache
 * read, not as input, so "input + output" alone would read a 40k-token turn
 * as 15 tokens. An absent count is left out, never shown as 0.
 */
function UsageCard({ usage }: { usage: ChatUsage }) {
  const [expanded, setExpanded] = useState(false);
  const counts = usageCounts(usage);
  const model = usage.model ? modelName(usage.model) : null;
  return (
    <div className="tch-usage" data-testid="chat-usage-card">
      <button type="button" className="tch-textbtn" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{CHAT_WORDS.usage}</button>
      {expanded ? (
        <dl className="tch-usage__list">
          {model ? <UsageRow label={CHAT_WORDS.model} value={model} /> : null}
          {counts.map(([label, value]) => <UsageRow key={label} label={label} value={value.toLocaleString('en')} />)}
          {usage.total_cost_usd !== undefined ? <UsageRow label={CHAT_WORDS.cost} value={formatCost(usage.total_cost_usd)} /> : null}
        </dl>
      ) : null}
    </div>
  );
}

const UsageRow = ({ label, value }: { label: string; value: string }) => <div><dt>{label}</dt><dd>{value}</dd></div>;

function usageCounts(usage: ChatUsage): Array<[string, number]> {
  const counts: Array<[string, number | undefined]> = [
    [CHAT_WORDS.tokensRead, usage.input_tokens],
    [CHAT_WORDS.tokensFromCache, usage.cache_read_tokens],
    [CHAT_WORDS.tokensIntoCache, usage.cache_creation_tokens],
    [CHAT_WORDS.tokensWritten, usage.output_tokens],
  ];
  return counts.filter((entry): entry is [string, number] => entry[1] !== undefined);
}

function formatCost(cost: number): string {
  if (cost === 0) return '$0.00';
  return `$${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)}`;
}

/** The same chips for a message a person wrote: what they took from the space stands there by name. */
export function useProseChips(host: ProseChipHost): MarkdownComponents {
  const chips = useRef<ProseChipHost>(host);
  chips.current = host;
  return useMemo(() => proseChipComponents(chips), []);
}

export { foldChatLedger };

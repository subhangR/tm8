import { forwardRef, useId, useState, type ReactNode } from 'react';
import type { JevCost, ModelTier, RankedEntity, RankedEntityHeader, RelevanceLevel } from '@tm8/contract';

import { agentTool, EFFORT_LABELS } from '../domain/launch';
import { Button, Timestamp } from '../kit';

import { BudgetMeter, formatBytes } from './BudgetMeter';
import { SOURCE_WORDS } from './format';
import { JevCostLine } from './JevCostLine';
import { JevGroupStatus } from './JevGroupStatus';
import {
  JEV_ENTITY_GROUPS,
  JEV_UNAVAILABLE_COPY,
  type JevApplyReport,
  type JevApplyTarget,
  type JevEntityGroup,
  type JevEntityGroupView,
  type JevGroupState,
  type JevRow,
  type JevSuggestions,
} from './useJevSuggestions';

/**
 * What the panel and the entry point read from `useJevSuggestions` — a Pick,
 * so a test can hand-build one and the hook's value is always assignable.
 */
export type JevPanelSource = Pick<JevSuggestions,
  | 'groups' | 'state' | 'run' | 'askRefusal' | 'ask' | 'retry'
  | 'contextIndex' | 'entity' | 'toggle' | 'tickRefusal'
  | 'teammatePick' | 'teammateRefusal' | 'modelRefusal' | 'modelMatches' | 'replaced' | 'reapply'
  | 'applied' | 'applyGroup' | 'applyTeammate' | 'applyModel' | 'applyAll' | 'undo' | 'undoAll'>;

const TARGET_WORD: Record<JevApplyTarget, string> = {
  model: 'Model',
  teammate: 'Teammate',
  memories: 'Memories',
  skills: 'Skills',
  references: 'References',
};
/** Who wrote the lines that say what an entry is for. */
const HEADER_SOURCE_WORDS: Record<RankedEntityHeader['source'], string> = {
  authored: 'described by hand',
  native: 'described by its own file',
  derived: 'described by tm8',
};
/** How well an entry fits the work. */
const LEVEL_WORDS: Record<RelevanceLevel, string> = {
  critical: 'Needed',
  useful: 'Useful',
  background: 'Background',
  irrelevant: 'Not about this',
};
/** The four steps of Jev's ladder (`TIER_LADDER`, packages/jev/src/model.ts), as the answer to "Why this model?". */
const TIER_WORDS: Record<ModelTier, string> = {
  economy: 'Simple work: a small, quick model is enough.',
  standard: 'Everyday work: the usual model is enough.',
  premium: 'Demanding work, or work that others depend on: it needs a strong model.',
  frontier: 'The hardest work, or very much to read: it needs the strongest model.',
};

/** `Useful, 2.1 of 3` */
function levelText(item: RankedEntity): string {
  return `${LEVEL_WORDS[item.level]}, ${item.score.toFixed(1)} of 3`;
}

/**
 * Why a row is not ticked, in words. Jev's own fill says below-floor or
 * over-budget; a row Jev DID suggest that is now unticked was the person's
 * untick, and says that instead. A default left out is the loud case: without
 * this line it would vanish from the launch without anyone noticing.
 */
export function untickedWhy(item: RankedEntity, value: { floor: number | null; budget?: number | null }): string {
  const lead = item.default ? 'There by default, left out now. ' : '';
  if (item.reason === 'below-floor') {
    const floor = value.floor === null ? '' : `, and ${value.floor.toFixed(1)} is needed`;
    return `${lead}It has too little to do with this work: ${item.score.toFixed(1)}${floor}.`;
  }
  if (item.reason === 'over-budget') {
    const budget = value.budget ?? null;
    return `${lead}No room was left${budget === null ? '' : `: the ${formatBytes(budget)} for this part were full`}.`;
  }
  return item.suggested ? `${lead}You took it out.` : `${lead}Jev did not suggest it.`;
}

/**
 * Apply, or — once applied — Undo, plus "Apply again" when Jev's answer or ticks
 * moved on since. A REPLACED entry (the person's own later pick took its
 * place) says so, offers it again, and has no Undo: the launch already left it.
 */
function ApplyControl({ target, applied, current = true, replaced = null, refusal, onApply, onUndo, onReapply }: {
  target: JevApplyTarget;
  applied: boolean;
  /** False when the applied entry predates the current answer or ticks. */
  current?: boolean;
  /** Why the launch no longer carries the applied entry; null while it does. */
  replaced?: string | null;
  refusal: string | null;
  onApply(): void;
  onUndo(): void;
  onReapply?(): void;
}) {
  const name = TARGET_WORD[target];
  const apply = (word: string) => (
    <Button data-testid={`jev-apply-${target}`} aria-label={`${word}: ${name}`} refused={refusal} onClick={onApply}>{word}</Button>
  );
  if (!applied) return apply('Apply');
  if (replaced) {
    return (
      <>
        <span className="jev-part__state" data-testid={`jev-replaced-${target}`}>{replaced}</span>
        <Button data-testid={`jev-reapply-${target}`} aria-label={`Apply again: ${name}`} onClick={onReapply ?? onApply}>Apply again</Button>
      </>
    );
  }
  return (
    <>
      <span className="jev-part__state" data-testid={`jev-applied-${target}`}>{current ? 'Applied' : 'Applied. Jev’s picks changed since.'}</span>
      {current ? null : apply('Apply again')}
      <Button look="quiet" data-testid={`jev-undo-${target}`} aria-label={`Undo: ${name}`} onClick={onUndo}>Undo</Button>
    </>
  );
}

/** One line of the answer: what it is about, what Jev picks, and the button for it. */
function Section({ target, action, more, children }: {
  target: JevApplyTarget;
  action: ReactNode;
  /** What stands one press away. */
  more?: ReactNode;
  children: ReactNode;
}) {
  /* Generated, so two panels on one page never share a heading id. */
  const headingId = `${useId()}-${target}-h`;
  return (
    <section className="jev-part" aria-labelledby={headingId} data-testid={`jev-panel-${target}`}>
      <h3 className="jev-part__name" id={headingId}>{TARGET_WORD[target]}</h3>
      <div className="jev-part__body">{children}</div>
      <div className="jev-part__act">{action}</div>
      {more ? <div className="jev-part__more">{more}</div> : null}
    </section>
  );
}

/** Folded where the panel floats over a page, open where it has a page of its own. */
function More({ folded, label, children }: { folded: boolean; label: string; children: ReactNode }) {
  if (!folded) return <>{children}</>;
  return <details className="jev-more"><summary>{label}</summary>{children}</details>;
}

/** Graph content: header text is plain text, never markup. A summary that only repeats the title says nothing, so it is left out. */
function HeaderText({ item }: { item: RankedEntity }) {
  const text = item.header.summary ?? item.header.whenToUse;
  return text && text.trim() !== item.title.trim() ? <p className="jev-prow__text" data-testid={`jev-header-text-${item.entityId}`}>{text}</p> : null;
}

/** Where an entry comes from, who described it, and how much it adds, in one quiet line. */
function Facts({ item, bytes }: { item: RankedEntity; bytes: boolean }) {
  return (
    <p className="jev-prow__facts">
      {item.default ? 'There by default · ' : ''}{item.sources.map((source) => `${SOURCE_WORDS[source]} · `).join('')}
      <span data-testid={`jev-header-source-${item.entityId}`}>{HEADER_SOURCE_WORDS[item.header.source]}</span>
      {bytes ? ` · ${formatBytes(item.promptBytes)}` : ''}
    </p>
  );
}

function Level({ item }: { item: RankedEntity }) {
  return <span className="jev-prow__level" data-testid={`jev-level-${item.entityId}`}>{levelText(item)}</span>;
}

function EntityRow({ row, view, refusal, onToggle }: {
  row: JevRow;
  view: JevEntityGroupView;
  refusal: string | null;
  onToggle(): void;
}) {
  /* Generated: the same entity can be a row in two panels on one page. */
  const rowId = useId();
  const whyId = `${rowId}-why`;
  const refusalId = `${rowId}-refusal`;
  const describedBy = [row.ticked ? null : whyId, refusal ? refusalId : null].filter(Boolean).join(' ') || undefined;
  return (
    <li className="jev-prow jev-prow--tick" data-testid={`jev-prow-${row.entityId}`}>
      <label className="jev-prow__line">
        <input type="checkbox" checked={row.ticked} onChange={onToggle} aria-describedby={describedBy} />
        <span className="jev-prow__title">{row.title}</span>
        <Level item={row} />
      </label>
      <HeaderText item={row} />
      {row.ticked ? null : (
        <p className={`jev-prow__why ${row.default ? 'jev-prow__why--default' : ''}`} id={whyId} data-testid={`jev-why-${row.entityId}`}>
          {untickedWhy(row, view)}
        </p>
      )}
      {refusal ? <p className="jev-refusal" role="alert" id={refusalId} data-testid={`jev-tick-refusal-${row.entityId}`}>{refusal}</p> : null}
      <Facts item={row} bytes={view.inPrompt} />
    </li>
  );
}

function EntitySection({ group, jev, say, compact }: { compact: boolean; group: JevEntityGroup; jev: JevPanelSource; say(text: string | null): void }) {
  const view = jev.entity[group];
  const state = view.state;
  if (state.status !== 'ok') {
    return <Section target={group} action={null}><JevGroupStatus group={group} state={state} onRetry={jev.retry} /></Section>;
  }
  const { considered, total } = state.value;
  const rows = view.rows.length;
  const room = (
    <>
      <BudgetMeter
        group={group}
        compact
        usedBytes={view.usedBytes}
        budget={view.budget}
        count={view.ticked.length}
        contextIndex={view.contextIndex ?? jev.contextIndex}
      />
      {view.budgetSource === 'override' ? <p className="jev-part__note">You set how much room this part has.</p> : null}
      {considered < total ? (
        <p className="jev-part__note" data-testid={`jev-panel-${group}-considered`}>Jev looked at {considered} of {total}.</p>
      ) : null}
    </>
  );
  return (
    <Section
      target={group}
      action={(
        <ApplyControl
          target={group}
          applied={view.applied !== null}
          current={view.appliedIsCurrent}
          replaced={view.replaced}
          refusal={view.applyRefusal}
          onApply={() => say(jev.applyGroup(group))}
          onUndo={() => say(jev.undo(group))}
          onReapply={() => say(jev.reapply(group))}
        />
      )}
      more={rows === 0 ? room : (
        <More folded={compact} label={rows === 1 ? 'Look at it' : `Look at all ${String(rows)}`}>
          <ul className="jev-rows">
            {view.rows.map((row) => (
              <EntityRow
                key={row.entityId}
                row={row}
                view={view}
                refusal={jev.tickRefusal?.group === group && jev.tickRefusal.id === row.entityId ? jev.tickRefusal.reason : null}
                onToggle={() => { jev.toggle(group, row.entityId); }}
              />
            ))}
          </ul>
          {room}
        </More>
      )}
    >
      <p className="jev-part__value">{rows === 0 ? 'Jev found nothing here.' : view.ticked.length === 0 ? 'None picked' : `${String(view.ticked.length)} picked`}</p>
      {view.overBudget ? <p className="jev-part__note">More than there is room for. What fits least may be cut short.</p> : null}
    </Section>
  );
}

function titleOf(jev: JevPanelSource, id: string): string {
  for (const group of JEV_ENTITY_GROUPS) {
    const hit = jev.entity[group].rows.find((row) => row.entityId === id);
    if (hit) return hit.title;
  }
  const teammates = jev.groups.teammates;
  if (teammates.status === 'ok') {
    const hit = teammates.value.items.find((item) => item.entityId === id);
    if (hit) return hit.title;
  }
  return 'an entry Jev no longer names';
}

interface LedgerLineView { target: JevApplyTarget; at: number; what: string }

/** The ledger as lines, oldest first. */
export function ledgerLines(jev: JevPanelSource, modelLabel: string): LedgerLineView[] {
  const lines: LedgerLineView[] = [];
  /** What was applied, and what became of it since. */
  const said = (what: string, since: string | null) => (since ? `${what}. ${since}` : what);
  const { model, teammate } = jev.applied;
  if (model) {
    const effort = model.value.reasoningEffort;
    lines.push({ target: 'model', at: model.at, what: said(effort ? modelText(modelLabel, effort) : modelLabel, jev.replaced.model) });
  }
  if (teammate) {
    lines.push({ target: 'teammate', at: teammate.at, what: said(titleOf(jev, teammate.teamMemberId), jev.replaced.teammate) });
  }
  for (const group of JEV_ENTITY_GROUPS) {
    const entry = jev.applied[group];
    if (!entry) continue;
    /* Only what the launch still carries: a hand edit since takes a change
       back out, and the line says so rather than list it. */
    const { carried, replaced } = jev.entity[group];
    const parts: string[] = [];
    if (carried.added.length > 0) parts.push(`added ${carried.added.map((id) => titleOf(jev, id)).join(', ')}`);
    if (carried.removed.length > 0) parts.push(`took out ${carried.removed.map((id) => titleOf(jev, id)).join(', ')}`);
    const what = parts.length > 0 ? parts.join('; ') : replaced ? 'nothing of it is left' : 'changed nothing';
    lines.push({ target: group, at: entry.at, what: said(what, replaced) });
  }
  return lines.sort((a, b) => a.at - b.at);
}

const modelText = (label: string, effort: keyof typeof EFFORT_LABELS): string => `${label}, effort ${EFFORT_LABELS[effort].toLowerCase()}`;

/**
 * What Apply all did not apply, one line per REASON: a teammate change skips
 * all three groups for the same reason, and saying it three times buries it.
 */
export function applyAllNotice(report: JevApplyReport): string | null {
  const byReason = new Map<string, JevApplyTarget[]>();
  for (const [target, why] of Object.entries(report.skipped) as [JevApplyTarget, string][]) {
    byReason.set(why, [...(byReason.get(why) ?? []), target]);
  }
  if (byReason.size === 0) return null;
  const lines = [...byReason].map(([why, targets]) => `${targets.map((t) => TARGET_WORD[t]).join(', ')}: ${why}`);
  return `Applied ${String(report.applied.length)}. Not applied: ${lines.join(' · ')}`;
}

/** What each part of the answer cost, and all of it together: one press away, at the end of the panel. */
function Costs({ jev }: { jev: JevPanelSource }) {
  if (!jev.run || jev.run.calls === 0) return null;
  const parts = ([['Model', jev.groups.model], ['Teammate', jev.groups.teammates],
    ...JEV_ENTITY_GROUPS.map((group) => [TARGET_WORD[group], jev.groups[group]])] as [string, JevGroupState<unknown>][])
    .flatMap(([name, state]): [string, JevCost][] => (state.status === 'ok' || (state.status === 'failed' && state.cost.calls > 0) ? [[name, state.cost]] : []));
  return (
    <details className="jev-more jev-costs">
      <summary>What asking cost</summary>
      <dl>
        {parts.map(([name, cost]) => <div key={name}><dt>{name}</dt><dd><JevCostLine cost={cost} /></dd></div>)}
        <div><dt>Together</dt><dd><JevCostLine run={jev.run} /></dd></div>
      </dl>
    </details>
  );
}

/**
 * JEV PANEL — every recommendation in one view (Subhang's I9b note): Model,
 * Teammate, Memories, Skills and References, each one line with its own Apply
 * and Undo, Apply all on top, and what was applied so far at the bottom, built
 * from the hook's applied ledger. Nothing here changes the launch except a click
 * on Apply, and every Apply can be undone. A refused action says why, in words.
 *
 * Header text, titles and summaries are graph content and render as plain
 * text. Every unticked row says why it is unticked.
 */
export const JevPanel = forwardRef<HTMLHeadingElement, {
  jev: JevPanelSource;
  /** The catalog's words for the suggested model. */
  modelLabel: string;
  onClose?(): void;
  id?: string;
  /** What the note under the heading says. Default: that nothing changes by itself. */
  note?: string;
  /** A surface's own recommendation rows (the new chat's mode), above Model. */
  extra?: ReactNode;
  compact?: boolean;
}>(function JevPanel({ jev, modelLabel, onClose, id, note, extra, compact = false }, headingRef) {
  /* The last refusal an action returned — Undo teammate with nobody to go
     back to, Apply all's skipped groups — said here instead of swallowed. */
  const [notice, setNotice] = useState<string | null>(null);
  const model = jev.groups.model;
  const teammates = jev.groups.teammates;
  const top = jev.teammatePick;
  const anyAnswer = (['model', 'teammates', 'memories', 'skills', 'references'] as const)
    .some((group) => jev.groups[group].status === 'ok');
  const lines = ledgerLines(jev, modelLabel);
  const titleId = useId();
  const ledgerId = useId();

  const applyAll = () => {
    const report = jev.applyAll();
    setNotice(applyAllNotice(report));
  };

  return (
    <div className="jev-panel" id={id} data-testid="jev-panel" role="region" aria-labelledby={titleId}>
      <div className="jev-panel__head">
        <h2 className="jev-panel__title" id={titleId} ref={headingRef} tabIndex={-1}>What Jev suggests</h2>
        {lines.length > 0 ? (
          <Button look="quiet" data-testid="jev-undo-all" onClick={() => { jev.undoAll(); setNotice(null); }}>Undo all</Button>
        ) : null}
        <Button
          look="primary"
          data-testid="jev-apply-all"
          refused={anyAnswer ? null : 'Jev has not answered yet.'}
          title="Each one can be undone."
          onClick={applyAll}
        >
          Apply all
        </Button>
        {onClose ? <Button look="quiet" data-testid="jev-panel-close" onClick={onClose}>Close</Button> : null}
      </div>
      <p className="jev-panel__note">{note ?? 'Nothing changes until you apply it.'}</p>
      {notice ? <p className="jev-status" role="status" data-testid="jev-panel-notice">{notice}</p> : null}
      {jev.state === 'stale' ? (
        <p className="jev-status" role="status" data-testid="jev-panel-stale">
          You changed something since Jev looked.
          <Button data-testid="jev-panel-ask-again" onClick={() => jev.ask()}>Ask again</Button>
        </p>
      ) : null}

      {/* No key is one fact, not five: one line stands where the parts would be. */}
      {jev.state === 'unavailable' ? <p className="jev-status">{JEV_UNAVAILABLE_COPY}</p> : (
        <>
          {extra}

          <Section
            target="model"
            action={model.status === 'ok' ? (
              <ApplyControl
                target="model"
                applied={Boolean(jev.applied.model)}
                replaced={jev.replaced.model}
                refusal={jev.modelRefusal ?? (jev.modelMatches ? 'This model and effort are set already.' : null)}
                onApply={() => setNotice(jev.applyModel())}
                onUndo={() => setNotice(jev.undo('model'))}
                onReapply={() => setNotice(jev.reapply('model'))}
              />
            ) : null}
            more={model.status === 'ok' ? (
              <More folded={compact} label="Why this model?">
                <p className="jev-part__note">{TIER_WORDS[model.value.tier]}{agentTool(model.value.agentTool) ? ` It runs on ${agentTool(model.value.agentTool)!.label}.` : ''}</p>
                {/* Jev's own reckoning, as it wrote it. */}
                {model.value.reasons.length > 0 ? <ul className="jev-reasons">{model.value.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul> : null}
              </More>
            ) : null}
          >
            {model.status !== 'ok' ? <JevGroupStatus group="model" state={model} onRetry={jev.retry} /> : (
              <>
                <p className="jev-part__value" data-testid="jev-panel-model-value">{modelText(modelLabel, model.value.effort)}</p>
                {jev.modelRefusal ? <p className="jev-refusal" data-testid="jev-panel-model-refusal">{jev.modelRefusal}</p> : null}
              </>
            )}
          </Section>

          <Section
            target="teammate"
            action={teammates.status === 'ok' ? (
              <ApplyControl
                target="teammate"
                applied={Boolean(jev.applied.teammate)}
                replaced={jev.replaced.teammate}
                refusal={jev.teammateRefusal}
                onApply={() => setNotice(jev.applyTeammate())}
                onUndo={() => setNotice(jev.undo('teammate'))}
                onReapply={() => setNotice(jev.reapply('teammate'))}
              />
            ) : null}
            more={teammates.status === 'ok' && teammates.value.items.length > 0 ? (
              <More folded={compact} label="Everybody Jev looked at">
                <ol className="jev-rows">
                  {[...teammates.value.items].sort((a, b) => b.score - a.score).map((item) => (
                    <li key={item.entityId} className="jev-prow" data-testid={`jev-prow-${item.entityId}`}>
                      <span className="jev-prow__line">
                        <span className="jev-prow__title">{item.title}</span>
                        <Level item={item} />
                      </span>
                      <HeaderText item={item} />
                      {item.suggested ? null : (
                        <p className="jev-prow__why" data-testid={`jev-why-${item.entityId}`}>
                          {untickedWhy(item, { floor: teammates.value.floor })}
                        </p>
                      )}
                      <Facts item={item} bytes={false} />
                    </li>
                  ))}
                </ol>
              </More>
            ) : null}
          >
            {teammates.status !== 'ok' ? <JevGroupStatus group="teammates" state={teammates} onRetry={jev.retry} /> : (
              <>
                {teammates.value.noFit ? <p className="jev-part__value" data-testid="jev-panel-nofit">Nobody fits this work well.</p> : null}
                {top ? <p className="jev-part__value">{top.title}</p> : null}
              </>
            )}
          </Section>

          {JEV_ENTITY_GROUPS.map((group) => <EntitySection compact={compact} key={group} group={group} jev={jev} say={setNotice} />)}
        </>
      )}

      {lines.length === 0 ? (
        compact ? null : <p className="jev-status" data-testid="jev-ledger-empty">Nothing is applied yet.</p>
      ) : (
        <section className="jev-ledger" aria-labelledby={ledgerId} data-testid="jev-ledger">
          <h3 className="jev-part__name" id={ledgerId}>Applied so far</h3>
          <ul>
            {lines.map((line) => (
              <li key={line.target} className="jev-ledger__line" data-testid={`jev-ledger-${line.target}`}>
                <span className="jev-ledger__what">{TARGET_WORD[line.target]}: {line.what}</span>
                <Timestamp className="jev-cost" at={line.at} />
                {((line.target === 'model' || line.target === 'teammate') ? jev.replaced[line.target] : jev.entity[line.target].replaced) ? null : (
                  <Button
                    look="quiet"
                    data-testid={`jev-ledger-undo-${line.target}`}
                    aria-label={`Undo: ${TARGET_WORD[line.target]}`}
                    onClick={() => setNotice(jev.undo(line.target))}
                  >
                    Undo
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <Costs jev={jev} />
    </div>
  );
});

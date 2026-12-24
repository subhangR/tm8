/**
 * WORK V2: THE WORK PANE. One nested tree, with the way to add to it on top.
 *
 * The tree is never regrouped by state. A lens narrows it and keeps every
 * ancestor of a match. A row says its status in a word beside its colour, and
 * takes a second line only while it is live or waits on the person.
 */
import { useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { KindIcon } from '../domain';
import { Kbd } from '../kit';
import {
  queueWords,
  visibleRows,
  type QueuePlace,
  type WorkLens,
  type WorkNode,
  type WorkTree,
} from './model';
import type { QuickStart, QuickStarted } from './useQuickStart';

export type WorkPaneTab = 'work' | 'scheduled';

export interface ScheduledRow {
  id: string;
  title: string;
  note: string | null;
}

export interface WorkTreePaneProps {
  tree: WorkTree;
  /** The first page of tasks has not arrived. */
  loading: boolean;
  /** More tasks exist than are loaded. */
  hasMore: boolean;
  onLoadMore(): void;
  lens: WorkLens;
  onLens(next: WorkLens): void;
  toggled: ReadonlyMap<string, boolean>;
  onToggle(key: string, next: boolean): void;
  /** The row whose task or session is open in the centre. */
  openKey: string | null;
  peekKey: string | null;
  onRow(node: WorkNode): void;
  queue: QueuePlace;
  onQueue(taskId: string): void;
  quick: QuickStart;
  quickRef: RefObject<HTMLInputElement | null>;
  /** The task a new one goes under, when the person asked for a subtask. */
  under: { id: string; title: string } | null;
  onClearUnder(): void;
  onQuickStarted(result: QuickStarted): void;
  onAllSettings(): void;
  scheduled: readonly ScheduledRow[];
  onScheduled(id: string): void;
}

const LENSES: readonly { id: Exclude<WorkLens, 'all'>; label: string; tone: string }[] = [
  { id: 'needs_input', label: 'need input', tone: 'wait' },
  { id: 'review', label: 'to review', tone: 'info' },
  { id: 'working', label: 'working', tone: 'run' },
];

function Fold({
  id,
  label,
  count,
  open,
  onOpen,
  children,
}: {
  id: string;
  label: string;
  count: number;
  open: boolean;
  onOpen(next: boolean): void;
  children: ReactNode;
}) {
  if (count === 0) return null;
  return (
    <section className="wv2-fold" data-testid={`wv2-fold-${id}`}>
      <button
        type="button"
        className="wv2-fold__head"
        aria-expanded={open}
        onClick={() => onOpen(!open)}
      >
        <span className="wv2-caret" data-open={open} aria-hidden="true" />
        <span className="wv2-fold__label">{label}</span>
        <span className="wv2-fold__count">{count}</span>
      </button>
      {open ? <div role="tree" aria-label={label}>{children}</div> : null}
    </section>
  );
}

export function WorkTreePane(props: WorkTreePaneProps) {
  const { tree, lens, toggled, quick } = props;
  const [tab, setTab] = useState<WorkPaneTab>('work');
  const [line, setLine] = useState('');
  const [focused, setFocused] = useState(false);
  const [folds, setFolds] = useState<Readonly<Record<string, boolean>>>({ important: true, active: true, resolved: false });

  const submit = (session: boolean) => {
    const text = line;
    if (text.trim() === '' || quick.busy) return;
    void quick.start(text, { parentId: props.under?.id ?? null, session }).then((result) => {
      if (!result) return;
      setLine('');
      props.onQuickStarted(result);
    });
  };

  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submit(!event.shiftKey);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.currentTarget.blur();
    }
  };

  const rowsOf = (roots: readonly WorkNode[]) =>
    visibleRows(roots, lens, toggled).map(({ node, depth, expandable, expanded, context }) => (
      <div
        key={node.key}
        role="treeitem"
        aria-level={depth + 1}
        aria-selected={props.openKey === node.key}
        {...(expandable ? { 'aria-expanded': expanded } : {})}
        className="wv2-row"
        data-type={node.type}
        data-tone={node.tone}
        data-context={context || undefined}
        data-quiet={node.state === 'resolved' || undefined}
        data-open={props.openKey === node.key || undefined}
        data-peek={props.peekKey === node.key || undefined}
        data-testid={`wv2-row-${node.id}`}
        style={{ paddingInlineStart: `calc(var(--pn-space-2) + ${depth} * var(--pn-space-4))` }}
      >
        {expandable ? (
          <button
            type="button"
            className="wv2-row__caret"
            aria-label={expanded ? `Hide what is under ${node.title}` : `Show what is under ${node.title}`}
            onClick={() => props.onToggle(node.key, !expanded)}
          >
            <span className="wv2-caret" data-open={expanded} aria-hidden="true" />
          </button>
        ) : (
          <span className="wv2-row__caret" aria-hidden="true" />
        )}
        <button type="button" className="wv2-row__main" onClick={() => props.onRow(node)}>
          <span className="wv2-row__top">
            <KindIcon kind={node.kind} size={14} className="wv2-row__icon" />
            <span className="wv2-row__title">{node.title}</span>
            {node.word !== '' ? (
              <span className="wv2-row__word">
                {node.type === 'link' ? null : <span className="wv2-dot" aria-hidden="true" />}
                {node.word}
              </span>
            ) : null}
          </span>
          {node.line ? <span className="wv2-row__line">{node.line}</span> : null}
        </button>
      </div>
    ));

  const nothing = tree.important.length + tree.active.length + tree.resolved.length === 0;
  const lensEmpty = lens !== 'all'
    && visibleRows([...tree.important, ...tree.active, ...tree.resolved], lens, toggled).length === 0;

  return (
    <aside className="wv2-work" aria-label="Work" data-testid="wv2-work">
      <div className="wv2-tabs" role="tablist" aria-label="Work lists">
        <button type="button" role="tab" className="wv2-tab" aria-selected={tab === 'work'} onClick={() => setTab('work')}>
          Work
        </button>
        <button
          type="button"
          role="tab"
          className="wv2-tab"
          aria-selected={tab === 'scheduled'}
          onClick={() => setTab('scheduled')}
        >
          Scheduled{props.scheduled.length > 0 ? <span className="wv2-tab__count">{props.scheduled.length}</span> : null}
        </button>
        <span
          className="wv2-tab"
          role="tab"
          aria-selected="false"
          aria-disabled="true"
          title="tm8 does not suggest tasks yet"
        >
          Suggested
        </span>
      </div>

      {tab === 'scheduled' ? (
        <div className="wv2-scroll" role="tabpanel" aria-label="Scheduled">
          {props.scheduled.length === 0 ? (
            <p className="wv2-empty">Nothing is scheduled. A loop you set up in tm8 shows here.</p>
          ) : (
            props.scheduled.map((row) => (
              <button
                type="button"
                key={row.id}
                className="wv2-row wv2-row--flat"
                data-testid={`wv2-scheduled-${row.id}`}
                onClick={() => props.onScheduled(row.id)}
              >
                <span className="wv2-row__top">
                  <span className="wv2-row__title">{row.title}</span>
                  {row.note ? <span className="wv2-row__word">{row.note}</span> : null}
                </span>
              </button>
            ))
          )}
        </div>
      ) : (
        <>
          <div
            className="wv2-quick"
            data-focused={focused || undefined}
            onFocus={() => setFocused(true)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
            }}
          >
            <div className="wv2-quick__field">
              <input
                ref={props.quickRef}
                className="wv2-quick__input"
                type="text"
                value={line}
                placeholder="Add a task. Enter starts a session on it."
                aria-label="Add a task. Enter starts a session on it."
                aria-describedby="wv2-quick-hint"
                data-testid="wv2-quick-input"
                disabled={quick.busy}
                onChange={(event) => {
                  setLine(event.target.value);
                  if (quick.error) quick.clearError();
                }}
                onKeyDown={onKey}
              />
              {line === '' && !focused ? <Kbd>n</Kbd> : null}
            </div>
            {focused || line !== '' || props.under ? (
              <div className="wv2-quick__settings">
                {props.under ? (
                  <span className="wv2-chip">
                    Under {props.under.title}
                    <button type="button" className="wv2-chip__x" aria-label="Add at the top level instead" onClick={props.onClearUnder}>
                      ×
                    </button>
                  </span>
                ) : null}
                <label className="wv2-chip">
                  <span className="wv2-visually-hidden">Teammate</span>
                  <select
                    className="wv2-chip__select"
                    value={quick.teammateId ?? ''}
                    onChange={(event) => quick.pickTeammate(event.target.value === '' ? null : event.target.value)}
                  >
                    <option value="">Pick for me</option>
                    {quick.teammates.map((teammate) => (
                      <option key={teammate.id} value={teammate.id}>{teammate.name}</option>
                    ))}
                  </select>
                </label>
                <label className="wv2-chip">
                  <span className="wv2-visually-hidden">Project</span>
                  <select
                    className="wv2-chip__select"
                    value={quick.workdirId}
                    onChange={(event) => quick.pickWorkdir(event.target.value)}
                  >
                    {quick.workdirs.map((workdir) => (
                      <option key={workdir.id} value={workdir.id} disabled={workdir.disabledReason !== undefined}>
                        {workdir.disabledReason ? `${workdir.name} (${workdir.disabledReason})` : workdir.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label
                  className="wv2-chip"
                  title={quick.worktreeChoosable ? 'Work in its own copy of the project' : 'This place has no project to copy'}
                >
                  <input
                    type="checkbox"
                    checked={quick.worktree && quick.worktreeChoosable}
                    disabled={!quick.worktreeChoosable}
                    onChange={(event) => quick.setWorktree(event.target.checked)}
                  />
                  Worktree
                </label>
                <span className="wv2-chip wv2-chip--fact" title="Permission mode. Change it in all settings.">
                  {quick.permission}
                </span>
                <button type="button" className="wv2-link" onClick={props.onAllSettings}>All settings</button>
              </div>
            ) : null}
            {quick.error ? (
              <p className="wv2-quick__error" role="alert" data-testid="wv2-quick-error">{quick.error}</p>
            ) : quick.refusal && (focused || line !== '') ? (
              <p className="wv2-quick__error" data-testid="wv2-quick-refusal">
                A session cannot start now: {quick.refusal} Shift and Enter still adds the task.
              </p>
            ) : null}
            <p className="wv2-quick__hint" id="wv2-quick-hint" hidden={!focused && line === ''}>
              <Kbd>↵</Kbd> Start session <Kbd>⇧↵</Kbd> Add without starting
            </p>
          </div>

          <div className="wv2-lenses" role="group" aria-label="Show only">
            {LENSES.map((item) => {
              const count = tree.counts[item.id];
              return (
                <button
                  type="button"
                  key={item.id}
                  className="wv2-lens"
                  data-tone={item.tone}
                  aria-pressed={lens === item.id}
                  disabled={count === 0 && lens !== item.id}
                  data-testid={`wv2-lens-${item.id}`}
                  onClick={() => props.onLens(lens === item.id ? 'all' : item.id)}
                >
                  <span className="wv2-dot" aria-hidden="true" />
                  {count} {item.label}
                </button>
              );
            })}
          </div>

          <div className="wv2-queue" data-testid="wv2-queue">
            <span className="wv2-queue__words">{queueWords(props.queue)}</span>
            {props.queue.total > 0 ? (
              <span className="wv2-queue__nav">
                <button
                  type="button"
                  className="wv2-iconbtn"
                  aria-label="Previous that needs you"
                  aria-keyshortcuts="Shift+K"
                  disabled={props.queue.previous === null}
                  onClick={() => props.queue.previous && props.onQueue(props.queue.previous)}
                >
                  ‹
                </button>
                <button
                  type="button"
                  className="wv2-iconbtn"
                  aria-label="Next that needs you"
                  aria-keyshortcuts="Shift+J"
                  disabled={props.queue.next === null}
                  onClick={() => props.queue.next && props.onQueue(props.queue.next)}
                >
                  ›
                </button>
              </span>
            ) : null}
          </div>

          <div className="wv2-scroll" role="tabpanel" aria-label="Work">
            {props.loading ? (
              <p className="wv2-empty" role="status">Loading work…</p>
            ) : nothing ? (
              <p className="wv2-empty" data-testid="wv2-empty">
                No tasks yet. Type one above and press Enter to start a session on it.
              </p>
            ) : lensEmpty ? (
              <p className="wv2-empty">Nothing matches. <button type="button" className="wv2-link" onClick={() => props.onLens('all')}>Show everything</button></p>
            ) : (
              <>
                <Fold
                  id="important"
                  label="Important"
                  count={lens === 'all' ? tree.important.length : visibleRows(tree.important, lens, toggled).length}
                  open={folds.important !== false}
                  onOpen={(next) => setFolds((now) => ({ ...now, important: next }))}
                >
                  {rowsOf(tree.important)}
                </Fold>
                <Fold
                  id="active"
                  label="Active"
                  count={lens === 'all' ? tree.active.length : visibleRows(tree.active, lens, toggled).length}
                  open={folds.active !== false}
                  onOpen={(next) => setFolds((now) => ({ ...now, active: next }))}
                >
                  {rowsOf(tree.active)}
                </Fold>
                {lens === 'all' ? (
                  <Fold
                    id="resolved"
                    label="Resolved"
                    count={tree.resolved.length}
                    open={folds.resolved === true}
                    onOpen={(next) => setFolds((now) => ({ ...now, resolved: next }))}
                  >
                    {rowsOf(tree.resolved)}
                  </Fold>
                ) : null}
                {props.hasMore ? (
                  <button type="button" className="wv2-link wv2-more" onClick={props.onLoadMore}>Load more tasks</button>
                ) : null}
              </>
            )}
          </div>
        </>
      )}
    </aside>
  );
}

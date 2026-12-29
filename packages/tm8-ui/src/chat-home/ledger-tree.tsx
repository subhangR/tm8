/**
 * WHAT AN ANSWER READ, under the line that counts it: each entry by its name, under
 * its nearest entry that is in the list too, in the order they were read.
 *
 * A row is a button only where a press can land: without `onOpenEntity` it is text.
 * No tool is named and no id is shown: an entry whose title is not known yet
 * says its type.
 */
import { useEffect, useMemo, useState } from 'react';
import type { EntityId } from '@tm8/contract';
import { KindIcon } from '../domain/KindIcon';
import { resolveChatEntity, type ChatEntityResolver } from './EntityChip';
import { getKind } from '../domain/registry';
import { typeWords } from '../domain/words';
import { capital, kindWord, type ChatLedger } from './ledger';
import { statusWord } from './ledger-host';
import { CHAT_WORDS } from './words';

/** `model` IS S2's ChatLedger — the committed export, one fold for every
 *  surface. The alias keeps the props' vocabulary. */
export type LedgerTreeModel = ChatLedger;

export interface LedgerTreeProps {
  model: LedgerTreeModel;
  /** The answer whose reads are listed. */
  turnMessageId?: string | undefined;
  /** Absent ⇒ rows are text — never a dead control. */
  onOpenEntity?: ((id: EntityId) => void) | undefined;
  /** Reads the title and the type of an entry the answer named by its id alone. */
  resolveEntity?: ChatEntityResolver | undefined;
}

interface LedgerNode {
  id: string;
  kind: string | undefined;
  title: string | undefined;
  children: LedgerNode[];
}

/** `parentOf` distinguishes "explicitly rootless" (null) from "unknown"
 *  (absent); this widget treats both as "no parent". */
function parentIdOf(model: LedgerTreeModel, id: string): string | undefined {
  return model.parentOf.get(id) ?? undefined;
}

function kindOf(model: LedgerTreeModel, id: string): string | undefined {
  return model.labels.get(id)?.kind ?? model.creates.find((c) => c.id === id)?.kind ?? undefined;
}

function titleOf(model: LedgerTreeModel, id: string): string | undefined {
  return model.labels.get(id)?.title ?? model.creates.find((c) => c.id === id)?.title ?? undefined;
}

/** Forest over the visible set: each node hangs under its nearest visible
 *  ancestor, so filtering a chain's middle never drops its ends. */
function buildForest(model: LedgerTreeModel, ids: readonly string[]): LedgerNode[] {
  const visible = new Set(ids);
  const nodes = new Map<string, LedgerNode>();
  for (const id of ids) {
    nodes.set(id, {
      id,
      kind: kindOf(model, id),
      title: titleOf(model, id),
      children: [],
    });
  }
  const roots: LedgerNode[] = [];
  for (const id of ids) {
    const node = nodes.get(id)!;
    let parent = parentIdOf(model, id);
    for (let hops = 0; parent !== undefined && !visible.has(parent) && hops < 64; hops++) {
      parent = parentIdOf(model, parent);
    }
    if (parent !== undefined && parent !== id && nodes.has(parent)) {
      nodes.get(parent)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

export function LedgerTree({
  model,
  turnMessageId,
  onOpenEntity,
  resolveEntity,
}: LedgerTreeProps) {
  /** The types picked to look at; none picked is all of them. */
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const ids = useMemo(() => model.turns.find((turn) => turn.messageId === turnMessageId)?.reads.ids ?? [], [model, turnMessageId]);

  /* Counts over the scoped set, BEFORE the kind filter — a chip must not
     count its own shadow. Unknown kind buckets as 'entity', never dropped. */
  const kindCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const id of ids) {
      const kind = kindOf(model, id) ?? 'entity';
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
    return counts;
  }, [model, ids]);

  const filtered = useMemo(
    () =>
      selection.size === 0
        ? ids
        : ids.filter((id) => selection.has(kindOf(model, id) ?? 'entity')),
    [model, ids, selection],
  );

  const forest = useMemo(() => buildForest(model, filtered), [model, filtered]);

  if (ids.length === 0) return null;

  const toggleKind = (kind: string): void => {
    const next = new Set(selection);
    if (next.has(kind)) next.delete(kind);
    else next.add(kind);
    setSelection(next);
  };

  return (
    <div className="tch-ledger-tree" data-testid="ledger-tree">
      {kindCounts.size > 1 ? (
        <div className="tch-ledger-tree__kinds" role="group" aria-label={CHAT_WORDS.onlyOneType}>
          {[...kindCounts.entries()].map(([kind, count]) => (
            <button
              key={kind}
              type="button"
              className="tch-ledger-tree__kind"
              data-testid="ledger-kind-chip"
              data-kind={kind}
              aria-pressed={selection.size === 0 ? undefined : selection.has(kind)}
              onClick={() => toggleKind(kind)}
            >
              {`${count} ${kindWord(kind ?? 'entity', count)}`}
            </button>
          ))}
        </div>
      ) : null}
      <ul className="tch-ledger-tree__list" data-testid="ledger-forest">
        {forest.map((node) => (
          <LedgerBranch
            key={node.id}
            node={node}
            model={model}
            onOpenEntity={onOpenEntity}
            resolveEntity={resolveEntity}
          />
        ))}
      </ul>
    </div>
  );
}

function LedgerBranch({
  node,
  model,
  onOpenEntity,
  resolveEntity,
}: {
  node: LedgerNode;
  model: LedgerTreeModel;
  onOpenEntity?: ((id: EntityId) => void) | undefined;
  resolveEntity?: ChatEntityResolver | undefined;
}) {
  return (
    <li className="tch-ledger-tree__branch">
      <LedgerRow
        node={node}
        model={model}
        onOpenEntity={onOpenEntity}
        resolveEntity={resolveEntity}
      />
      {node.children.length > 0 ? (
        <ul className="tch-ledger-tree__list tch-ledger-tree__list--nested">
          {node.children.map((child) => (
            <LedgerBranch
              key={child.id}
              node={child}
              model={model}
              onOpenEntity={onOpenEntity}
              resolveEntity={resolveEntity}
              />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function LedgerRow({
  node,
  model,
  onOpenEntity,
  resolveEntity,
}: {
  node: LedgerNode;
  model: LedgerTreeModel;
  onOpenEntity?: ((id: EntityId) => void) | undefined;
  resolveEntity?: ChatEntityResolver | undefined;
}) {
  /* Same lazy resolution the chips use — and the SAME module cache, so a
     title the tray already fetched costs this tree nothing. */
  const [resolved, setResolved] = useState<{ kind?: string; title?: string } | null>(null);
  const needsResolve = node.title === undefined && resolveEntity !== undefined;
  useEffect(() => {
    if (!needsResolve || resolveEntity === undefined) return;
    let alive = true;
    resolveChatEntity(node.id, resolveEntity).then(
      (ref) => {
        if (alive) setResolved(ref);
      },
      () => {
        /* It could not be read: the row stays, and says its type. */
      },
    );
    return () => {
      alive = false;
    };
  }, [needsResolve, node.id, resolveEntity]);

  const kind = node.kind ?? resolved?.kind;
  const type = kind ? typeWords(getKind(kind)).one : CHAT_WORDS.entry;
  const title = node.title ?? resolved?.title;
  const state = model.statusNow.get(node.id);
  const says = title ? `${type}: ${title}` : type;

  const body = (
    <>
      <span aria-hidden className="tch-ledger-tree__icon">{kind ? <KindIcon kind={kind} size={14} /> : null}</span>
      <span className="tch-ledger-tree__title" data-placeholder={title === undefined || undefined}>{title ?? type}</span>
      {state !== undefined ? <span className="tch-ledger-tree__state">{capital(statusWord(kind, state))}</span> : null}
    </>
  );

  return onOpenEntity ? (
    <button
      type="button"
      className="tch-ledger-tree__row"
      data-testid="ledger-row"
      data-id={node.id}
      title={says}
      onClick={() => onOpenEntity(node.id as EntityId)}
    >
      {body}
    </button>
  ) : (
    <span className="tch-ledger-tree__row" data-testid="ledger-row" data-id={node.id} title={says}>
      {body}
    </span>
  );
}

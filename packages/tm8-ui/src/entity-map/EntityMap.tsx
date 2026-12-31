import { useEffect, useMemo, useRef, useState } from 'react';
import type { EntitySummary } from '@tm8/contract';

import { Avatar, useElementWidth } from '../kit';
import { ancestorsOf, layoutMap, NODE_H } from './layout';
import './entity-map.css';

/**
 * THE MAP — a collection drawn as the graph its own hierarchy already is.
 *
 * It names no kind: the words come from the registry row's `list.map`. Opening
 * a node lights the chain it draws from, which is the question the map is for.
 */
export interface EntityMapProps {
  rows: readonly EntitySummary[];
  /** The first read has not answered, so "none yet" would be a guess. */
  loading: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** "teammate" / "teammates", as the registry spells them. */
  noun: string;
  nouns: string;
  /** "builds on" — the parent link mid-sentence. */
  verb: string;
  /** The line under a title. */
  captionOf?: (row: EntitySummary) => string | null;
  onCreate?: () => void;
  /** The settings open as a sheet over the lower part of the map (the phone). */
  covered?: boolean;
}

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

export function EntityMap(props: EntityMapProps) {
  const { rows, selectedId, onSelect, noun, nouns, verb } = props;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const width = useElementWidth(stageRef);
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());

  const layout = useMemo(() => layoutMap(rows, folded, width), [rows, folded, width]);
  const chain = useMemo(() => {
    if (selectedId === null) return null;
    const byId = new Map(rows.map((row) => [row.id as string, row]));
    return new Set([selectedId, ...ancestorsOf(selectedId, byId).map((row) => row.id as string)]);
  }, [rows, selectedId]);

  const openNode = layout.nodes.find((node) => node.row.id === selectedId);
  /* The settings open over or beside the map, so bring the node they are about
     to where it can still be seen. */
  useEffect(() => {
    if (selectedId === null) return;
    const node = [...(stageRef.current?.querySelectorAll<HTMLElement>('[data-node-id]') ?? [])]
      .find((el) => el.dataset.nodeId === selectedId);
    node?.scrollIntoView?.({ block: props.covered ? 'start' : 'nearest', inline: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    /* Its place too: changing what it builds on moves it. */
  }, [selectedId, openNode?.x, openNode?.y, props.covered]);

  const toggle = (id: string) =>
    setFolded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const stateOf = (id: string) =>
    chain === null ? undefined : id === selectedId ? 'open' : chain.has(id) ? 'source' : 'aside';

  const box = (row: EntitySummary) => (
    <>
      <Avatar actorId={row.id} provenance="agent" label={row.title} size={32} />
      <span className="em-node__text">
        <span className="em-node__name">{row.title}</span>
        {props.captionOf?.(row) ? <span className="em-node__sub">{props.captionOf(row)}</span> : null}
      </span>
    </>
  );

  if (rows.length === 0) {
    return (
      <div className="em-stage" ref={stageRef} data-testid="entity-map">
        <div className="em-empty" role={props.loading ? 'status' : undefined}>
          <p>{props.loading ? `Loading ${nouns}…` : `No ${nouns} yet.`}</p>
          {!props.loading && props.onCreate ? (
            <button type="button" className="em-btn em-btn--main" onClick={props.onCreate}>
              New {noun}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="em-stage" ref={stageRef} data-testid="entity-map" data-open={selectedId !== null || undefined}>
      {layout.nodes.length > 0 ? (
        <div className="em-canvas" style={{ width: layout.width, height: layout.height }}>
          <svg className="em-wires" width={layout.width} height={layout.height} aria-hidden="true">
            {layout.wires.map((wire) => (
              <path
                key={wire.childId}
                d={wire.d}
                data-state={chain === null ? undefined : chain.has(wire.childId) && chain.has(wire.parentId) ? 'source' : 'aside'}
              />
            ))}
          </svg>
          {layout.nodes.map(({ row, x, y, children }) => {
            const isFolded = folded.has(row.id);
            return (
              <div key={row.id}>
                <button
                  type="button"
                  className="em-node"
                  data-node-id={row.id}
                  data-state={stateOf(row.id)}
                  aria-pressed={row.id === selectedId}
                  style={{ left: x, top: y, width: layout.nodeW, height: NODE_H }}
                  onClick={() => onSelect(row.id)}
                >
                  {box(row)}
                </button>
                {children > 0 ? (
                  <button
                    type="button"
                    className="em-fold"
                    style={{ left: x + layout.nodeW - 12, top: y + NODE_H / 2 - 12 }}
                    aria-expanded={!isFolded}
                    aria-label={`${isFolded ? 'Show' : 'Hide'} what ${verb} ${row.title}`}
                    onClick={() => toggle(row.id)}
                  >
                    {isFolded ? `+${children}` : '−'}
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
      {layout.loose.length > 0 ? (
        <section className="em-loose" aria-label={`${nouns} on their own`}>
          <h3>{layout.nodes.length > 0 ? 'On their own' : `No ${noun} ${verb} another yet`}</h3>
          <p>Open one to choose what it {verb}.</p>
          <div className="em-loose__grid">
            {layout.loose.map((row) => (
              <button
                key={row.id}
                type="button"
                className="em-node em-node--loose"
                data-node-id={row.id}
                data-state={stateOf(row.id)}
                aria-pressed={row.id === selectedId}
                onClick={() => onSelect(row.id)}
              >
                {box(row)}
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

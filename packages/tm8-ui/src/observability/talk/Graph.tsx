/**
 * THE CONNECTED GRAPH: every agent that talked, with its name and its model, joined by a line to whoever it talked with. The
 * colour of a line says how it stands between the two: answered, waits for an answer, never arrived. A press on a line or on an
 * agent shows the conversation, which says the word in the same colour, and its line is lit. A press on a group shows its agents,
 * and its square has the colour when somebody in it waits or got nothing.
 */
import { useMemo, useRef, type KeyboardEvent } from 'react';
import type { TalkPair } from '@tm8/contract';
import { useElementWidth } from '../../kit';
import { GAP, LINE_H, NAME_W, SQUARE, boxOf, nameLines, placeAgents, type Spot } from './layout';
import type { GraphNode, GraphOf, Inside } from './nodes';

/** The square of the one in the middle is a little larger. */
const HUB = SQUARE + 3;

/** A line. Between two round the middle it bends, so that it runs neither through the middle nor through a name. */
function run(p: Spot, q: Spot, hub: Spot | undefined): string {
  if (p.hub || q.hub || !hub || Math.abs(p.y - q.y) < 1) return `M${p.x} ${p.y}L${q.x} ${q.y}`;
  const side = Math.sign(p.x - hub.x);
  const my = (p.y + q.y) / 2;
  // On one side of the middle: past the end of the longer name. From side to side: over the middle or under it.
  if (side === Math.sign(q.x - hub.x)) {
    const past = (side > 0 ? Math.min(p.x, q.x) : Math.max(p.x, q.x)) - side * (NAME_W / 2 + 6);
    return `M${p.x} ${p.y}Q${2 * past - (p.x + q.x) / 2} ${my} ${q.x} ${q.y}`;
  }
  return `M${p.x} ${p.y}Q${hub.x} ${my + (my >= hub.y ? 1 : -1) * 74} ${q.x} ${q.y}`;
}

export interface GraphProps {
  graph: GraphOf;
  /** The conversation on screen. */
  lit: TalkPair | undefined;
  onShow(pair: TalkPair): void;
  onInto(place: Inside): void;
}
/** What the colour of a group says. */
const TONES = { wait: ' Somebody in it waits for an answer.', lost: ' Somebody in it got no answer.' } as const;

export function Graph({ graph: { nodes, ties, squaresOf }, lit, onShow, onInto }: GraphProps) {
  const box = useRef<HTMLDivElement>(null);
  const width = Math.floor(useElementWidth(box));
  const words = useMemo(() => new Map(nodes.map((n) => [n.key, nameLines(n.name)])), [nodes]);
  const linesOf = (n: GraphNode): number => words.get(n.key)!.length + (n.under ? 1 : 0);
  // Only who is there and who talks to whom moves anybody. What they say does not.
  const shape = JSON.stringify([width, nodes.map((n) => [n.key, linesOf(n)]), ties.map((t) => [t.a, t.b])]);
  const { spots, height } = useMemo(() => {
    if (width === 0) return { spots: new Map<string, Spot>(), height: 0 };
    const lines = new Map(nodes.map((n) => [n.key, linesOf(n)]));
    return placeAgents(nodes.map((n) => n.key), ties, width, (key) => lines.get(key)!);
    // `shape` is what these are made of.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape]);
  const hubs = [...spots.values()].filter((s) => s.hub);
  const hubOf = (p: Spot): Spot | undefined => hubs.reduce<Spot | undefined>((best, s) => (!best || Math.abs(s.y - p.y) < Math.abs(best.y - p.y) ? s : best), undefined);
  const squares = lit ? squaresOf(lit) : [];
  const shown = ties.find((t) => squares.length === 2 && squares.includes(t.a) && squares.includes(t.b));
  const enter = (act: () => void) => (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } };
  const nameOf = (key: string) => nodes.find((n) => n.key === key)!.name;

  return (
    <div className="tk-graph" ref={box}>
      {width > 0 && (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Who talks to whom">
          {ties.map((tie) => {
            const [p, q] = [spots.get(tie.a), spots.get(tie.b)];
            if (!p || !q) return null;
            const d = run(p, q, hubOf(p)); const show = () => onShow(tie.pair);
            return (
              <g
                key={`${tie.a} ${tie.b}`} className="tk-tie" data-tone={tie.tone} data-lit={tie === shown ? '' : undefined} role="button" tabIndex={0} aria-pressed={tie === shown}
                aria-label={`${nameOf(tie.a)} and ${nameOf(tie.b)}. ${tie.says}`} onClick={show} onKeyDown={enter(show)}
              >
                <path className="tk-tie__line" d={d} />
                <path className="tk-tie__reach" d={d} />
              </g>
            );
          })}
          {nodes.map((node) => {
            const s = spots.get(node.key);
            if (!s) return null;
            const half = s.hub ? HUB : SQUARE; const room = boxOf(s, linesOf(node)); const name = words.get(node.key)!;
            // The first line of its words, over the square or under it.
            const top = s.up ? room.top + LINE_H - 3 : s.y + half + GAP + LINE_H - 3;
            const its = ties.find((t) => t.a === node.key || t.b === node.key);
            const { into, tone } = node; const open = into ? () => onInto(into) : its && (() => onShow(its.pair));
            return (
              <g
                key={node.key} className="tk-node" data-lit={squares.includes(node.key) ? '' : undefined} data-group={into ? '' : undefined} data-tone={tone ?? undefined} onClick={open}
                // The keys reach the conversation of one agent by its line, so they stop here only for a group.
                {...(into ? { role: 'button', tabIndex: 0, 'aria-label': `${node.name}, ${node.under}.${tone ? TONES[tone] : ''} Show them`, onKeyDown: enter(open!) } : { 'aria-hidden': true })}
              >
                <title>{node.name}</title>
                <rect className="tk-node__reach" x={room.left} y={room.top} width={room.right - room.left} height={room.bottom - room.top} />
                {into && <rect className="tk-node__mark" x={s.x - half + 3.5} y={s.y - half - 3.5} width={half * 2} height={half * 2} rx={4.5} />}
                <rect className="tk-node__mark" x={s.x - half} y={s.y - half} width={half * 2} height={half * 2} rx={s.hub ? 6 : 4.5} />
                {name.map((line, i) => <text key={i} className="tk-node__name" x={s.x} y={top + i * LINE_H}>{line}</text>)}
                {node.under && <text className="tk-node__under" x={s.x} y={top + name.length * LINE_H}>{node.under}</text>}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { EntityId } from '@tm8/contract';
import { KindIcon } from '../domain/KindIcon';
import { fileWord } from '../files/MessageAttachments';
import { DeckCover, OpenChatFile, fileTypeLabel } from '../files/OpenChatFile';
import { Mermaid, ZoomableFigure } from '../kit';
import { useMobileSurface } from '../mobile';
import type { ChatEntityResolver } from './EntityChip';
import {
  explanationPresentation,
  explanationToolName,
  type CodePresentation,
  type GraphPresentation,
} from './explanation-tools';
import { capital, kindWord } from './ledger';
import type { ProjectedTurnPart } from './turn-model';
import { CHAT_WORDS, SHOWN_WORDS } from './words';

type ToolPart = Extract<ProjectedTurnPart, { kind: 'tool' }>;

export interface ExplanationToolCardProps {
  part: ToolPart;
  onOpenEntity?: ((id: EntityId) => void) | undefined;
  resolveEntity?: ChatEntityResolver | undefined;
  suppressEntityIds?: ReadonlySet<string> | undefined;
  assetHref?: ((fileEntityId: EntityId) => string | null) | undefined;
}

/**
 * The `explain_*` presentations — content, not tool calls. Returns null for
 * any other tool. The doc / artifact create card that used to live here is
 * retired (advisor D17): a created doc reads as the same thing as a created
 * task, so its outcome is the ledger's create card and its progress is an
 * ordinary step line.
 */
export function ExplanationToolCard(props: ExplanationToolCardProps) {
  const { part } = props;
  const explainName = explanationToolName(part.name);
  if (!explainName) return null;

  const presentation = part.state === 'error' ? null : explanationPresentation(part.name, part.args, part.result);
  return (
    <ExplanationFrame part={part}>
      {presentation?.kind === 'diagram' ? (
        <DiagramCard title={presentation.title} source={presentation.source} caption={presentation.caption} />
      ) : presentation?.kind === 'graph' ? (
        <GraphCard
          graph={presentation}
          onOpenEntity={props.onOpenEntity}
        />
      ) : presentation?.kind === 'code' ? (
        <CodeCard code={presentation} />
      ) : presentation?.kind === 'asset' ? (
        <AssetCard
          asset={presentation}
          href={props.assetHref?.(presentation.fileEntityId as EntityId) ?? null}
          onOpenEntity={props.onOpenEntity}
        />
      ) : (
        <div className="tch-explain__pending" role="status">
          {part.state === 'error'
            ? explainName === 'file_create' ? SHOWN_WORDS.notSaved : SHOWN_WORDS.notPrepared
            : part.state === 'completed' ? SHOWN_WORDS.nothingToShow
            : explainName === 'file_create' ? SHOWN_WORDS.saving
            : explainName === 'explain_code' ? SHOWN_WORDS.readingCode
            : explainName === 'explain_asset' ? SHOWN_WORDS.readingFile
            : SHOWN_WORDS.preparing}
        </div>
      )}
    </ExplanationFrame>
  );
}

/**
 * These cards are CONTENT, not tool calls — a diagram, a code excerpt, a file
 * — so they survive the removal of the tool boxes. What does
 * NOT survive is the tool chrome they wore: an `explain_diagram completed`
 * header and a "Tool details" payload dump. That is exactly what the transcript
 * is now rid of everywhere else, and keeping it here would leave the rule true
 * only where it was easy to keep. Nothing informative went with it — each body
 * already states its own pending and error wording, and `data-state` still
 * carries the state to CSS.
 */
function ExplanationFrame({
  part,
  children,
}: {
  part: ToolPart;
  children: React.ReactNode;
}) {
  return (
    <article className="tch-explain" data-state={part.state} data-testid="chat-explanation-card">
      {children}
    </article>
  );
}

/** One line: its title. What kind of thing it is, the thing itself says; a screen reader hears it. */
function PresentationHeading({ title, kind }: { title: string; kind: string }) {
  return (
    <header className="tch-explain__heading">
      <span className="tch-explain__kind">{kind}</span>
      <h3>{title}</h3>
    </header>
  );
}

/** The height of a drawing's frame; the stylesheet's `.tch-explain__frame`. */
const FRAME_HEIGHT = 320;

/** A drawing: 320 high at most until it is opened, and its text one press away. */
function DiagramCard({ title, source, caption }: { title: string; source: string; caption?: string | undefined }) {
  const [showSource, setShowSource] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const sourceId = useId();
  /** Higher than its frame? A press that would show nothing more is not offered. */
  const frame = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(typeof ResizeObserver === 'undefined');
  useEffect(() => {
    const drawing = frame.current?.firstElementChild;
    if (!drawing || typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(() => setTall(drawing.scrollHeight > FRAME_HEIGHT));
    watch.observe(drawing);
    return () => watch.disconnect();
  }, [source]);
  return (
    <section className="tch-explain__body" data-testid="explain-diagram">
      <div className="tch-explain__head">
        <PresentationHeading title={title} kind={SHOWN_WORDS.diagram} />
        <div className="tch-explain__actions">
          <button type="button" aria-expanded={showSource} aria-controls={showSource ? sourceId : undefined} onClick={() => setShowSource((v) => !v)}>
            {showSource ? SHOWN_WORDS.notAsText : SHOWN_WORDS.asText}
          </button>
          {tall ? (
            <button type="button" className="tch-explain__whole" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
              {expanded ? SHOWN_WORDS.less : SHOWN_WORDS.whole}
            </button>
          ) : null}
        </div>
      </div>
      <div ref={frame} className="tch-explain__frame" data-expanded={expanded ? '' : undefined}>
        <Mermaid source={source} testId="chat-mermaid" />
      </div>
      {caption ? <p className="tch-explain__caption">{caption}</p> : null}
      {showSource ? (
        <pre className="tch-explain__source" id={sourceId}>
          <code>{source}</code>
        </pre>
      ) : null}
    </section>
  );
}

function GraphCard({
  graph,
  onOpenEntity,
}: {
  graph: GraphPresentation;
  onOpenEntity?: ((id: EntityId) => void) | undefined;
}) {
  const markerSeed = useId().replace(/[^a-z0-9_-]/gi, '');
  const layout = useMemo(() => layoutGraph(graph), [graph]);
  const { oneSurface: phone } = useMobileSurface();
  const persistedMarker = `${markerSeed}-persisted`;
  const inferredMarker = `${markerSeed}-inferred`;
  const pendingMarker = `${markerSeed}-pending`;
  /* What it is about stands in the middle: a narrow screen starts there, not at the left edge. */
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    const view = card.current?.querySelector('.kit-zfig__viewport');
    if (view) view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2;
  }, []);
  return (
    <section ref={card} className="tch-explain__body" data-testid="explain-graph">
      <div className="tch-explain__head"><PresentationHeading title={graph.title} kind={SHOWN_WORDS.graph} /></div>
      {/* The same squeeze the mermaid card had, in a different stylesheet: this
          stage scrolls sideways with the svg pinned at a 620px min-width, so a
          twelve-node graph is a scroll strip in a chat lane. It gets the SAME
          shell rather than its own expand button, so there is one keyboard
          contract and one set of controls across every diagram in the product.
          Node presses survive it — `ZoomableFigure` never starts a pan on a
          `role="button"`, and swallows the click a completed pan would emit. */}
      <ZoomableFigure
        className="tch-xgraph__stage"
        label={`${graph.title} graph`}
        testId="explanation-graph-figure"
      >
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          role="img"
          aria-label={SHOWN_WORDS.graphMeans(graph.title, graph.nodes.length, graph.edges.length)}
          data-testid="explanation-graph-svg"
        >
          <defs>
            <marker id={persistedMarker} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
              <path d="M0,0 L7,3.5 L0,7 z" />
            </marker>
            <marker id={inferredMarker} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
              <path d="M0,0 L7,3.5 L0,7 z" />
            </marker>
            <marker id={pendingMarker} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
              <path d="M0,0 L7,3.5 L0,7 z" />
            </marker>
          </defs>
          <g className="tch-xgraph__edges">
            {layout.edges.map((edge, index) => {
              const marker = edge.basis === 'persisted'
                ? persistedMarker
                : edge.basis === 'inferred' ? inferredMarker : pendingMarker;
              return (
                <g key={`${edge.from}:${edge.to}:${index}`} data-basis={edge.basis}>
                  <path d={edge.path} markerEnd={`url(#${marker})`} />
                  <text x={edge.labelX} y={edge.labelY}>{shorten(edge.label, 30)}</text>
                  <title>{SHOWN_WORDS.linkMeans[edge.basis === 'persisted' || edge.basis === 'inferred' ? edge.basis : 'pending'](edge.label)}</title>
                </g>
              );
            })}
          </g>
          <g className="tch-xgraph__nodes">
            {layout.nodes.map((placed) => {
              const interactive = Boolean(placed.entityId && onOpenEntity);
              const open = () => {
                if (placed.entityId) onOpenEntity?.(placed.entityId as EntityId);
              };
              return (
                <g
                  key={placed.id}
                  transform={`translate(${placed.x}, ${placed.y})`}
                  data-entity={placed.entityId ? 'true' : undefined}
                  data-focus={placed.id === graph.focusNodeId ? 'true' : undefined}
                  role={interactive ? 'button' : undefined}
                  tabIndex={interactive ? 0 : undefined}
                  onClick={interactive ? open : undefined}
                  onKeyDown={interactive ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      open();
                    }
                  } : undefined}
                >
                  <rect width={layout.nodeWidth} height={layout.nodeHeight} rx="7" />
                  <text className="tch-xgraph__node-label" x={layout.nodeWidth / 2} y="23">
                    {shorten(placed.label, 20)}
                  </text>
                  <text className="tch-xgraph__node-kind" x={layout.nodeWidth / 2} y="42">{nodeWord(placed)}</text>
                  <title>{placed.description ?? placed.label}</title>
                </g>
              );
            })}
          </g>
        </svg>
      </ZoomableFigure>
      {/* What the lines mean, for the lines that are there. */}
      {phone ? <GraphInWords graph={graph} onOpenEntity={onOpenEntity} /> : <p className="tch-explain__caption">
        {[
          graph.edges.some((edge) => edge.basis === 'persisted') ? SHOWN_WORDS.stored : null,
          graph.edges.some((edge) => edge.basis === 'inferred') ? SHOWN_WORDS.told : null,
          graph.edges.some((edge) => edge.basis !== 'persisted' && edge.basis !== 'inferred') ? SHOWN_WORDS.checking : null,
        ].flatMap((line) => (line ? [`${line}.`] : [])).join(' ')}
      </p>}
      {graph.caption ? <p className="tch-explain__caption">{graph.caption}</p> : null}
    </section>
  );
}

/**
 * The same links in words. The drawing is 760 wide; between the lines of a chat on a phone its outer entries fell off
 * the screen. There it stands behind the one button beside the title, and this in its place (chat-home.css).
 */
function GraphInWords({ graph, onOpenEntity }: { graph: GraphPresentation; onOpenEntity?: ((id: EntityId) => void) | undefined }) {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const linksOf = (id: string) => graph.edges.filter((edge) => edge.from === id && byId.has(edge.to));
  const linked = new Set(graph.edges.flatMap((edge) => [edge.from, edge.to]));
  // What it is about comes first; an entry that others only lead to is named by them.
  const shown = graph.nodes.filter((node) => linksOf(node.id).length > 0 || !linked.has(node.id))
    .sort((a, b) => Number(b.id === graph.focusNodeId) - Number(a.id === graph.focusNodeId));
  const name = ({ label, entityId }: GraphPresentation['nodes'][number]) => (entityId && onOpenEntity
    ? <button type="button" className="tch-textbtn" onClick={() => onOpenEntity(entityId as EntityId)}>{label}</button> : label);
  return (
    <ul className="tch-xwords">
      {shown.map((node) => (
        <li key={node.id}>
          <b>{name(node)}</b>
          {linksOf(node.id).map((edge) => (
            <p key={`${edge.label}:${edge.to}`}>
              {edge.label} {name(byId.get(edge.to)!)}{edge.basis === 'inferred' ? SHOWN_WORDS.saysAgent : edge.basis === 'pending' ? SHOWN_WORDS.isChecked : null}
            </p>
          ))}
        </li>
      ))}
    </ul>
  );
}

/** An entry by its type; what is not an entry is an idea of the agent's. */
const nodeWord = ({ entityId, kind }: PlacedGraphNode): string =>
  (entityId ? (kind ? capital(kindWord(kind, 1)) : CHAT_WORDS.entry) : kind ? capital(kind.replace(/_/g, ' ')) : SHOWN_WORDS.idea);

function CodeCard({ code }: { code: CodePresentation }) {
  const [expanded, setExpanded] = useState(true);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'unavailable'>('idle');
  const lines = code.code.split('\n');
  const copy = () => {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (!clipboard?.writeText) {
      setCopyState('unavailable');
      return;
    }
    void clipboard.writeText(code.code).then(
      () => setCopyState('copied'),
      () => setCopyState('unavailable'),
    );
  };
  return (
    <section className="tch-explain__body tch-code" data-testid="explain-code">
      <div className="tch-code__head">
        <PresentationHeading title={code.title} kind={SHOWN_WORDS.code} />
        <div className="tch-explain__actions">
          <button type="button" onClick={copy}>{copyState === 'idle' ? SHOWN_WORDS.copy : copyState === 'copied' ? SHOWN_WORDS.copied : SHOWN_WORDS.notCopied}</button>
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
            {expanded ? SHOWN_WORDS.hide : SHOWN_WORDS.show}
          </button>
        </div>
      </div>
      {code.path ? (
        <div className="tch-code__path">
          <code>{code.path}</code>
          <span>{SHOWN_WORDS.lines(code.startLine, code.endLine, code.totalLines)}</span>
        </div>
      ) : code.sourceKind !== 'repository' ? <div className="tch-code__path">{SHOWN_WORDS.example}</div> : null}
      {expanded ? (
        <div className="tch-code__scroll">
          <pre aria-label={code.title}>
            <code>
              {lines.map((line, index) => {
                const lineNumber = code.startLine + index;
                const marks = code.highlights.filter((mark) => (
                  lineNumber >= mark.startLine && lineNumber <= mark.endLine
                ));
                const annotation = marks.find((mark) => mark.label && mark.endLine === lineNumber);
                return (
                  <span className="tch-code__row" data-highlight={marks[0]?.tone} key={lineNumber}>
                    <span className="tch-code__line" aria-hidden>{lineNumber}</span>
                    <span className="tch-code__source">{highlightLine(line, code.language)}</span>
                    {annotation?.label ? (
                      <span className="tch-code__annotation" data-tone={annotation.tone}>{annotation.label}</span>
                    ) : null}
                  </span>
                );
              })}
            </code>
          </pre>
        </div>
      ) : null}
    </section>
  );
}

function AssetCard({
  asset,
  href,
  onOpenEntity,
}: {
  asset: Extract<ReturnType<typeof explanationPresentation>, { kind: 'asset' }>;
  href: string | null;
  onOpenEntity?: ((id: EntityId) => void) | undefined;
}) {
  const [failedHref, setFailedHref] = useState<string | null>(null);
  if (!asset) return null;
  const media = href && failedHref !== href ? href : null;
  const image = /^image\//i.test(asset.mimeType) && !/^image\/svg/i.test(asset.mimeType);
  const audio = /^audio\//i.test(asset.mimeType);
  const video = /^video\//i.test(asset.mimeType);
  const showTitle = asset.title !== asset.name;
  const label = fileTypeLabel(asset.mimeType);
  const named = <><b>{asset.name}</b><small>{fileWord(asset.name, asset.mimeType)}, {formatBytes(asset.sizeBytes)}</small></>;
  return (
    <section className="tch-explain__body tch-asset" data-testid="explain-asset">
      {showTitle && <div className="tch-asset__head">
        <PresentationHeading title={asset.title} kind={SHOWN_WORDS.file} />
      </div>}
      {media && image ? <img src={media} alt={asset.alt} loading="lazy" decoding="async" onError={() => setFailedHref(media)} /> : null}
      {media && audio ? <audio src={media} controls preload="none" aria-label={asset.alt} onError={() => setFailedHref(media)} /> : null}
      {media && video ? <video src={media} controls playsInline preload="none" aria-label={asset.alt} onError={() => setFailedHref(media)} /> : null}
      {href && failedHref === href ? <p className="tch-explain__caption" role="status">{SHOWN_WORDS.noPreview}</p> : null}
      {href && label === 'PowerPoint' && <DeckCover key={href} href={href} name={asset.name}
        mime={asset.mimeType.split(';')[0].trim().toLowerCase()} size={asset.sizeBytes} />}
      <div className="tch-asset__file">
        {(!href || label !== 'PowerPoint') && <span aria-hidden><KindIcon kind="file" size={16} /></span>}
        {onOpenEntity ? (
          <button type="button" className="tch-asset__name" title={asset.name} aria-label={SHOWN_WORDS.detailsOf(asset.name)} onClick={() => onOpenEntity(asset.fileEntityId as EntityId)}>{named}</button>
        ) : <div className="tch-asset__name" title={asset.name}>{named}</div>}
        {href && label !== 'PowerPoint' && <OpenChatFile href={href} name={asset.name} mime={asset.mimeType} />}
        {href ? <a href={href} download={asset.name} aria-label={SHOWN_WORDS.downloadNamed(asset.name)}>{SHOWN_WORDS.download}</a> : <small>{SHOWN_WORDS.unreadable}</small>}
      </div>
      {asset.caption ? <p className="tch-explain__caption">{asset.caption}</p> : null}
    </section>
  );
}

type PlacedGraphNode = GraphPresentation['nodes'][number] & { x: number; y: number };
type PlacedGraphEdge = GraphPresentation['edges'][number] & {
  path: string;
  labelX: number;
  labelY: number;
};

function layoutGraph(graph: GraphPresentation) {
  const width = 760;
  const height = graph.nodes.length > 7 ? 430 : 350;
  const nodeWidth = 156;
  const nodeHeight = 54;
  const centerX = width / 2;
  const centerY = height / 2;
  const focus = graph.focusNodeId ? graph.nodes.find((node) => node.id === graph.focusNodeId) : undefined;
  const orbit = focus ? graph.nodes.filter((node) => node.id !== focus.id) : graph.nodes;
  const nodes: PlacedGraphNode[] = [];
  if (focus) nodes.push({ ...focus, x: centerX - nodeWidth / 2, y: centerY - nodeHeight / 2 });
  orbit.forEach((node, index) => {
    const angle = -Math.PI / 2 + (Math.PI * 2 * index) / Math.max(orbit.length, 1);
    const ring = orbit.length > 10 && index % 2 === 1 ? 0.72 : 1;
    const radiusX = (width / 2 - nodeWidth / 2 - 24) * ring;
    const radiusY = (height / 2 - nodeHeight / 2 - 24) * ring;
    nodes.push({
      ...node,
      x: centerX + Math.cos(angle) * radiusX - nodeWidth / 2,
      y: centerY + Math.sin(angle) * radiusY - nodeHeight / 2,
    });
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges: PlacedGraphEdge[] = graph.edges.flatMap((edge) => {
    const source = byId.get(edge.from);
    const target = byId.get(edge.to);
    if (!source || !target) return [];
    const sx = source.x + nodeWidth / 2;
    const sy = source.y + nodeHeight / 2;
    const tx = target.x + nodeWidth / 2;
    const ty = target.y + nodeHeight / 2;
    const self = source.id === target.id;
    return [{
      ...edge,
      path: self
        ? `M ${sx} ${sy - nodeHeight / 2} C ${sx + 70} ${sy - 95}, ${sx - 70} ${sy - 95}, ${sx - 4} ${sy - nodeHeight / 2}`
        : `M ${sx} ${sy} L ${tx} ${ty}`,
      labelX: self ? sx : (sx + tx) / 2,
      labelY: self ? sy - 84 : (sy + ty) / 2 - 7,
    }];
  });
  return { width, height, nodeWidth, nodeHeight, nodes, edges };
}

const KEYWORDS = new Set([
  'as', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'def',
  'else', 'enum', 'export', 'extends', 'false', 'finally', 'fn', 'for', 'from', 'function',
  'if', 'implements', 'import', 'in', 'interface', 'let', 'match', 'new', 'null', 'of',
  'package', 'private', 'protected', 'public', 'return', 'static', 'struct', 'super', 'switch',
  'this', 'throw', 'trait', 'true', 'try', 'type', 'undefined', 'use', 'var', 'while', 'yield',
]);

function highlightLine(line: string, language: string): React.ReactNode {
  if (language === 'text' || language === 'markdown') return line;
  const expression = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/.*$|#.*$|\/\*.*?\*\/|\b(?:\d+(?:\.\d+)?)\b|\b[A-Za-z_$][\w$]*\b)/g;
  const output: React.ReactNode[] = [];
  let cursor = 0;
  for (const match of line.matchAll(expression)) {
    const index = match.index ?? 0;
    if (index > cursor) output.push(line.slice(cursor, index));
    const value = match[0];
    const token = /^['"`]/.test(value)
      ? 'string'
      : /^(?:\/\/|#|\/\*)/.test(value)
        ? 'comment'
        : /^\d/.test(value)
          ? 'number'
          : KEYWORDS.has(value) ? 'keyword' : 'name';
    output.push(<span className={`tch-code__tok--${token}`} key={`${index}:${value}`}>{value}</span>);
    cursor = index + value.length;
  }
  if (cursor < line.length) output.push(line.slice(cursor));
  return output;
}



function shorten(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

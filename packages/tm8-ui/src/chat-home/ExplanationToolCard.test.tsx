// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MobileSurfaceProvider } from '../mobile';
import { TurnParts } from './TurnParts';
import type { ChatTurnPart } from './types';

const SOURCE_ID = '019f0000-0000-7000-8000-000000000101';
const TARGET_ID = '019f0000-0000-7000-8000-000000000102';
const EDGE_ID = '019f0000-0000-7000-8000-000000000103';
const FILE_ID = '019f0000-0000-7000-8000-000000000104';

function toolParts(name: string, args: unknown, result?: unknown): ChatTurnPart[] {
  return [
    { seq: 0, kind: 'tool_call', toolCallId: 'call-1', name, args, state: result ? 'completed' : 'running' },
    ...(result === undefined ? [] : [{
      seq: 1, kind: 'tool_result' as const, toolCallId: 'call-1', content: result,
    }]),
  ];
}

describe('Explain-mode presentation tools', () => {
  it('renders Mermaid as the primary output and keeps raw tool JSON secondary', () => {
    const view = render(<TurnParts parts={toolParts('mcp__tm8__explain_diagram', {
      title: 'Delegation flow',
      source: 'flowchart LR\n  Human --> Agent',
      caption: 'One visible handoff.',
    })} />);

    expect(view.getByTestId('explain-diagram')).toBeTruthy();
    expect(view.getByText('Delegation flow')).toBeTruthy();
    expect(view.getByTestId('chat-mermaid')).toBeTruthy();
    expect(view.getByText('One visible handoff.')).toBeTruthy();
    // The diagram is the content, so the card stays — but it wears no tool
    // chrome any more: no tool name, no raw "Tool details" payload dump.
    expect(view.queryByText('Tool details')).toBeNull();
    expect(view.container.textContent).not.toContain('explain_diagram');
  });

  it('has one line over it: its title, its text and the whole of it one press away, in a capped frame', () => {
    const view = render(<TurnParts parts={toolParts('mcp__tm8__explain_diagram', {
      title: 'How a create reaches the transcript',
      source: 'flowchart LR\n  call --> fold --> row',
    })} />);
    const card = view.getByTestId('explain-diagram');
    // What it is, a screen reader hears; there is no sign to learn and no word in capitals.
    expect(card.querySelector('.tch-explain__kind')!.textContent).toBe('Drawing');
    expect(card.querySelector('details')).toBeNull();
    expect(card.querySelector('.tch-explain__source')).toBeNull();
    const source = view.getByRole('button', { name: 'As text' });
    fireEvent.click(source);
    expect(source.getAttribute('aria-expanded')).toBe('true');
    expect(card.querySelector('.tch-explain__source')!.textContent).toContain('call --> fold --> row');
    const frame = card.querySelector('.tch-explain__frame')!;
    expect(frame.hasAttribute('data-expanded')).toBe(false);
    fireEvent.click(view.getByRole('button', { name: 'Show all of it' }));
    expect(frame.hasAttribute('data-expanded')).toBe(true);
  });

  it('draws verified persisted and inferred graph links differently and opens real entity nodes', () => {
    const open = vi.fn();
    const result = {
      schemaVersion: 'tm8.mcp.result.v1', tool: 'explain_graph', presentation: 'focused_graph',
      title: 'Dependency story', focusNodeId: 'source',
      nodes: [
        { id: 'source', label: 'Source task', entityId: SOURCE_ID, kind: 'task' },
        { id: 'target', label: 'Target task', entityId: TARGET_ID, kind: 'task' },
        { id: 'meaning', label: 'Why it matters' },
      ],
      edges: [
        { from: 'source', to: 'target', label: 'depends on', basis: 'persisted', edgeId: EDGE_ID, relationshipType: 'depends_on' },
        { from: 'target', to: 'meaning', label: 'explains', basis: 'inferred' },
      ],
    };
    const view = render(<TurnParts
      parts={toolParts('explain_graph', result, [{ type: 'text', text: JSON.stringify(result) }])}
      onOpenEntity={open}
    />);

    const svg = view.getByTestId('explanation-graph-svg');
    expect(svg.querySelector(".tch-xgraph__edges g[data-basis='persisted']")).toBeTruthy();
    expect(svg.querySelector(".tch-xgraph__edges g[data-basis='inferred']")).toBeTruthy();
    expect(view.getByText('Solid line: a link in tm8. Dashed line: the agent’s own explanation.')).toBeTruthy();
    // An entry says its type, anything else is an idea: never a word of the database.
    expect([...svg.querySelectorAll('.tch-xgraph__node-kind')].map((node) => node.textContent)).toEqual(['Task', 'Task', 'Idea']);
    fireEvent.click(svg.querySelector(`g[data-entity='true']`)!);
    expect(open).toHaveBeenCalledWith(SOURCE_ID);
  });

  it('says the links in words on a phone, where the drawing would fall off the screen', () => {
    const open = vi.fn();
    const result = {
      schemaVersion: 'tm8.mcp.result.v1', tool: 'explain_graph', presentation: 'focused_graph',
      title: 'What depends on it', focusNodeId: 'space',
      nodes: [
        { id: 'doc', label: 'How people start', entityId: TARGET_ID, kind: 'doc' },
        { id: 'space', label: 'First space', entityId: SOURCE_ID, kind: 'task' },
        { id: 'idea', label: 'Fewer questions' },
        { id: 'alone', label: 'Prices' },
      ],
      edges: [
        { from: 'doc', to: 'space', label: 'describes', basis: 'persisted', edgeId: EDGE_ID, relationshipType: 'relates_to' },
        { from: 'space', to: 'idea', label: 'leads to', basis: 'inferred' },
      ],
    };
    const view = render(
      <MobileSurfaceProvider sheetHost={document.body}>
        <TurnParts parts={toolParts('explain_graph', result, [{ type: 'text', text: JSON.stringify(result) }])} onOpenEntity={open} />
      </MobileSurfaceProvider>,
    );
    const words = view.container.querySelector('.tch-xwords')!;
    // What it is about first; who only is led to is named there; what has no link stands alone.
    expect([...words.querySelectorAll('li')].map((entry) => entry.textContent)).toEqual([
      'First spaceleads to Fewer questions, says the agent', 'How people startdescribes First space', 'Prices',
    ]);
    fireEvent.click(view.getByRole('button', { name: 'How people start' }));
    expect(open).toHaveBeenCalledWith(TARGET_ID);
    // The drawing is still there, for the whole screen; what its lines mean is not said where there are none.
    expect(view.getByTestId('explanation-graph-svg')).toBeTruthy();
    expect(view.queryByText(/Dashed line/)).toBeNull();
  });

  it('never styles an unverified persisted claim as persisted while the tool is running', () => {
    const args = {
      title: 'Pending graph',
      nodes: [
        { id: 'a', label: 'A', entityId: SOURCE_ID },
        { id: 'b', label: 'B', entityId: TARGET_ID },
      ],
      edges: [{ from: 'a', to: 'b', label: 'stored link', basis: 'persisted', edgeId: EDGE_ID, relationshipType: 'relates_to' }],
    };
    const view = render(<TurnParts parts={toolParts('explain_graph', args)} />);
    const svg = view.getByTestId('explanation-graph-svg');
    expect(svg.querySelector(".tch-xgraph__edges g[data-basis='persisted']")).toBeNull();
    expect(svg.querySelector(".tch-xgraph__edges g[data-basis='pending']")).toBeTruthy();
    expect(view.getByText('Dotted line: being checked.')).toBeTruthy();
  });

  it('renders exact code with language, line numbers, syntax colour, annotations and controls', () => {
    const result = {
      schemaVersion: 'tm8.mcp.result.v1', tool: 'explain_code', presentation: 'code',
      sourceKind: 'repository', title: 'Policy branch', path: 'packages/mcp/src/modes.ts',
      language: 'typescript', code: 'const allowed = mode === "explain";\nreturn allowed;',
      startLine: 41, endLine: 42, totalLines: 90,
      highlights: [{ startLine: 41, endLine: 41, label: 'The mode gate.', tone: 'focus' }],
    };
    const view = render(<TurnParts parts={toolParts('explain_code', { path: result.path }, result)} />);

    expect(view.getByTestId('explain-code')).toBeTruthy();
    expect(view.getByText('packages/mcp/src/modes.ts')).toBeTruthy();
    expect(view.getByText('lines 41 to 42 of 90')).toBeTruthy();
    expect(view.getByText('The mode gate.')).toBeTruthy();
    expect(view.container.querySelector('.tch-code__tok--keyword')?.textContent).toBe('const');
    const collapse = view.getByRole('button', { name: 'Hide' });
    fireEvent.click(collapse);
    expect(view.queryByLabelText('Policy branch')).toBeNull();
    expect(view.getByRole('button', { name: 'Show' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('previews safe same-Space file assets; a created doc is a step, not an output card (D17)', () => {
    const asset = {
      schemaVersion: 'tm8.mcp.result.v1', tool: 'explain_asset', presentation: 'asset',
      fileEntityId: FILE_ID, name: 'architecture.png', mimeType: 'image/png', sizeBytes: 4096,
      title: 'Current architecture', alt: 'Architecture nodes', caption: 'Solid arrows are stored.',
    };
    const assetView = render(<TurnParts
      parts={toolParts('explain_asset', { fileEntityId: FILE_ID }, [{ type: 'text', text: JSON.stringify(asset) }])}
      assetHref={(id) => `/v2/files/${id}/download`}
    />);
    expect(assetView.getByAltText('Architecture nodes').getAttribute('src')).toBe(`/v2/files/${FILE_ID}/download`);
    expect(assetView.getByText('Solid arrows are stored.')).toBeTruthy();

    const docView = render(<TurnParts parts={toolParts('doc_create', {
      title: 'Mode guide', body: '# Guide', spaceId: 'space-a',
    }, { id: '019f0000-0000-7000-8000-000000000105', kind: 'doc', title: 'Mode guide' })} />);
    /* The durable-output card is retired: a created doc reads as the same
       thing as a created task — one row of the run's receipt, which IS its
       step (the step list leaves it out). */
    expect(docView.queryByTestId('durable-explanation-output')).toBeNull();
    expect(docView.queryByText('Durable document')).toBeNull();
    expect(docView.getByTestId('chat-ledger-create').textContent).toContain('Mode guide');
    expect(docView.queryByTestId('chat-step-line')).toBeNull();
    expect(docView.container.textContent).not.toContain('doc_create');
  });

  it.each([
    ['video/webm', 'video'], ['audio/mpeg', 'audio'], ['image/png', 'img'], ['application/zip', null],
  ] as const)('renders a created %s through the file route and keeps the download after a preview error', (mimeType, tag) => {
    const result = { tool: 'file_create', name: 'clip', mimeType, fileEntityId: FILE_ID, sizeBytes: 512 };
    const parts = toolParts('mcp__tm8__file_create', {}, [{ type: 'text', text: JSON.stringify(result) }]);
    const view = render(<TurnParts parts={parts} assetHref={id => '/file/' + id} />);
    const card = view.container;
    if (tag) {
      const media = card.querySelector(tag)!;
      expect(media.getAttribute('src')).toBe('/file/' + FILE_ID);
      if (tag === 'img') expect(media.getAttribute('loading')).toBe('lazy');
      else {
        expect(media.hasAttribute('controls')).toBe(true);
        expect(media.getAttribute('preload')).toBe('none');
        if (tag === 'video') expect(media.hasAttribute('playsinline')).toBe(true);
      }
      fireEvent.error(media);
      expect(card.textContent).toContain('No picture of it here. Download the file to open it.');
    }
    expect(card.querySelector('img, video, audio')).toBeNull();
    expect(card.querySelector('a[download="clip"]')?.getAttribute('href')).toBe('/file/' + FILE_ID);
    view.unmount();
  });

  it('never leaves a presentation "Preparing…" after its turn ended without it', () => {
    /* A turn interrupted mid-call writes no terminal record for the call, so
       its stored state stays `running` forever. Before the fix the card said
       "Reading the file" for good; the turn's own `done` ends it. */
    const parts: ChatTurnPart[] = [
      ...toolParts('mcp__tm8__explain_asset', { fileEntityId: FILE_ID }),
      { seq: 5, kind: 'done' },
    ];
    const view = render(<TurnParts parts={parts} />);
    expect(view.queryByText('Reading the file')).toBeNull();
    expect(view.getByText('This could not be shown.')).toBeTruthy();

    // Still live (no done yet): it IS pending, and says so.
    const live = render(<TurnParts parts={toolParts('mcp__tm8__explain_asset', { fileEntityId: FILE_ID })} />);
    expect(live.getByText('Reading the file')).toBeTruthy();
  });
});

it('makes the presentation cover the open action and keeps direct download', () => {
  const result = { tool: 'file_create', name: 'team-overview.pptx', fileEntityId: FILE_ID,
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', sizeBytes: 500 };
  const view = render(<TurnParts parts={toolParts('tm8.file_create', {}, result)} assetHref={() => '/deck'} />);
  expect(view.getByRole('button', { name: 'Open team-overview.pptx' }).textContent).toContain('team overview');
  expect(view.getByRole('link', { name: 'Download team-overview.pptx' }).getAttribute('href')).toBe('/deck');
});

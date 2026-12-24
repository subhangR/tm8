/**
 * THE FULL DESIGN ON ONE PAGE, `/craft/{craft}/design`: the solution, the architecture and the infrastructure one after another,
 * and at the end the approval that covers all three.
 *
 *   The full design   ● Waiting for you
 *   Solution design version 4   Architecture version 6   Infrastructure and cost version 3   Approval 2
 *   Solution design        the text
 *   Architecture           the map, in its four views
 *   Infrastructure and cost        the text
 *   [ Approve the full design … ]
 *
 *  · THE APPROVAL IS THE ONE OF THE OVERVIEW (`CraftApprovalBox`), with the same answer behind it and the same note half
 *    written in it. Here it names the versions that are read above it, and it stands there once all three are on the page.
 *  · It is a page to read. To write, a page is opened in its own tab.
 *  · A page of a kind that has no reading view here (a drawing, an artifact, a file) is said, and opened.
 */
import { useMemo, useRef, type ReactNode } from 'react';
import type { CraftProductState, EntityId } from '@tm8/contract';
import type { Seam } from '../../data/seam';
import { getKind } from '../../domain';
import { Markdown, type MarkdownFileHref } from '../../kit';
import { BlueprintBlock } from '../../panels/bodies/BlueprintBlock';
import { CraftApprovalBox, StateWord } from '../CraftApprovalBox';
import { ArchitectureMap } from '../map';
import { askFor } from '../ProductOverview';
import type { CraftDrafts } from '../approval-drafts';
import type { CraftAnswer, CraftPageRow } from '../craft-source';
import { PageFacts } from './DesignPage';
import { isDesignRole, rolePages, type RolePage } from './role-page';
import { usePages } from './use-pages';
import './design-pages.css';

export interface FullDesignProps {
  seam: Seam;
  product: CraftProductState;
  pages: readonly CraftPageRow[];
  viewerId?: string | undefined;
  drafts?: CraftDrafts | undefined;
  /** Where an image of a page is loaded from. */
  fileHref?: MarkdownFileHref | undefined;
  onAnswer(answer: CraftAnswer): Promise<string | null>;
  onOpenPage(id: EntityId): void;
  onOpenEntity(id: EntityId): void;
  onAsk(text: string): void;
}

const calm = () => (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' as const : 'smooth' as const);

/**
 * A text often opens with its own title as a heading. That is taken away only when it says, letter for letter, what stands
 * above it already: a person approves every word of the page, so a heading that differs in anything is shown.
 */
function withoutItsTitle(text: string, said: readonly string[]): string {
  const opening = /^(?:[ \t]*\r?\n)* {0,3}#[ \t]+([^\r\n]*)/.exec(text);
  return opening && said.includes(opening[1]!.trimEnd()) ? text.slice(opening[0].length) : text;
}

export function FullDesign({ seam, product, pages: rows, viewerId, drafts, fileHref, onAnswer, onOpenPage, onOpenEntity, onAsk }: FullDesignProps) {
  const pages = useMemo(() => rolePages(product).filter(({ info }) => isDesignRole(info.role)), [product]);
  const approval = pages[0]!.approval!;
  const read = usePages(seam, pages);
  /* What the answer is about: the versions of the texts above it. */
  const shown = product.pages.map((page) => ({ ...page, version: page.version === null ? null : read.of(page.entityId as EntityId)?.version ?? page.version }));
  const complete = pages.every((page) => page.version === null || read.of(page.id));

  const root = useRef<HTMLDivElement>(null);
  const goTo = (place: string) => {
    const there = root.current?.querySelector<HTMLElement>(`[data-place="${place}"]`);
    there?.scrollIntoView?.({ block: 'start', behavior: calm() });
    there?.focus({ preventScroll: true });
  };
  const link = (label: string, onClick: () => void) => <button type="button" className="cr-link" onClick={onClick}>{label}</button>;
  /** A title of the page's own. The approval covers it, so it stands beside the name. */
  const titleOf = (page: RolePage): string | null => {
    const title = page.version === null ? undefined : read.of(page.id)?.title;
    return title && title !== page.info.name ? title : null;
  };

  const bodyOf = (page: RolePage): ReactNode => {
    const { info, id, version } = page;
    if (version === null) {
      return (
        <div className="cr-note">
          <p>{id ? 'Nobody has written this page yet.' : 'This craft has no such page yet.'}</p>
          <button type="button" className="dsn-btn" onClick={() => onAsk(askFor(info, !id))}>Ask the chat for it</button>
        </div>
      );
    }
    const detail = read.of(id);
    if (detail === undefined) return <p className="cr-note" role="status">Loading the page…</p>;
    if (detail === null) return <div className="cr-note"><p>This page could not be read.</p><button type="button" className="dsn-btn" onClick={read.again}>Retry</button></div>;
    const content = detail.content as { body?: unknown; graphType?: unknown };
    if (detail.kind === 'graph') {
      return content.graphType === 'architecture'
        ? <ArchitectureMap content={content} onAsk={onAsk} onOpenInfrastructure={() => goTo('infrastructure')} />
        : <BlueprintBlock detail={detail} onOpenEntity={(entity) => onOpenEntity(entity as EntityId)} />;
    }
    if (typeof content.body === 'string') return <div className="cr-read"><Markdown source={withoutItsTitle(content.body, [info.name, detail.title])} className="rd-md" fileHref={fileHref} /></div>;
    return <div className="cr-note"><p>This page is of the kind {getKind(detail.kind).label.toLowerCase()}. It is not shown here.</p><button type="button" className="dsn-btn" onClick={() => onOpenPage(detail.id)}>Open the page</button></div>;
  };

  return (
    <div className="cr-full" ref={root} data-testid="full-design">
      <div className="cr-full__in">
        <header className="cr-head">
          <h1>The full design</h1>
          <StateWord tone={approval.state.tone} word={approval.state.word} />
          <p className="cr-lead">Three pages that you approve together, by version.</p>
          <p className="cr-facts">
            {pages.map((page) => <span key={page.info.role}>{link(page.info.name, () => goTo(page.info.role))} {page.version === null ? 'not written yet' : `version ${read.of(page.id)?.version ?? page.version}`}</span>)}
            <span>{link(`Approval ${approval.n}`, () => goTo('approval'))}</span>
          </p>
        </header>
        {pages.map((page) => (
          <section key={page.info.role} className="cr-part" data-place={page.info.role} tabIndex={-1} aria-label={page.info.name}>
            <header className="cr-head">
              <h2>{page.info.name}</h2>
              <StateWord tone={page.tone} word={page.word} />
              {titleOf(page) ? <span className="cr-head__title">{titleOf(page)}</span> : null}
              <PageFacts page={page} row={rows.find((row) => row.id === page.id)} detail={read.of(page.id)}>
                {page.id ? <span>{link('Open the page', () => onOpenPage(page.id!))}</span> : null}
              </PageFacts>
            </header>
            {bodyOf(page)}
          </section>
        ))}
        <div className="cpo cr-full__ask" data-place="approval" tabIndex={-1}>
          {complete ? (
            <CraftApprovalBox
              drafts={drafts}
              approval={approval}
              pages={shown}
              viewerId={viewerId}
              onAnswer={async (answer) => {
                const refused = await onAnswer(answer);
                /* A page can have changed since it was read here: then this screen has to show what it says now. */
                if (refused) read.again();
                return refused;
              }}
              /* What the answer is about is read on this page. */
              onOpenPage={(id) => goTo(pages.find((page) => page.id === id)!.info.role)}
              onAsk={onAsk}
            />
          ) : <p className="cr-note" role="status">You can answer here once all three pages are on the screen.</p>}
        </div>
      </div>
    </div>
  );
}

/**
 * ONE CRAFT ON A PHONE — `/craft/{craft}[/{page}]`, one surface at a time.
 *
 *  · THE OVERVIEW is the desktop's: a product's path, with its approvals
 *    answered where they stand (`ProductOverview`). It folds to one column by
 *    its own width. A blank craft is its pages, as the rows the phone lists
 *    everything in.
 *  · A PAGE stands in the overview's place, at an address of its own, so Back
 *    leads back. This screen stays under both: what a person has under way on
 *    an approval is there when they return (`useCraft`).
 *  · THE CRAFT'S OWN PAGE, the one every entity has, is the last line: what it is
 *    for, its links and messages, Run, Chat and Edit. On a computer they stand
 *    in the strip beside the craft.
 *  · THE SHELL draws the name and the ‹ around it (`MobileShell`).
 *
 * Making a craft, and adding, moving or removing its pages, is a computer's
 * work: nothing here offers it.
 */
import { useLayoutEffect, useState } from 'react';
import type { EntityId } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { CRAFT_KIND } from '../domain';
import { PhoneLinkRow } from '../mobile-pages';
import { useOpenAfterClose } from '../stores/overlayHistory';
import { HostedEntityColumn } from '../views/hostedEntityColumn';
import { CraftNotReady } from './CraftNotReady';
import { GraphPage } from './GraphPage';
import { PhoneCraftChat, type CraftChatHost } from './PhoneCraftChat';
import { ProductOverview } from './ProductOverview';
import { useCraft } from './useCraft';
import type { CraftPageRow, CraftSource } from './craft-source';
import type { CraftTarget } from './CraftScreen';
import type { CraftPanelHostProps } from './types';
import './craft.css';
import './craft-screen.css';
import './phone-craft.css';

export interface PhoneCraftProps {
  seam: Seam;
  source: CraftSource;
  craftId: EntityId;
  /** The page on the screen. Absent: the overview. */
  pageId?: EntityId | undefined;
  viewerId?: string | undefined;
  /** What the app shows an entity with. */
  panelHost: CraftPanelHostProps;
  chatHost: CraftChatHost;
  onNavigate(target: CraftTarget): void;
  /** Open what is no page of this craft. */
  onOpenEntity(id: EntityId): void;
  /** Open the page this craft has as an entity. */
  onOpenOwnPage(id: EntityId): void;
  /** The name of what is on the screen, for the shell's header; null while it is not known. */
  onTitle(title: string | null): void;
  onNotice?: ((text: string) => void) | undefined;
}

export function PhoneCraft(props: PhoneCraftProps) {
  const { craftId, pageId, onNavigate, onTitle } = props;
  const handle = useCraft(props.source, craftId, pageId ?? null, props.onNotice);
  const page = handle.pages.find((row) => row.id === pageId);
  const title = page ? page.title || 'Untitled' : handle.craft ? handle.craft.title || 'Untitled craft' : null;
  useLayoutEffect(() => onTitle(title), [onTitle, title]);

  /** What the person wants to say in the craft's chat, while the chat is open. */
  const [saying, setSaying] = useState<string | null>(null);
  const openAfterChat = useOpenAfterClose(saying !== null);

  const openPage = (id: EntityId) => onNavigate({ craftId, pageId: id });
  const openEntity = (id: EntityId) => (handle.pages.some((row) => row.id === id) ? openPage(id) : props.onOpenEntity(id));

  /* A page that is itself a craft is that craft's overview, in place. Its pages open at their own address. */
  if (page?.kind === CRAFT_KIND) return <PhoneCraft {...props} key={page.id} craftId={page.id} pageId={undefined} />;

  const shown = () => {
    if (handle.state !== 'ready') return <CraftNotReady state={handle.state} onRetry={handle.retry} onHome={() => onNavigate({})} />;
    if (page) return <PhonePage key={page.id} {...props} page={page} onOpenEntity={openEntity} onAsk={setSaying} />;
    if (pageId) {
      return (
        <div className="crf-empty">
          <p>This page is not in the craft any more.</p>
          <button type="button" className="dsn-btn" onClick={() => onNavigate({ craftId })}>Open the craft</button>
        </div>
      );
    }
    const about = (
      <PhoneLinkRow kind={CRAFT_KIND} title="About this craft" note="Description, links and messages, and an agent or a chat about it" now={Date.now()} onOpen={() => props.onOpenOwnPage(craftId)} />
    );
    const product = handle.craft?.product;
    if (product) {
      return (
        <ProductOverview
          craftId={craftId}
          product={product}
          pages={handle.pages}
          viewerId={props.viewerId}
          drafts={handle.drafts}
          onAnswer={handle.answer}
          onOpenPage={openPage}
          onAsk={setSaying}
          foot={about}
        />
      );
    }
    return (
      <div className="pp">
        {handle.pages.length === 0
          ? <p className="crf-empty">No pages yet. They are made on a computer.</p>
          : <PageRows craftTitle={title} pages={handle.pages} onOpen={openPage} />}
        {about}
      </div>
    );
  };
  return (
    <div className="phc" data-testid="phone-craft">
      {shown()}
      {saying === null ? null : (
        <PhoneCraftChat
          host={props.chatHost}
          seam={props.seam}
          craftId={craftId}
          text={saying}
          onOpenEntity={(id) => {
            openAfterChat(() => openEntity(id));
            setSaying(null);
          }}
          onDismiss={() => setSaying(null)}
        />
      )}
    </div>
  );
}

function PageRows({ craftTitle, pages, onOpen }: { craftTitle: string | null; pages: readonly CraftPageRow[]; onOpen(id: EntityId): void }) {
  const now = Date.now();
  return (
    <ul className="pp-links" aria-label={`Pages of ${craftTitle || 'the craft'}`}>
      {pages.map((page) => (
        <li key={page.id}>
          <PhoneLinkRow kind={page.kind} title={page.title} at={page.activityAt} now={now} onOpen={() => onOpen(page.id)} />
        </li>
      ))}
    </ul>
  );
}

/** One page to be read, as the phone shows that kind of thing. The app has no phone page for a graph, so it is the craft's own. */
function PhonePage({ page, craftId, seam, panelHost, onNavigate, onOpenEntity, onAsk }: PhoneCraftProps & { page: CraftPageRow; onAsk(text: string): void }) {
  const [controls, setControls] = useState<HTMLDivElement | null>(null);
  if (page.kind === 'graph') {
    return (
      <>
        <div className="phc__controls" ref={setControls} />
        <GraphPage seam={seam} graphId={page.id} controlsSlot={controls} onAsk={onAsk} onOpenEntity={onOpenEntity} version={page.version} />
      </>
    );
  }
  return <HostedEntityColumn {...panelHost} entityId={page.id} omitConnectors onOpenEntity={onOpenEntity} onClose={() => onNavigate({ craftId })} />;
}

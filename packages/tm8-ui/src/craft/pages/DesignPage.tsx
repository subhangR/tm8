/**
 * A DESIGN PAGE OF A PRODUCT, IN ITS OWN TAB: the solution, the architecture or the infrastructure. The page itself is drawn as
 * tm8 draws it anywhere, with all it can do. Around it stands what a person needs to judge it:
 *
 *   Solution design   ● Waiting for you
 *   Version 4, last changed 5h ago     Covered by Approval 2
 *   [ the page ]                                              It builds on
 *                                                             Brief                 Version 3, approved
 *                                                             On the architecture map
 *                                                             10 parts and 10 connections. Open the map
 *
 * The architecture has no such column: the map has its own.
 */
import type { ReactNode } from 'react';
import { ARCHITECTURE_WORDS, readArchitecture, type ArchitectureViewId, type CraftProductState, type EntityDetail, type EntityId } from '@tm8/contract';
import type { Seam } from '../../data/seam';
import { Timestamp, useNow } from '../../kit';
import { StateWord } from '../CraftApprovalBox';
import type { CraftPageRow } from '../craft-source';
import { WORDS } from '../map/map-view';
import { rolePages, type DesignRole, type RolePage } from './role-page';
import { usePages } from './use-pages';
import './design-pages.css';

export interface DesignPageProps {
  seam: Seam;
  role: DesignRole;
  product: CraftProductState;
  page: CraftPageRow;
  /** The page as the screen holds it: its version, and when it last changed. */
  detail?: Pick<EntityDetail, 'version' | 'updatedAt'> | undefined;
  onOpenPage(id: EntityId): void;
  /** Opens the architecture page in one of its views. */
  onOpenMap(id: EntityId, view: ArchitectureViewId): void;
  /** Opens the full design. Absent where there is no such page. */
  onOpenDesign?: (() => void) | undefined;
  children: ReactNode;
}

/** The facts of a page in one line. The version is the one on the screen. */
export function PageFacts({ page, row, detail, children }: { page: RolePage; row: CraftPageRow | undefined; detail: Pick<EntityDetail, 'version' | 'updatedAt'> | null | undefined; children?: ReactNode }) {
  /* The shared clock ticks twice a minute. A page that was saved since then changed just now, not "in a moment". */
  const tick = useNow();
  return (
    <p className="cr-facts">
      {page.version === null ? <span>Nothing is written on it yet</span> : (
        <span>Version <strong>{detail?.version ?? page.version}</strong>{detail ? <>, last changed <Timestamp at={detail.updatedAt} now={Math.max(tick, Date.parse(detail.updatedAt))} /></> : null}</span>
      )}
      {page.approved === null ? null : <span>Version <strong>{page.approved}</strong> was approved</span>}
      {row?.running ? <span>An agent is at work on it now</span> : null}
      {children}
    </p>
  );
}

export function DesignPage({ seam, role, product, page: row, detail, onOpenPage, onOpenMap, onOpenDesign, children }: DesignPageProps) {
  const pages = rolePages(product);
  const page = pages.find((one) => one.info.role === role)!;
  return (
    <div className="cr-page" data-role={role} data-testid="design-page">
      <header className="cr-head">
        <h1>{page.info.name}</h1>
        <StateWord tone={page.tone} word={page.word} />
        {row.title && row.title !== page.info.name ? <span className="cr-head__title">{row.title}</span> : null}
        <PageFacts page={page} row={row} detail={detail}>
          {page.approval ? (
            <span>Covered by {onOpenDesign ? <button type="button" className="cr-link" onClick={onOpenDesign}>Approval {page.approval.n}, the full design</button> : `Approval ${page.approval.n}`}</span>
          ) : null}
        </PageFacts>
      </header>
      <div className="cr-split">
        <div className={role === 'architecture' ? 'cr-body' : 'cr-body cr-read'}>{children}</div>
        {role === 'architecture' ? null : (
          <aside className="cr-side" aria-label={`What ${page.info.name} stands on`}>
            <section aria-label="It builds on">
              <h2>It builds on</h2>
              <ul>
                {pages.filter(({ info }) => info.role === 'brief' || info.role === 'prototype' || (role === 'infrastructure' && info.role === 'solution')).map(({ info, id, version, word }) => (
                  <li key={info.role}>
                    {id ? <button type="button" className="cr-link" onClick={() => onOpenPage(id)}>{info.name}</button> : <span>{info.name}</span>}
                    <span>{version === null ? 'Not written yet' : `Version ${version}, ${word.toLowerCase()}`}</span>
                  </li>
                ))}
              </ul>
            </section>
            <OnTheMap seam={seam} role={role} page={pages.find(({ info }) => info.role === 'architecture')!} onOpenMap={onOpenMap} />
          </aside>
        )}
      </div>
    </div>
  );
}

/** What the architecture map shows of a page: counted on the map as it is now. */
function OnTheMap({ seam, role, page, onOpenMap }: { seam: Seam; role: Exclude<DesignRole, 'architecture'>; page: RolePage; onOpenMap(id: EntityId, view: ArchitectureViewId): void }) {
  const drawn = usePages(seam, [page]).of(page.id);
  const content = drawn?.content as { graphType?: unknown } | undefined;
  const view: ArchitectureViewId = role === 'infrastructure' ? 'infrastructure' : 'system';
  const { id } = page;
  let says = 'Nobody has drawn the architecture yet.';
  if (page.version !== null) {
    if (drawn === undefined) says = 'Reading the map…';
    else if (drawn === null) says = 'The architecture could not be read.';
    else if (content?.graphType !== 'architecture') says = 'The architecture is not written as a map.';
    else {
      const map = readArchitecture(content);
      const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
      if (role === 'solution') says = `The map draws ${count(map.parts.length, 'part')} and ${count(map.connections.length, 'connection')}.`;
      else if (!map.written.infrastructure) says = 'Nobody has written the infrastructure view of the map yet.';
      else {
        const parts = ARCHITECTURE_WORDS.change.map((change) => ({ change, n: map.parts.filter((part) => part.infrastructure.change === change).length })).filter(({ n }) => n > 0);
        /* A part that does not say where it runs is not counted as one that does. */
        const [all, running] = [map.parts.length, map.parts.filter((part) => part.infrastructure.runs !== null).length];
        const where = running === 0 ? 'Nobody has written where the parts run' : `The infrastructure view shows where ${running === all ? '' : `${running} of `}${count(all, 'part')} run${all === 1 ? 's' : ''}`;
        says = `${where}${parts.length ? `: ${parts.map(({ change, n }) => `${n} ${WORDS.change[change].toLowerCase()}`).join(', ')}` : ''}.`;
      }
    }
  }
  return (
    <section aria-label="On the architecture map">
      <h2>On the architecture map</h2>
      <p>{says}</p>
      {id && page.version !== null ? <button type="button" className="cr-link" onClick={() => onOpenMap(id, view)}>{view === 'system' ? 'Open the map' : 'Open the infrastructure view'}</button> : null}
    </section>
  );
}

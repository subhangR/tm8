/**
 * THE OVERVIEW OF A PRODUCT CRAFT: its path on one page. Ten steps down a
 * line, the pages of each step under it, and the three approvals where they
 * stand (`CraftApprovalBox`). A blank craft keeps its own overview, every page
 * stacked (`CraftDetailPanel`).
 *
 *   Step 2 of 10, Design · 2 of 8 pages written      ● Waiting for you: Approve the prototype
 *
 *   ●  1 Plan                                                              Written
 *   │    ▤ Brief       Goal, users, what done means        Version 3       Written
 *   ●  2 Design                                                    Waiting for you
 *   │    ▦ Prototype   Clickable screens                   Version 5       Written
 *   │    [ Approve the prototype … ]
 *
 *  · A page opens in its own tab. What each line says comes from
 *    `productPath`: nothing here is guessed, and what is not known is said so.
 *  · The next page to write can be put in the chat. A role no page has takes a
 *    page that is already there, except on a phone.
 *  · Pages without a role are the craft's too, and are listed apart.
 */
import { useMemo, useRef, type ReactNode } from 'react';
import { CRAFT_PAGE_ROLES, type CraftPageRole, type CraftPageRoleInfo, type CraftProductState, type EntityId, type EntitySummary } from '@tm8/contract';
import { KindIcon } from '../domain';
import { MembershipPicker } from '../panels/bodies/MembershipBlock';
import { CraftApprovalBox, StateWord } from './CraftApprovalBox';
import type { CraftDrafts } from './approval-drafts';
import type { CraftAnswer, CraftPageRow } from './craft-source';
import { productPath, type PathPage } from './product-path';
import './product-overview.css';

export interface ProductOverviewProps {
  craftId: EntityId;
  product: CraftProductState;
  /** The craft's pages, in page order. */
  pages: readonly CraftPageRow[];
  viewerId?: string | undefined;
  /** What the person has under way on the approvals (`useCraft`). */
  drafts?: CraftDrafts | undefined;
  /** Resolves why the answer was not recorded, or null when it was. */
  onAnswer(answer: CraftAnswer): Promise<string | null>;
  /** With `candidates`: a role no page has can be given to a page that is already there. */
  onGiveRole?: ((id: EntityId, role: CraftPageRole) => Promise<boolean>) | undefined;
  /** What can have a role (`CRAFT_ROLE_KINDS`): the newest, or what has these words (`CraftSource.candidates`). */
  candidates?: ((text: string) => Promise<EntitySummary[]>) | undefined;
  onOpenPage(id: EntityId): void;
  /** Present ⇒ the full design can be read on one page (`FullDesign`). */
  onOpenDesign?: (() => void) | undefined;
  onAsk(text: string): void;
  /** What the host adds under the path. */
  foot?: ReactNode;
}

/** What the chat's composer opens on for a page that is not written. */
export function askFor({ role, name, holds, graphType }: CraftPageRoleInfo, missing: boolean): string {
  const what = missing ? `This craft has no ${name} page. Make it, and add it with the role ${role}.` : `Write this craft’s ${name} page.`;
  return `${what} It holds ${holds.charAt(0).toLowerCase()}${holds.slice(1)}.${graphType === 'architecture' ? ' It is a graph of the type architecture, not a plan of tasks: the craft’s context says how to write it.' : ''} `;
}

export function ProductOverview(props: ProductOverviewProps) {
  const { craftId, product, pages, onGiveRole, candidates, onOpenPage } = props;
  const path = useMemo(() => productPath(product), [product]);
  const rows = useMemo(() => new Map(pages.map((page) => [page.id, page])), [pages]);
  const inRole = useMemo(() => new Set<string>(product.pages.map((page) => page.entityId)), [product]);
  const others = pages.filter((page) => !inRole.has(page.id));
  const waitingBox = useRef<HTMLElement | null>(null);

  const pageLine = (page: PathPage) => {
    const { info, id, version } = page;
    const row = id ? rows.get(id) : undefined;
    const give = id ? undefined : onGiveRole;
    return (
      <li key={info.role} className="cpo-page">
        <KindIcon kind={row?.kind ?? info.kind} size={16} />
        <div className="cpo-page__what">
          {id ? <button type="button" className="cpo-link" onClick={() => onOpenPage(id)}>{info.name}</button> : <span className="cpo-page__name">{info.name}</span>}
          {row && row.title !== info.name ? <span className="cpo-page__title">{row.title}</span> : null}
          <span className="cpo-page__holds">{info.holds}</span>
          {path.next === page || give ? (
            <div className="cpo-page__make">
              {path.next === page ? (
                <button type="button" className="dsn-btn" onClick={() => props.onAsk(askFor(info, !id))}>Ask the chat for it</button>
              ) : null}
              {give && candidates ? (
                <MembershipPicker
                  search={candidates}
                  searchesAll
                  excludeIds={new Set([craftId, ...inRole])}
                  addLabel="Choose a page"
                  onPick={(picked) => void give(picked as EntityId, info.role)}
                />
              ) : null}
            </div>
          ) : null}
        </div>
        <span className="cpo-page__version">{version === null ? null : `Version ${version}`}</span>
        <StateWord tone={page.tone} word={page.word} />
      </li>
    );
  };

  return (
    <div className="cpo" data-testid="product-overview">
      <div className="cpo__in">
        <header className="cpo__head" data-testid="cpo-head">
          <p>
            <strong>Step {path.current.n} of {path.steps.length}, {path.current.name}</strong>
            <span>{path.written === 0 ? 'No page is written yet' : `${path.written} of ${CRAFT_PAGE_ROLES.length} pages written`}</span>
          </p>
          {path.waiting ? (
            <button
              type="button"
              className="cpo__waits"
              onClick={() => {
                waitingBox.current?.scrollIntoView?.({ block: 'center' });
                waitingBox.current?.focus({ preventScroll: true });
              }}
            >
              <StateWord tone="wait" word={path.waiting.state.word} />
              <span className="cpo__waits-what">{path.waiting.title}</span>
            </button>
          ) : null}
        </header>

        <ol className="cpo__path" aria-label="The ten steps of this craft">
          {path.steps.map((step) => (
            <li key={step.id} className="cpo-step" data-tone={step.tone} data-testid="cpo-step">
              <div className="cpo-step__head">
                <h2><span className="cpo-step__n">{step.n}</span>{step.name}</h2>
                <StateWord tone={step.tone} word={step.word} />
              </div>
              <p className="cpo-step__does">{step.does}</p>
              {step.partOf ? (
                <p className="cpo-step__part">
                  It is part of the page{' '}
                  {step.partOf.id
                    ? <button type="button" className="cpo-link" onClick={() => onOpenPage(step.partOf!.id!)}>{step.partOf.info.name}</button>
                    : step.partOf.info.name}
                </p>
              ) : null}
              {step.pages.length > 0 ? (
                <ul className="cpo-step__pages">
                  {step.pages.flatMap((page) => [
                    pageLine(page),
                    page.approval ? (
                      <li key={`approval-${page.approval.n}`}>
                        {page.approval.n === 2 && props.onOpenDesign && page.approval.covers.some((role) => product.pages.some((one) => one.role === role && one.version !== null)) ? (
                          <p className="cpo-ask__read"><button type="button" className="cpo-link" onClick={props.onOpenDesign}>Read the full design on one page</button></p>
                        ) : null}
                        <CraftApprovalBox
                          drafts={props.drafts}
                          approval={page.approval}
                          pages={product.pages}
                          viewerId={props.viewerId}
                          onAnswer={props.onAnswer}
                          onOpenPage={onOpenPage}
                          onAsk={props.onAsk}
                          ref={page.approval === path.waiting ? waitingBox : undefined}
                        />
                      </li>
                    ) : null,
                  ])}
                </ul>
              ) : null}
            </li>
          ))}
        </ol>

        {others.length > 0 ? (
          <section className="cpo__others" aria-label="Other pages">
            <h2>Other pages</h2>
            <ul>
              {others.map((page) => (
                <li key={page.id}>
                  <button type="button" className="cpo-link" onClick={() => onOpenPage(page.id)}>
                    <KindIcon kind={page.kind} size={16} />
                    {page.title || 'Untitled'}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {props.foot}
      </div>
    </div>
  );
}

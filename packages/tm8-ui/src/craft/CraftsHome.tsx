/**
 * THE CRAFTS HOME, bare `/craft`. In this order: what waits for the person, how far each product is, and the other crafts.
 *
 *   1 thing waits for you in Craft
 *   Approve the prototype                      Trip planner                15m ago
 *
 *   Products                                                         + New product
 *   Trip planner                    ━━━━━ ━━─── ───── ───── ───── ───── ───── ─────
 *   ● Waiting for you  [A]                Step 2, Design
 *
 *   Other crafts  24                            [Find a craft]         + New craft
 *   Recipe studio                                         22        2h ago      ⋯
 *
 *  · THE HEADING IS THE ANSWER to what a person comes for. Which screen this is, the frame says already.
 *  · WHAT WAITS is what the bell has for this person (`useAttention`), as far as it comes from a craft: an approval, or a
 *    question of somebody who works on one. Each is one line, and leads to where it is answered.
 *  · A PRODUCT says one thing of itself: that a person is needed, or how many agents run. What they do no agent tool tells
 *    tm8, so the word is never "working".
 *  · A PART WITH NOTHING IN IT is one sentence and the button that begins it.
 *  · ON A PHONE a blank craft is not made, because there it opens on nothing, and no name is changed.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AttentionRequest, CraftType, CraftWork, EntityId } from '@tm8/contract';
import { inList, rootOf, toAnswer, useAttentionOptional, viewOf, type AttentionApi, type NeedsYouDoors } from '../attention';
import { Timestamp } from '../kit';
import { Avatar } from '../kit/Avatar';
import { VectorIcon } from '../kit/VectorIcon';
import { useMobileSurface } from '../mobile';
import { StateWord } from './CraftApprovalBox';
import { CraftNameField } from './CraftNameField';
import { StepLine } from './StepLine';
import { useCrafts } from './use-crafts';
import type { CraftCard, CraftsSource } from './crafts-source';
import './crafts-home.css';

/** The names the field for a new one opens on. */
const NEW_NAME: Readonly<Record<CraftType, string>> = { product: 'Untitled product', blank: 'Untitled craft' };
/** Faces drawn before the rest become a number. */
const FACES = 4;
/** A shorter list is read faster than it is searched. */
const FIND_FROM = 9;
/** For so long the page is held back until it is known what waits. Then it comes without. */
const PATIENCE_MS = 1_500;

const PLUS = ['M8 3v10', 'M3 8h10'];
const titleOf = (card: CraftCard) => card.title || NEW_NAME.blank;

export interface CraftsHomeProps {
  source: CraftsSource;
  onOpenCraft(id: EntityId): void;
  /** Where a question leads. */
  doors: Pick<NeedsYouDoors, 'openEntity' | 'openView'>;
  onNotice?: ((text: string) => void) | undefined;
  /** Injected clock (tests). */
  now?: number | undefined;
}

export function CraftsHome({ source, onOpenCraft, doors, onNotice, now }: CraftsHomeProps) {
  const { oneSurface: phone } = useMobileSurface();
  const attention = useAttentionOptional();
  const crafts = useCrafts(source);
  const { cards, failed } = crafts;
  const [making, setMaking] = useState<CraftType | null>(null);
  const [sending, setSending] = useState(false);

  /* Until it is known who is looking, it is not known what waits for them either. That is not nothing. */
  const told = attention?.status === 'ready' && attention.viewerId !== null;
  const mine = useMemo(() => (attention ? asksOf(attention) : []), [attention]);
  /* A question that comes in while the page is open may come from a craft, and only a new list says from which. */
  const { note } = crafts;
  const known = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (!told) return;
    const before = known.current;
    known.current = new Set(mine.map((request) => request.id));
    if (before && mine.some((request) => !before.has(request.id))) note();
  }, [told, mine, note]);
  const waits = useMemo(() => mine.flatMap((request) => {
    const card = cards?.find(({ id, requests }) => id === request.entityId || requests.includes(request.id));
    return card ? [{ request, card }] : [];
  }), [mine, cards]);

  const create = async (name: string, type: CraftType) => {
    if (sending) return;
    setSending(true);
    try {
      onOpenCraft(await source.create(name, type));
    } catch (error) {
      onNotice?.(error instanceof Error ? error.message : 'Could not create the craft.');
    } finally {
      setSending(false);
      setMaking(null);
    }
  };
  const rename = async (card: CraftCard, name: string) => {
    if (name === card.title) return;
    crafts.change((all) => all.map((one) => (one.id === card.id ? { ...one, title: name } : one)));
    try {
      await source.rename(card.id, name, card.version);
    } catch (error) {
      onNotice?.(error instanceof Error ? `Could not rename the craft: ${error.message}` : 'Could not rename the craft.');
      void crafts.refresh();
    }
  };

  /** The button that begins one, and in its place the field for its name. */
  const make = (type: CraftType, primary = false) => (making === type ? (
    <CraftNameField initial={NEW_NAME[type]} label={type === 'product' ? 'Name the new product' : 'Name the new craft'} submitLabel="Create" testId="dsh-new-name"
      onCommit={(name) => void create(name, type)} onCancel={() => setMaking(null)} />
  ) : (
    <button type="button" className={primary ? 'dsh-btn dsh-btn--primary' : 'dsh-btn'} disabled={sending} onClick={() => setMaking(type)} data-testid={`dsh-new-${type}`}>
      <VectorIcon paths={PLUS} size={14} />{type === 'product' ? 'New product' : 'New craft'}
    </button>
  ));
  const row = { now, onOpen: onOpenCraft, onRename: phone ? undefined : (card: CraftCard, name: string) => void rename(card, name) };

  /* What waits is known a moment before or after the crafts. It stands first, so nothing is drawn that it would push away. */
  const [patient, setPatient] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setPatient(false), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, []);
  const held = patient && attention !== null && !told && attention.status !== 'error';
  const products = cards?.filter((card) => card.path).sort((a, b) => titleOf(a).localeCompare(titleOf(b))) ?? [];
  const others = cards?.filter((card) => !card.path) ?? [];

  return (
    <div className="dsh-root" data-testid="crafts-home" data-phone={phone || undefined}>
      <div className="dsh-page">
        {failed ? (
          <p className="dsh-note" role="alert" data-testid="dsh-error">
            {cards ? 'The newest look at the crafts failed. This is what was there before.' : 'The crafts could not be loaded.'} <Again run={() => void crafts.refresh()} />
          </p>
        ) : null}
        {!cards || held ? failed ? null : <p className="dsh-note dsh-note--late" role="status">Loading the crafts…</p> : (
          <>
            <h1 className="dsh-answer">{told ? `${waits.length === 0 ? 'Nothing waits' : waits.length === 1 ? '1 thing waits' : `${waits.length} things wait`} for you in Craft` : 'Crafts'}</h1>
            {attention?.status === 'error' ? (
              <p className="dsh-note" role="alert">What waits for you could not be loaded. <Again run={attention.refresh} /></p>
            ) : null}
            {waits.length > 0 ? (
              <ul className="dsh-rows" aria-label="Waiting for you">
                {waits.map(({ request, card }) => (
                  <li key={request.id}>
                    <button type="button" className="dsh-press dsh-wait" data-testid="dsh-wait" onClick={() => openAsk(request, doors)}>
                      <span className="dsh-wait__what">{request.reason}</span>
                      <span className="dsh-wait__craft">{titleOf(card)}</span>
                      <Timestamp at={request.createdAt} now={now} className="dsh-quiet" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}

            <Part title="Products" testId="dsh-products" tools={products.length > 0 && making !== 'product' ? make('product') : null}>
              {products.length === 0 ? (
                <div className="dsh-none">
                  <p>A product takes an idea to production in ten steps, and you approve it three times on the way.</p>
                  {make('product', true)}
                </div>
              ) : (
                <>
                  {making === 'product' ? make('product') : null}
                  <ul className="dsh-rows">
                    {products.map((card) => <ProductRow key={card.id} card={card} waits={waits.some((one) => one.card === card)} {...row} />)}
                  </ul>
                </>
              )}
            </Part>

            {phone && others.length === 0 ? null : <Others cards={cards} others={others} make={phone ? null : make('blank')} making={making === 'blank'} row={row} />}
          </>
        )}
      </div>
    </div>
  );
}

/** What this person is asked, in the order of the bell, each request by itself. */
function asksOf(attention: AttentionApi): AttentionRequest[] {
  const { viewerId } = attention;
  return attention.queue('mine').flatMap((item) => toAnswer(item, viewerId).filter((request) => inList(request, 'mine', 'actionable', viewerId)));
}

function openAsk(request: AttentionRequest, doors: CraftsHomeProps['doors']): void {
  const view = viewOf({ rootId: rootOf(request), primary: request });
  if (view) doors.openView(view);
  else doors.openEntity(request.entityId);
}

const Again = ({ run }: { run(): void }) => <button type="button" className="dsh-link" onClick={run}>Try again</button>;

function Part({ title, count, tools, testId, children }: { title: string; count?: number; tools?: ReactNode; testId: string; children: ReactNode }) {
  return (
    <section className="dsh-part" aria-label={title} data-testid={testId}>
      <div className="dsh-part__head">
        <h2>{title}</h2>
        {count === undefined ? null : <span className="dsh-quiet">{count}</span>}
        {tools ? <div className="dsh-part__tools">{tools}</div> : null}
      </div>
      {children}
    </section>
  );
}

interface RowProps {
  now: number | undefined;
  onOpen(id: EntityId): void;
  /** Absent: a name is not changed here. */
  onRename: ((card: CraftCard, name: string) => void) | undefined;
}

/** One product: its name, the one thing it says, who runs for it, and how far it is. */
function ProductRow({ card, waits, ...row }: RowProps & { card: CraftCard; waits: boolean }) {
  const { waiting, current } = card.path!;
  const running = card.agents.length;
  const says = waits ? { tone: 'wait', word: 'Waiting for you' } as const
    : waiting ? { tone: 'wait', word: 'Waits for an approval' } as const
      : running > 0 ? { tone: 'run', word: `${running} ${running === 1 ? 'agent' : 'agents'} running` } as const
        : current.tone === 'info' ? { tone: 'info', word: current.word } as const
          : { tone: 'idle', word: 'No agent running' } as const;
  return (
    <CraftRow card={card} {...row} className="dsh-product" testId="dsh-product">
      <span className="dsh-product__now">
        <StateWord tone={says.tone} word={says.word} />
        <Faces agents={card.agents} />
      </span>
      <StepLine path={card.path!} />
    </CraftRow>
  );
}

/** The crafts that are no product, newest change first, in one list that can be searched. The search finds products too. */
function Others({ cards, others, make, making, row }: { cards: readonly CraftCard[]; others: readonly CraftCard[]; make: ReactNode; making: boolean; row: RowProps }) {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const shown = needle ? cards.filter((card) => titleOf(card).toLowerCase().includes(needle)) : others;
  const find = others.length < FIND_FROM ? null : (
    <input type="search" className="dsh-find" placeholder="Find a craft" aria-label="Find a craft" value={query} onChange={(event) => setQuery(event.target.value)} data-testid="dsh-find" />
  );
  const none = others.length === 0;
  return (
    <Part title="Other crafts" testId="dsh-others" {...(none ? {} : { count: others.length })} tools={none ? null : <>{find}{making ? null : make}</>}>
      {none ? <div className="dsh-none"><p>A blank craft holds pages in any order, for anything that is not a product.</p>{make}</div> : making ? make : null}
      {shown.length > 0 ? <p className="dsh-heads" aria-hidden><span>Pages</span><span>Changed</span></p> : null}
      <ul className="dsh-rows" data-searching={needle !== '' || undefined}>
        {shown.map((card) => (
          <CraftRow key={card.id} card={card} {...row} className="dsh-craft" testId="dsh-craft">
            <Faces agents={card.agents} />
            <span className="dsh-craft__pages">{card.pageCount}<span className="sr-only"> {card.pageCount === 1 ? 'page' : 'pages'}</span></span>
            <Timestamp at={card.activityAt} now={row.now} className="dsh-quiet" />
          </CraftRow>
        ))}
      </ul>
      {needle && shown.length === 0 ? <p className="dsh-note" data-testid="dsh-no-match">No craft is called “{query.trim()}”.</p> : null}
    </Part>
  );
}

/** A craft is one door, with its ⋯ beside it. While its name is typed it is a plain line: a field cannot stand in a button. */
function CraftRow({ card, onOpen, onRename, className, testId, children }: RowProps & { card: CraftCard; className: string; testId: string; children: ReactNode }) {
  const [renaming, setRenaming] = useState(false);
  const title = titleOf(card);
  const inside = (
    <>
      {renaming && onRename ? (
        <CraftNameField initial={title} label={`Rename ${title}`} className="dsh-rename" testId="dsh-rename"
          onCommit={(name) => { setRenaming(false); onRename(card, name); }} onCancel={() => setRenaming(false)} />
      ) : <span className="dsh-name" data-unnamed={/^untitled\b/i.test(title) || undefined}>{title}</span>}
      {children}
    </>
  );
  return (
    <li className="dsh-row" data-testid={testId} data-craft-id={card.id}>
      {renaming ? <div className={`dsh-press ${className}`}>{inside}</div> : <button type="button" className={`dsh-press ${className}`} onClick={() => onOpen(card.id)}>{inside}</button>}
      {onRename && !renaming ? <RowMenu title={title} onRename={() => setRenaming(true)} /> : null}
    </li>
  );
}

/** Who runs for a craft: the teammates' own marks. The number beside them, or the label, says that they run. */
function Faces({ agents }: { agents: CraftWork['agents'] }) {
  if (agents.length === 0) return null;
  const shown = agents.length > FACES ? agents.slice(0, FACES - 1) : agents;
  return (
    <span className="dsh-faces" data-testid="dsh-faces">
      {shown.map(({ id, teammate }) => {
        const name = teammate?.title ?? 'An agent without a name';
        return <Avatar key={id} actorId={teammate?.id ?? id} provenance="agent" label={`${name} runs now`} initials={name.charAt(0)} size={22} />;
      })}
      {agents.length > shown.length ? <span className="dsh-quiet">+{agents.length - shown.length}</span> : null}
    </span>
  );
}

/** What can be done to a craft from here. */
function RowMenu({ title, onRename }: { title: string; onRename(): void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  return (
    <div className="dsh-menu" ref={box} data-open={open || undefined}>
      <button type="button" className="dsh-menu__btn" aria-label={`More for ${title}`} title="More" aria-haspopup="menu" aria-expanded={open} data-testid="dsh-more" onClick={() => setOpen((was) => !was)}>⋯</button>
      {open ? (
        <div className="dsh-menu__pop" role="menu" aria-label={`${title} actions`}>
          <button type="button" role="menuitem" className="dsh-menu__item" data-testid="dsh-rename-item" onClick={() => { setOpen(false); onRename(); }}>Rename</button>
        </div>
      ) : null}
    </div>
  );
}

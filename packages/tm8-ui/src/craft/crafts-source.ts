/**
 * WHERE THE CRAFTS HOME READS FROM. One small port so the home renders the
 * same against the node (`craftsSourceFromSeam`) and against a fixture
 * (`fixtureCraftsSource`, for tests and until the craft kind lands on a
 * node). The card is a view-model: everything a tile shows, already counted.
 */
import type { CraftProductState, CraftType, EntityId, EntitySummary, SpaceId } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { DESIGN_KIND, designContentOf, designStateOf } from '../domain';
import { productPath } from './product-path';

export interface CraftCard {
  id: EntityId;
  title: string;
  /** The craft's version, for a rename's `expectedVersion`. */
  version: number;
  /** The kinds of the craft's pages, IN PAGE ORDER (one per page). Empty until read. */
  pageKinds: readonly string[];
  pageCount: number;
  /** Chats `about` the craft. Absent where they were not read. */
  chatCount?: number | undefined;
  /** ISO instant the craft last changed (the tile's "edited …"). */
  activityAt: string;
  /** A session is live on the craft right now. */
  running: boolean;
  /** A product craft: the step it is at, and the approval that waits for a person. */
  product?: { step: string; waiting: string | null } | undefined;
}

export interface CraftsSource {
  list(): Promise<CraftCard[]>;
  /** Create a craft and resolve its id: blank, or a product with its pages in their roles. */
  create(title: string, type: CraftType): Promise<EntityId>;
  /** Rename a craft (the entity's title), at the version the card was read at. */
  rename(id: EntityId, title: string, expectedVersion: number): Promise<void>;
  /** Call back when the list may have changed. Returns the unsubscribe. */
  subscribe(onChange: () => void): () => void;
}

/** The ceiling on one read; the home is a grid of recent crafts, not an archive. */
const LIST_LIMIT = 100;
const CHAT_SCAN_LIMIT = 500;

function cmid(tag: string): string {
  return `crafts:${tag}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
}

function cardProduct(product: CraftProductState | undefined): Pick<CraftCard, 'product'> {
  if (!product) return {};
  const { current, steps, waiting } = productPath(product);
  return { product: { step: `Step ${current.n} of ${steps.length}, ${current.name}`, waiting: waiting ? `${waiting.state.word}: ${waiting.title}` : null } };
}

/** A craft row → its card, before page kinds are known. */
export function cardOfSummary(summary: EntitySummary, chatCount?: number): CraftCard {
  return {
    id: summary.id,
    title: summary.title,
    version: summary.version,
    pageKinds: designStateOf(summary)?.pageKinds ?? [],
    pageCount: designStateOf(summary)?.pageCount ?? 0,
    chatCount,
    activityAt: summary.activityAt,
    running: (summary.badges?.workingActors?.length ?? 0) > 0,
    ...cardProduct(designStateOf(summary)?.product),
  };
}

/** How many chats are about each subject, from chat rows' projected `about`. */
export function chatCountsBySubject(chats: readonly EntitySummary[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const chat of chats) {
    const about = (chat.state as { about?: { id?: string } | null }).about?.id;
    if (about) counts.set(about, (counts.get(about) ?? 0) + 1);
  }
  return counts;
}

/**
 * The node-backed source. The crafts and the chats (counted by subject) in
 * two reads; a summary carries its page count and page kinds in order.
 *
 * TOP-LEVEL ONLY: a craft that is a page of another craft is reached
 * through its parent, not listed on the home. Which crafts are nested is
 * only on a detail read (a summary carries page KINDS, not ids), so the detail
 * is read only for the crafts that hold a craft page — or for every craft
 * while summaries do not carry page kinds yet. Bounded by the one list page.
 *
 * `chats: false` leaves the chats out: up to 500 of them are read for one
 * number on each card, which is not worth it on a phone.
 */
export function craftsSourceFromSeam(seam: Seam, spaceId: SpaceId, { chats: withChats = true }: { chats?: boolean } = {}): CraftsSource {
  return {
    async list() {
      const [crafts, chats] = await Promise.all([
        seam.query({ spaceId, kinds: [DESIGN_KIND], sort: 'activityAt_desc', limit: LIST_LIMIT }),
        withChats ? seam.query({ spaceId, kinds: ['chat'], sort: 'activityAt_desc', limit: CHAT_SCAN_LIMIT }) : null,
      ]);
      const counts = chats && chatCountsBySubject(chats.page.items);
      const nested = new Set<string>();
      const cards = await Promise.all(
        crafts.page.items.map(async (summary) => {
          const card = cardOfSummary(summary, counts ? counts.get(summary.id) ?? 0 : undefined);
          const kinds = designStateOf(summary)?.pageKinds;
          if (kinds && !kinds.includes(DESIGN_KIND)) return card;
          try {
            const pages = designContentOf((await seam.entity(summary.id)).content).pages;
            for (const page of pages) if (page.kind === DESIGN_KIND) nested.add(page.id);
            return kinds ? card : { ...card, pageKinds: pages.map((page) => page.kind), pageCount: pages.length };
          } catch {
            /* A tile whose pages could not be read still opens; it just draws what its summary says. */
            return card;
          }
        }),
      );
      return cards.filter((card) => !nested.has(card.id));
    },
    async create(title, type) {
      const result = await seam.commands.createEntity({
        clientMutationId: cmid('new'),
        spaceId,
        kind: DESIGN_KIND,
        title,
        content: { description: '', ...(type === 'product' ? { craftType: type } : {}) },
      });
      const id = result.entity?.id as EntityId | undefined;
      if (!id) throw new Error('The craft was not created.');
      return id;
    },
    async rename(id, title, expectedVersion) {
      await seam.commands.patchEntity(id, { clientMutationId: cmid('rename'), expectedVersion, title });
    },
    subscribe(onChange) {
      return seam.onEvent((event) => {
        if (event.type !== 'entity.upsert' && event.type !== 'entity.deleted') return;
        const kind = event.entity.kind as string;
        if (kind === DESIGN_KIND || (withChats && kind === 'chat') || kind === 'work_session') onChange();
      });
    },
  };
}

/**
 * A client fixture: crafts held in memory, `create` appends one. Mirrors the
 * contract shape (pages are summaries, in order) so a test can build one from
 * the same `EntitySummary`s a node would return.
 */
export interface FixtureCraft {
  id: EntityId;
  title: string;
  /** In order; a page that is itself a craft names its `id`, which keeps it off the home. */
  pages: readonly (Pick<EntitySummary, 'kind'> & { id?: EntityId })[];
  chatCount?: number;
  activityAt?: string;
  running?: boolean;
  version?: number;
  product?: CraftProductState;
}

export function fixtureCraftsSource(seed: readonly FixtureCraft[] = []): CraftsSource & {
  readonly crafts: FixtureCraft[];
} {
  const crafts = [...seed];
  const listeners = new Set<() => void>();
  let next = 1;
  return {
    crafts,
    async list() {
      const nested = new Set(crafts.flatMap((craft) => craft.pages.flatMap((page) => (page.id ? [page.id] : []))));
      return crafts.filter((craft) => !nested.has(craft.id)).map((craft) => ({
        id: craft.id,
        title: craft.title,
        version: craft.version ?? 1,
        pageKinds: craft.pages.map((page) => page.kind),
        pageCount: craft.pages.length,
        chatCount: craft.chatCount ?? 0,
        activityAt: craft.activityAt ?? new Date(0).toISOString(),
        running: craft.running ?? false,
        ...cardProduct(craft.product),
      }));
    },
    async create(title, type) {
      const id = `fixture-craft-${next++}` as EntityId;
      crafts.unshift({ id, title, pages: [], activityAt: new Date().toISOString(), ...(type === 'product' ? { product: { pages: [], approvals: [] } } : {}) });
      for (const listener of listeners) listener();
      return id;
    },
    async rename(id, title) {
      const at = crafts.findIndex((craft) => craft.id === id);
      const craft = crafts[at];
      if (!craft) throw Object.assign(new Error('No such craft.'), { code: 'not_found' });
      crafts[at] = { ...craft, title, version: (craft.version ?? 1) + 1 };
      for (const listener of listeners) listener();
    },
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
}

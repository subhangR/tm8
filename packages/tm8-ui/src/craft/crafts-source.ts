/**
 * WHERE THE CRAFTS OF A SPACE ARE READ FROM: by its home, and by the switcher in the bar. One small port, so both draw the
 * same against the node (`craftsSourceFromSeam`) and against crafts held in memory (`fixtureCraftsSource`, for tests).
 */
import type { CraftProductState, CraftType, CraftWork, EntityId, EntitySummary, SpaceId } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { sharedRead } from '../data/shared-read';
import { CRAFT_KIND, craftStateOf } from '../domain';
import { productPath, type ProductPath } from './product-path';

export interface CraftCard {
  id: EntityId;
  title: string;
  /** The craft's version, for a rename's `expectedVersion`. */
  version: number;
  pageCount: number;
  /** When the craft last changed. */
  activityAt: string;
  /** Who works on it now. */
  agents: CraftWork['agents'];
  /** The open requests for attention that come from it, by their id. */
  requests: readonly string[];
  /** A product: where it is on its ten steps. A craft without it is blank. */
  path?: ProductPath | undefined;
}

export interface CraftsSource {
  /** Newest change first. A craft that is a page of another is reached there, and is not among them. */
  list(): Promise<CraftCard[]>;
  /** What `list` answered last, to be drawn while the next answer is on its way. Null before the first. */
  last(): CraftCard[] | null;
  /** Create a craft and resolve its id: blank, or a product with its pages in their roles. */
  create(title: string, type: CraftType): Promise<EntityId>;
  /** Rename a craft (the entity's title), at the version the card was read at. */
  rename(id: EntityId, title: string, expectedVersion: number): Promise<void>;
  /** Call back when the list may have changed. Returns the unsubscribe. */
  subscribe(onChange: () => void): () => void;
}

/** The ceiling on one read; the home shows what people work on, and is no archive. */
const LIST_LIMIT = 100;

function cmid(tag: string): string {
  return `crafts:${tag}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
}

const pathOf = (product: CraftProductState | undefined): Pick<CraftCard, 'path'> => (product ? { path: productPath(product) } : {});

function cardOf(summary: EntitySummary): CraftCard {
  const state = craftStateOf(summary);
  return {
    id: summary.id,
    title: summary.title,
    version: summary.version,
    pageCount: state?.pageCount ?? 0,
    activityAt: summary.activityAt,
    agents: state?.work?.agents ?? [],
    requests: state?.work?.requests ?? [],
    ...pathOf(state?.product),
  };
}

/**
 * The node-backed source: one read for everything the home shows. The home and the switcher ask at the same moment, and share
 * the answer. After a change neither gets one that was asked for before it.
 */
export function craftsSourceFromSeam(seam: Seam, spaceId: SpaceId): CraftsSource {
  const read = sharedRead(async () => {
    const { page } = await seam.query({ spaceId, kinds: [CRAFT_KIND], sort: 'activityAt_desc', limit: LIST_LIMIT });
    return page.items.filter((summary) => !craftStateOf(summary)?.work?.nested).map(cardOf);
  }, () => '');
  return {
    list: () => read(undefined),
    last: () => read.peek(undefined),
    async create(title, type) {
      const result = await seam.commands.createEntity({
        clientMutationId: cmid('new'),
        spaceId,
        kind: CRAFT_KIND,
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
        const { kind, state } = event.entity;
        /* A session starts or ends, and a chat about a craft begins or finishes an answer: who works on it is then another. */
        const aboutCraft = kind === 'chat' && (state as { about?: { kind?: string } | null }).about?.kind === CRAFT_KIND;
        if (kind !== CRAFT_KIND && kind !== 'work_session' && !aboutCraft) return;
        read.forget(undefined);
        onChange();
      });
    },
  };
}

/** Crafts held in memory; `create` appends one. */
export interface FixtureCraft {
  id: EntityId;
  title: string;
  pageCount?: number;
  activityAt?: string;
  version?: number;
  product?: CraftProductState;
  work?: Partial<CraftWork>;
}

export function fixtureCraftsSource(seed: readonly FixtureCraft[] = []): CraftsSource & {
  readonly crafts: FixtureCraft[];
} {
  const crafts = [...seed];
  const listeners = new Set<() => void>();
  let next = 1;
  let last: CraftCard[] | null = null;
  return {
    crafts,
    async list() {
      last = crafts.filter((craft) => !craft.work?.nested).map((craft) => ({
        id: craft.id,
        title: craft.title,
        version: craft.version ?? 1,
        pageCount: craft.pageCount ?? 0,
        activityAt: craft.activityAt ?? new Date(0).toISOString(),
        agents: craft.work?.agents ?? [],
        requests: craft.work?.requests ?? [],
        ...pathOf(craft.product),
      }));
      return last;
    },
    last: () => last,
    async create(title, type) {
      const id = `fixture-craft-${next++}` as EntityId;
      crafts.unshift({ id, title, activityAt: new Date().toISOString(), ...(type === 'product' ? { product: { pages: [], approvals: [] } } : {}) });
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

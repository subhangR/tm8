/**
 * Route codec property + law tests (LLD §15.3).
 *
 * Round-trip · 2048 cap · ordered atomic drops · unknown-`q`-version discard ·
 * `normalize` idempotence · the D12 preservation-clamp.
 */
import { describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { build, defaultRoute, homeAsTabs, normalize, parse, workRedirectOf } from './codec';
import { decodeQ, encodeQ } from './q';
import { MAX_HASH_LENGTH, emptyPanels } from './types';
import type { ContentSurface, PanelTab, Route } from './types';

const SPACE = '019f98a0-1111-2222-3333-444455556666';

function id(n: number): string {
  return `019f98a0-aaaa-bbbb-cccc-${String(n).padStart(12, '0')}`;
}

function routeOf(partial: Partial<Route> = {}): Route {
  return { ...defaultRoute(SPACE, { view: 'workspace' }), ...partial };
}

/** Deterministic PRNG: property tests must fail the same way twice. */
function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('grammar (WLT §2.2 verbatim)', () => {
  const cases: [string, unknown][] = [
    [`#/s/${SPACE}/home`, { view: 'home' }],
    [`#/s/${SPACE}/feed`, { view: 'feed' }],
    [`#/s/${SPACE}/inbox`, { view: 'inbox' }],
    [`#/s/${SPACE}/workspace`, { view: 'workspace' }],
    [`#/s/${SPACE}/k/tasks`, { view: 'kind', slug: 'tasks', mode: null, q: null }],
    [`#/s/${SPACE}/k/tasks?mode=board`, { view: 'kind', slug: 'tasks', mode: 'board', q: null }],
    [`#/s/${SPACE}/e/${id(1)}`, { view: 'entity', entityId: id(1), origin: null }],
    [
      `#/s/${SPACE}/e/${id(1)}?origin=sessions.tree`,
      { view: 'entity', entityId: id(1), origin: { slug: 'sessions', mode: 'tree' } },
    ],
    [`#/s/${SPACE}/channels`, { view: 'channels' }],
    [`#/s/${SPACE}/channel/${id(2)}`, { view: 'channel', channelId: id(2), msg: null }],
    [
      `#/s/${SPACE}/channel/${id(2)}?msg=${id(3)}`,
      { view: 'channel', channelId: id(2), msg: id(3) },
    ],
    /* New Session (2026-08-16): hyphenated segment, camel member — the two
       vocabularies are already deliberately different (`dashboard` ↔ `home`). */
    [`#/s/${SPACE}/new-session`, { view: 'newSession' }],
    /* Work v2 (2026-12-24): route-only, beside Work. */
    [`#/s/${SPACE}/work-v2`, { view: 'workV2' }],
    [`#/s/${SPACE}/settings`, { view: 'settings', section: null }],
    [`#/s/${SPACE}/settings/projects`, { view: 'settings', section: 'projects' }],
    [`#/s/${SPACE}/settings/menu`, { view: 'settings', section: 'menu' }],
    // Lane K: the Jev no-key link's destination.
    [`#/s/${SPACE}/settings/credentials`, { view: 'settings', section: 'credentials' }],
    [`#/s/${SPACE}/settings/configs`, { view: 'settings', section: 'configs' }],
    // Task 01a0e036: the Settings homes of `credential` and `space_link`.
    [`#/s/${SPACE}/settings/space-credentials`, { view: 'settings', section: 'space-credentials' }],
    [`#/s/${SPACE}/settings/space-links`, { view: 'settings', section: 'space-links' }],
  ];

  it.each(cases)('parses %s', (hash, target) => {
    const { route, dropped } = parse(hash);
    expect(dropped).toEqual([]);
    expect(route?.spaceId).toBe(SPACE);
    expect(route?.target).toEqual(target);
  });

  it('renders the space picker when no space is addressed', () => {
    expect(parse('#/').route).toBeNull();
    expect(parse('#/home').route).toBeNull();
  });
});

describe('param encodings (SPEC-FINAL §4.2.2)', () => {
  it('encodes p bottom→top, pin in pin order, t and contentSurface as pairs', () => {
    const route = routeOf({
      panels: {
        stack: [id(1), id(2)],
        pinned: [id(3)],
        tabs: { [id(1)]: 'discussion' },
        contentSurface: { [id(3)]: 'terminal' },
        session: id(4),
      },
    });
    const { hash, dropped } = build(route);
    expect(dropped).toEqual([]);
    expect(hash).toContain(`p=${id(1)}.${id(2)}`);
    expect(hash).toContain(`pin=${id(3)}`);
    expect(hash).toContain(`t=${id(1)}:discussion`);
    expect(hash).toContain(`contentSurface=${id(3)}:terminal`);
    expect(hash).toContain(`session=${id(4)}`);
  });

  it('percent-encodes ids that contain the delimiters', () => {
    const awkward = 'a.b:c,d e/f%g#h';
    const route = routeOf({ panels: { ...emptyPanels(), stack: [awkward], tabs: { [awkward]: 'connections' } } });
    const { hash } = build(route);
    // The dot delimiter is escaped explicitly — encodeURIComponent leaves it.
    expect(hash).not.toMatch(/p=[^&]*[^%]\./);
    const back = parse(hash).route!;
    expect(back.panels.stack).toEqual([awkward]);
    expect(back.panels.tabs[awkward]).toBe('connections');
  });
});

describe('round-trip (property)', () => {
  it('parse ∘ build is the identity on normalized routes', () => {
    const rand = lcg(20260728);
    const tabs: PanelTab[] = ['content', 'connections', 'discussion'];
    const surfaces: ContentSurface[] = ['terminal', 'transcript'];

    for (let iteration = 0; iteration < 250; iteration += 1) {
      const stackCount = Math.floor(rand() * 4);
      const pinCount = Math.floor(rand() * 4);
      const stack = Array.from({ length: stackCount }, () => id(Math.floor(rand() * 8)));
      const pinned = Array.from({ length: pinCount }, () => id(Math.floor(rand() * 8)));
      const open = [...stack, ...pinned];
      const tabMap: Record<string, PanelTab> = {};
      const surfaceMap: Record<string, ContentSurface> = {};
      for (const entity of open) {
        if (rand() < 0.5) tabMap[entity] = tabs[Math.floor(rand() * tabs.length)];
        if (rand() < 0.5) surfaceMap[entity] = surfaces[Math.floor(rand() * surfaces.length)];
      }

      const target =
        rand() < 0.5
          ? ({ view: 'workspace' } as const)
          : ({ view: 'kind', slug: 'tasks', mode: 'board', q: { v: 1 as const, sortBy: 'priority' as const } } as const);

      const canonical = normalize(
        routeOf({
          target,
          panels: {
            stack,
            pinned,
            tabs: tabMap,
            contentSurface: surfaceMap,
            session: rand() < 0.3 ? id(9) : null,
          },
        }),
      );

      const { hash, dropped } = build(canonical);
      expect(dropped).toEqual([]);
      const reparsed = parse(hash);
      expect(reparsed.dropped).toEqual([]);
      expect(normalize(reparsed.route!)).toEqual(canonical);
    }
  });
});

describe('normalize (LLD §5.2, §6)', () => {
  it('is idempotent: normalize ∘ normalize = normalize', () => {
    const rand = lcg(4612);
    for (let i = 0; i < 200; i += 1) {
      const stack = Array.from({ length: Math.floor(rand() * 5) }, () => id(Math.floor(rand() * 5)));
      const pinned = Array.from({ length: Math.floor(rand() * 5) }, () => id(Math.floor(rand() * 5)));
      const route = routeOf({
        panels: {
          stack,
          pinned,
          tabs: { [id(0)]: 'content', [id(1)]: 'connections', [id(99)]: 'discussion' },
          contentSurface: { [id(2)]: 'transcript', [id(99)]: 'terminal' },
          session: null,
        },
      });
      const once = normalize(route);
      expect(normalize(once)).toEqual(once);
    }
  });

  it('dedups across sets with precedence PIN > STACK (WLT §2.2 hydration rule)', () => {
    const shared = id(1);
    const canonical = normalize(
      routeOf({
        panels: { ...emptyPanels(), stack: [shared, id(2)], pinned: [shared] },
      }),
    );
    expect(canonical.panels.pinned).toEqual([shared]);
    expect(canonical.panels.stack).toEqual([id(2)]);
  });

  it('prunes tab and surface entries for panels that are not open', () => {
    const canonical = normalize(
      routeOf({
        panels: {
          ...emptyPanels(),
          stack: [id(1)],
          tabs: { [id(1)]: 'connections', [id(7)]: 'discussion' },
          contentSurface: { [id(1)]: 'transcript', [id(7)]: 'terminal' },
        },
      }),
    );
    expect(canonical.panels.tabs).toEqual({ [id(1)]: 'connections' });
    expect(canonical.panels.contentSurface).toEqual({ [id(1)]: 'transcript' });
  });

  it('drops explicit content tabs (an omitted pair already means content)', () => {
    const canonical = normalize(
      routeOf({ panels: { ...emptyPanels(), stack: [id(1)], tabs: { [id(1)]: 'content' } } }),
    );
    expect(canonical.panels.tabs).toEqual({});
  });
});

/**
 * D12, AS IT NOW STANDS. The original rule read "`contentSurface=…:chat` is
 * preserved and rebuilds unchanged", and it was protecting a link authored by a
 * NEWER client from being made lossy by an older one — `chat` was then a
 * FUTURE token this codec did not yet present.
 *
 * `chat` is now a RETIRED token, which inverts the situation the rule was
 * written for. The link is still honoured — that half of D12 is untouched and
 * is what these assertions are mostly about — but it resolves to the surface
 * that token now names, and the retired spelling is not written back out.
 * Nothing is lost by that rewrite: `transcript` is exactly what `chat` meant on
 * a session panel. Re-emitting a name the app no longer uses anywhere else is
 * what would keep the vocabulary alive after it was ruled dead.
 */
describe('D12 — a retired contentSurface token still resolves', () => {
  it('accepts chat, resolves it to transcript, and does not write it back', () => {
    const hash = `#/s/${SPACE}/workspace?p=${id(1)}&contentSurface=${id(1)}:chat`;
    const { route, dropped } = parse(hash);
    // STILL NOT DROPPED. An old link keeps working — that is the half of D12
    // that matters to anyone holding one.
    expect(dropped).toEqual([]);
    expect(route!.panels.contentSurface[id(1)]).toBe('transcript');

    // One-directional: accepted on the way in, never emitted on the way out.
    const rebuilt = build(normalize(route!));
    expect(rebuilt.hash).toContain(`contentSurface=${id(1)}:transcript`);
    expect(rebuilt.hash).not.toContain(':chat');
    expect(parse(rebuilt.hash).route!.panels.contentSurface[id(1)]).toBe('transcript');
  });

  it('is DISTINCT from the atomic discard of an unparseable surface value', () => {
    const { route, dropped } = parse(
      `#/s/${SPACE}/workspace?p=${id(1)}&contentSurface=${id(1)}:hologram`,
    );
    expect(dropped).toContain('tabs');
    expect(route!.panels.contentSurface).toEqual({});
  });
});

describe('unparseable params are discarded ATOMICALLY', () => {
  it('discards the whole t param when any pair is malformed', () => {
    const { route, dropped } = parse(
      `#/s/${SPACE}/workspace?p=${id(1)}.${id(2)}&t=${id(1)}:connections,${id(2)}:nonsense`,
    );
    expect(dropped).toContain('tabs');
    expect(route!.panels.tabs).toEqual({});
    // The other params survive: the discard is per-param, not per-hash.
    expect(route!.panels.stack).toEqual([id(1), id(2)]);
  });

  /**
   * `activity` was a `t=` member until 2026-08-19 and links carrying it are
   * already in people's hands. It gets NO legacy alias, unlike
   * `chat`→`transcript`: the tab was removed, not renamed, so there is no
   * current spelling to forward it to. This pins the degradation as DELIBERATE
   * — the pair drops, the drop is reported, the rest of the route survives, and
   * the panel opens on its default tab rather than on a surface that is gone.
   */
  it('a retired tab token drops the pair and reports it — the route still opens', () => {
    const { route, dropped } = parse(`#/s/${SPACE}/workspace?p=${id(1)}&t=${id(1)}:activity`);
    expect(dropped).toContain('tabs');
    expect(route!.panels.tabs).toEqual({});
    expect(route!.panels.stack).toEqual([id(1)]);
  });

  it('discards an unknown mode and an unregistered origin, keeping the route', () => {
    const mode = parse(`#/s/${SPACE}/k/tasks?mode=hologram`);
    expect(mode.dropped).toContain('mode');
    expect(mode.route!.target).toEqual({ view: 'kind', slug: 'tasks', mode: null, q: null });

    const origin = parse(`#/s/${SPACE}/e/${id(1)}?origin=not-a-slug`);
    expect(origin.dropped).toContain('origin');
    expect(origin.route!.target).toMatchObject({ view: 'entity', origin: null });
  });

  it('accepts a custom-kind origin (c-{name}) as registry-valid', () => {
    const { route, dropped } = parse(`#/s/${SPACE}/e/${id(1)}?origin=c-incident.list`);
    expect(dropped).toEqual([]);
    expect(route!.target).toMatchObject({ origin: { slug: 'c-incident', mode: 'list' } });
  });
});

describe('q codec v1 (SPEC-FINAL §4.2.4)', () => {
  it('round-trips the three carried members', () => {
    const value = { v: 1 as const, filters: { status: ['open' as const] }, sortBy: 'priority' as const, groupBy: 'axis:team' as const };
    expect(decodeQ(encodeQ(value))).toEqual(value);
  });

  /**
   * PHASE 9 — a URL outlives the build that wrote it, so it is the one place
   * the retired word can still ARRIVE from. `v` stays 1 because the change is
   * to v1's VOCABULARY, not to the codec, and the decoder translates.
   */
  describe('a pre-rename `workStatus` link still works', () => {
    const legacy = (payload: object) =>
      btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    it('moves a legacy filter key onto `status`', () => {
      expect(decodeQ(legacy({ v: 1, filters: { workStatus: ['working'] } }))).toEqual({
        v: 1,
        filters: { status: ['working'] },
      });
    });

    it('accepts a legacy groupBy instead of DISCARDING THE WHOLE q', () => {
      // The failure this prevents is not "the grouping is lost". `decodeQ`
      // discards atomically, so an unrecognised groupBy took the user's
      // FILTERS AND SORT down with it.
      expect(
        decodeQ(legacy({ v: 1, filters: { readyToPull: true }, sortBy: 'priority', groupBy: 'workStatus' })),
      ).toEqual({ v: 1, filters: { readyToPull: true }, sortBy: 'priority', groupBy: 'status' });
    });

    it('lets an explicit `status` win when a link carries both', () => {
      // Both spellings means a newer build wrote it; the new key is the one
      // it meant, and the legacy key is dropped rather than merged.
      expect(
        decodeQ(legacy({ v: 1, filters: { workStatus: ['open'], status: ['done'] } })),
      ).toEqual({ v: 1, filters: { status: ['done'] } });
    });

    it('never RE-EMITS the retired word — a translated link normalises itself', () => {
      // The shim is a migration, not a second live sense: the first URL
      // rewrite after a translated read carries only the new spelling.
      const decoded = decodeQ(legacy({ v: 1, filters: { workStatus: ['working'] } }))!;
      const round = JSON.parse(atob(encodeQ(decoded).replace(/-/g, '+').replace(/_/g, '/')));
      expect(JSON.stringify(round)).not.toContain('workStatus');
      expect(round.filters).toEqual({ status: ['working'] });
    });
  });

  it('discards an unknown version atomically — never a partial read', () => {
    const future = btoa(JSON.stringify({ v: 2, filters: { readyToPull: true } }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(decodeQ(future)).toBeNull();

    const { route, dropped } = parse(`#/s/${SPACE}/k/tasks?q=${future}`);
    expect(dropped).toContain('query');
    expect(route!.target).toMatchObject({ view: 'kind', q: null });
  });

  it('discards garbage rather than throwing', () => {
    expect(decodeQ('not-base64!!')).toBeNull();
    expect(decodeQ('')).toBeNull();
  });
});

describe('the 2048 cap and its ordered atomic drops', () => {
  const many = (count: number) => Array.from({ length: count }, (_, i) => id(i));

  it('never exceeds the cap and never cuts mid-token', () => {
    const stack = many(60);
    const route = routeOf({
      target: { view: 'kind', slug: 'tasks', mode: 'board', q: { v: 1, sortBy: 'priority' } },
      panels: {
        stack,
        pinned: many(3),
        tabs: Object.fromEntries(stack.map((e) => [e, 'connections' as PanelTab])),
        contentSurface: Object.fromEntries(stack.map((e) => [e, 'transcript' as ContentSurface])),
        session: null,
      },
    });
    const { hash, dropped } = build(route);
    expect(hash.length).toBeLessThanOrEqual(MAX_HASH_LENGTH);
    expect(dropped.length).toBeGreaterThan(0);
    // Whatever survived still parses — no truncated token ever reaches a user.
    expect(parse(hash).dropped).toEqual([]);
  });

  it('drops in the ruled order: t tier → pin → p → q', () => {
    const grow = (count: number) => {
      const stack = many(count);
      return routeOf({
        target: { view: 'kind', slug: 'tasks', mode: 'board', q: { v: 1, sortBy: 'priority' } },
        panels: {
          stack,
          pinned: many(3),
          tabs: Object.fromEntries(stack.map((e) => [e, 'connections' as PanelTab])),
          contentSurface: Object.fromEntries(stack.map((e) => [e, 'transcript' as ContentSurface])),
          session: null,
        },
      });
    };

    // Sweep the size, so the assertion does not depend on a hand-guessed
    // threshold: the LAW is that drops are always a prefix of the ruled order,
    // and that growing the route only ever drops MORE.
    const order = ['tabs', 'pins', 'stack', 'query'];
    const seen: string[][] = [];
    for (let size = 1; size <= 220; size += 1) seen.push(build(grow(size)).dropped);

    for (const dropped of seen) {
      // Order is a PREFIX property: you never lose `pin` while keeping `t`.
      expect(dropped).toEqual(order.slice(0, dropped.length));
    }
    for (let i = 1; i < seen.length; i += 1) {
      expect(seen[i].length).toBeGreaterThanOrEqual(seen[i - 1].length);
    }
    // Every tier is actually reachable — including the `t`-tier-only state.
    expect(seen.some((d) => d.length === 0)).toBe(true);
    expect(seen.some((d) => d.join() === 'tabs')).toBe(true);
    expect(seen.some((d) => d.join() === 'tabs,pins')).toBe(true);
    expect(seen[seen.length - 1].length).toBeGreaterThanOrEqual(3);
  });

  it('drops t AND contentSurface together — they are ONE tier', () => {
    const stack = many(20);
    const route = routeOf({
      panels: {
        stack,
        pinned: [],
        tabs: Object.fromEntries(stack.map((e) => [e, 'connections' as PanelTab])),
        contentSurface: Object.fromEntries(stack.map((e) => [e, 'transcript' as ContentSurface])),
        session: null,
      },
    });
    const { hash, dropped } = build(route);
    expect(dropped).toContain('tabs');
    expect(hash).not.toContain('t=');
    expect(hash).not.toContain('contentSurface=');
  });

  it('always succeeds: navigation happens even when everything is dropped', () => {
    const stack = many(400);
    const { hash } = build(
      routeOf({ panels: { ...emptyPanels(), stack } }),
    );
    expect(hash.length).toBeLessThanOrEqual(MAX_HASH_LENGTH);
    expect(parse(hash).route).not.toBeNull();
  });
});

describe('the unified Home root and the Trail (task 01a00932, re-seated by 01a0c864)', () => {
  it('round-trips /home/k/{slug} — a kind root is addressable', () => {
    const route = routeOf({ target: { view: 'home', root: { type: 'kind', slug: 'tasks' } } });
    const { hash } = build(route);
    expect(hash).toContain('/home/k/tasks');
    const back = parse(hash).route!;
    expect(back.target).toEqual({ view: 'home', root: { type: 'kind', slug: 'tasks' } });
  });

  it('round-trips /home/chat/{id} — the open conversation is addressable', () => {
    const route = routeOf({
      target: { view: 'home', root: { type: 'chats', threadId: 'th-1' } },
    });
    const { hash } = build(route);
    expect(hash).toContain('/home/chat/th-1');
    const back = parse(hash).route!;
    expect(back.target).toEqual({ view: 'home', root: { type: 'chats', threadId: 'th-1' } });
  });

  it('canonicalizes chats-with-no-thread to bare /home — one address per place', () => {
    const denormal = routeOf({
      target: { view: 'home', root: { type: 'chats', threadId: null } },
    });
    expect(normalize(denormal).target).toEqual({ view: 'home' });
    expect(build(normalize(denormal)).hash.endsWith('/home')).toBe(true);
    // And a hand-typed /home/chat parses to that same denormal form.
    expect(parse('#/s/sp/home/chat').route?.target).toEqual({
      view: 'home',
      root: { type: 'chats', threadId: null },
    });
  });

  /* THE COMPATIBILITY GUARANTEE. Every link that exists today was written
     before `pc` did, so every one of them parses with the cursor absent. This
     test is what says the retirement of `r` and the arrival of `pc` cost
     those links nothing — if it ever goes red, a shared URL has changed
     meaning, which is the one outcome this whole change is not allowed. */
  it('a TODAY-SHAPED link with no pc parses, normalizes and rebuilds byte-identical', () => {
    // Param order is `build`'s own (drop-tier order) so "byte-identical"
    // means what it says rather than testing a reordering.
    const hash = `#/s/${SPACE}/home?t=${id(1)}:connections&pin=${id(3)}&p=${id(1)}.${id(2)}`;
    const { route, dropped } = parse(hash);
    expect(dropped).toEqual([]);
    expect(route?.panels.stack).toEqual([id(1), id(2)]);
    expect(route?.panels.pinned).toEqual([id(3)]);
    expect(route?.panels.tabs).toEqual({ [id(1)]: 'connections' });
    // Absent `pc` IS a position — the top — not a missing value to repair.
    expect(route?.panels.cursor).toBeNull();
    // Renders what it rendered: the cursor resolves to the end of `p`.
    const canonical = normalize(route!);
    expect(canonical.panels.cursor).toBeNull();
    expect(canonical.panels.stack[canonical.panels.stack.length - 1]).toBe(id(2));
    expect(build(canonical).hash).toBe(hash);
    expect(build(canonical).hash).not.toContain('pc=');
  });

  it('pc carries the cursor as an ENTITY ID, and is omitted at the top', () => {
    const route = normalize(
      routeOf({ panels: { ...emptyPanels(), stack: [id(1), id(2), id(3)], cursor: id(1) } }),
    );
    const { hash } = build(route);
    expect(hash).toContain(`pc=${id(1)}`);
    expect(parse(hash).route?.panels.cursor).toBe(id(1));

    // At the top there is no address to carry.
    const atTop = normalize(
      routeOf({ panels: { ...emptyPanels(), stack: [id(1), id(2)], cursor: id(2) } }),
    );
    expect(atTop.panels.cursor).toBeNull();
    expect(build(atTop).hash).not.toContain('pc=');
  });

  it('a pc that names nothing on the Trail drops under its OWN class', () => {
    const { route, dropped } = parse(`#/s/${SPACE}/home?p=${id(1)}.${id(2)}&pc=${id(9)}`);
    // Clamped to the top, never a blank centre from a well-formed address.
    expect(route?.panels.cursor).toBeNull();
    expect(route?.panels.stack).toEqual([id(1), id(2)]);
    // 'cursor', not 'stack': a notice naming the wrong class is a false
    // statement about what the viewer lost (R4-7).
    expect(dropped).toContain('cursor');
    expect(dropped).not.toContain('stack');
  });

  /* §3.2's case 2 AT THE SEAM THAT REPORTS. `parse` is the only tier that can
     raise a notice, and the pin cross-filter runs after it, in `normalize` —
     so a `pc` naming a pinned entity used to pass `parse` as a real position
     and then clamp to the top with nothing said. Absent is absent whichever
     filter made it so. */
  it('a pc naming an entity that is also PINNED drops under its own class', () => {
    const { route, dropped } = parse(
      `#/s/${SPACE}/home?pin=${id(2)}&p=${id(1)}.${id(2)}.${id(3)}&pc=${id(2)}`,
    );
    expect(route?.panels.cursor).toBeNull();
    expect(dropped).toContain('cursor');
    expect(dropped).not.toContain('stack');
    expect(normalize(route!).panels.stack).toEqual([id(1), id(3)]);

    // Case 1 is NOT a drop: a pinned crumb BEFORE the cursor shifts the index
    // and the id absorbs it — nothing was lost, so nothing is announced.
    const shifted = parse(
      `#/s/${SPACE}/home?pin=${id(1)}&p=${id(1)}.${id(2)}.${id(3)}&pc=${id(2)}`,
    );
    expect(shifted.dropped).toEqual([]);
    expect(shifted.route?.panels.cursor).toBe(id(2));
  });

  /* THE PIN CROSS-FILTER, BOTH HALVES. `normalize` strips from `stack` any id
     that is also pinned, and pins survive a Work→Home switch, so a Trail CAN
     lose an entry under the cursor's feet. An id absorbs the shift where an
     index would have aimed one place to the left at a real entity. */
  it('normalize resolves the cursor against the pin cross-filter', () => {
    // A crumb BEFORE the cursor is removed: the cursor is simply unaffected.
    const shifted = normalize(
      routeOf({
        panels: {
          ...emptyPanels(),
          stack: [id(1), id(2), id(3)],
          pinned: [id(1)],
          cursor: id(2),
        },
      }),
    );
    expect(shifted.panels.stack).toEqual([id(2), id(3)]);
    expect(shifted.panels.cursor).toBe(id(2));

    // The CURSOR'S OWN entity removed, mid-Trail: its id is now absent, which
    // is detectable — it clamps to the top.
    const pulled = normalize(
      routeOf({
        panels: {
          ...emptyPanels(),
          stack: [id(1), id(2), id(3)],
          pinned: [id(2)],
          cursor: id(2),
        },
      }),
    );
    expect(pulled.panels.stack).toEqual([id(1), id(3)]);
    expect(pulled.panels.cursor).toBeNull();
  });

  it('normalize is idempotent over the cursor: a top cursor canonicalises to null', () => {
    const route = routeOf({
      panels: { ...emptyPanels(), stack: [id(1), id(2)], cursor: id(2) },
    });
    const once = normalize(route);
    expect(once.panels.cursor).toBeNull();
    expect(normalize(once)).toEqual(once);
  });

  it('pc rides p OWN tier — it can never outlive the list it addresses', () => {
    const stack = Array.from(
      { length: 60 },
      (_, i) => `panel-entity-${i}-abcdefghijklmnopqrstuvwxyz`,
    );
    const route = routeOf({
      panels: { ...emptyPanels(), stack, pinned: ['pin-1'], cursor: stack[0] },
    });
    const { hash, dropped } = build(route);
    expect(hash.length).toBeLessThanOrEqual(MAX_HASH_LENGTH);
    // Whichever way the cap falls, `pc` is never present without its `p`.
    if (!hash.includes('p=')) expect(hash).not.toContain('pc=');
    expect(dropped).not.toContain('cursor');
  });

  /* O1 — a retired `r=` link FOLDS. Open to reversal on review; see the PR. */
  it('an old r= link folds its TOP onto p, so the destination survives', () => {
    const { route, dropped } = parse(
      `#/s/${SPACE}/home?p=${id(1)}.${id(2)}&r=${id(3)}.${id(4)}`,
    );
    // `r`'s top is what that third panel was actually showing; it becomes the
    // end of the Trail, and an absent `pc` lands the viewer exactly there.
    expect(route?.panels.stack).toEqual([id(1), id(2), id(4)]);
    expect(route?.panels.cursor).toBeNull();
    // The rest of `r` goes silently: nothing was lost, so nothing is announced.
    expect(dropped).toEqual([]);
  });

  it('a folded r top already on the Trail is not doubled, and a malformed r is silent', () => {
    const already = parse(`#/s/${SPACE}/home?p=${id(1)}.${id(2)}&r=${id(2)}`);
    expect(already.route?.panels.stack).toEqual([id(1), id(2)]);
    expect(already.dropped).toEqual([]);

    const malformed = parse(`#/s/${SPACE}/home?p=${id(1)}&r=`);
    expect(malformed.route?.panels.stack).toEqual([id(1)]);
    expect(malformed.dropped).toEqual([]);
  });

  /* The fold's promise is "the link opens on exactly the entity it named".
     When `r`'s top is ALREADY on `p` below its top, appending would repeat an
     entity the Trail cannot hold twice — so the fold SEEKS, which is the same
     rule a live revisit follows (`trailPush`). Before this, the case
     silently opened on `p`'s top instead: the centre, not the panel. */
  it('a folded r top already on p but BELOW its top seeks the cursor there', () => {
    const { route, dropped } = parse(`#/s/${SPACE}/home?p=${id(1)}.${id(2)}&r=${id(1)}`);
    expect(route?.panels.stack).toEqual([id(1), id(2)]);
    expect(route?.panels.cursor).toBe(id(1));
    expect(dropped).toEqual([]);
    const canonical = normalize(route!);
    expect(canonical.panels.cursor).toBe(id(1));
    expect(build(canonical).hash).toContain(`pc=${id(1)}`);

    // `pc` is the current vocabulary and outranks a retired one: a hand-built
    // link carrying both keeps the position it states.
    const both = parse(`#/s/${SPACE}/home?p=${id(1)}.${id(2)}.${id(3)}&r=${id(1)}&pc=${id(2)}`);
    expect(both.route?.panels.cursor).toBe(id(2));
  });

  it('build never emits r= again', () => {
    const route = normalize(
      routeOf({ panels: { ...emptyPanels(), stack: [id(1), id(2)], cursor: id(1) } }),
    );
    expect(build(route).hash).not.toMatch(/[?&]r=/);
  });
});

describe('the chat subject param `?about=`', () => {
  /* "Chat about this" is a NAVIGATION, not a command: `chat.start` needs a
     teammate, a model and a mode, and a row's action cluster has nowhere to
     ask for them. So the verb binds the subject into the address and the
     composer commits it — which is why the subject has to survive a reload
     and a paste, and therefore has to be a route token rather than state. */

  it('parses a subject on the bare composer address', () => {
    const { route, dropped } = parse(`#/s/${SPACE}/home/chat?about=${id(9)}`);
    expect(dropped).toEqual([]);
    expect(route?.target).toEqual({
      view: 'home',
      root: { type: 'chats', threadId: null, aboutId: id(9) },
    });
  });

  it('round-trips through build, and keeps the `/chat` segment to carry it', () => {
    const route = routeOf({
      target: { view: 'home', root: { type: 'chats', threadId: null, aboutId: id(9) } },
    });
    const { hash, dropped } = build(normalize(route));
    expect(dropped).toEqual([]);
    /* Bare `/home` reads NEITHER `stage` nor `about`, so collapsing a subject-
       bearing root to it would silently drop the subject — the same reason the
       stage keeps the segment. `normalize` has to agree, or the canonical form
       and the parsed form disagree about what the link said. */
    expect(hash).toContain('/home/chat');
    expect(hash).toContain(`about=${id(9)}`);
    expect(parse(hash).route?.target).toEqual(route.target);
  });

  it('survives normalization: a subject-bearing root is NOT the bare Home form', () => {
    const route = routeOf({
      target: { view: 'home', root: { type: 'chats', threadId: null, aboutId: id(9) } },
    });
    expect(normalize(route).target).toEqual(route.target);
    // …while a root with neither a thread, a stage nor a subject still is.
    const bare = routeOf({ target: { view: 'home', root: { type: 'chats', threadId: null } } });
    expect(normalize(bare).target).toEqual({ view: 'home' });
  });

  it('LOSSY-TOLERANT: a value that is not plausibly an id is silently ignored', () => {
    /* A SHAPE GATE, not a validation — the route layer cannot know whether an
       entity exists. It exists so a pasted `?about=hello` does not travel into
       a composer as a subject; a subject that no longer exists is the screen's
       to render honestly. */
    for (const raw of ['about=hello', 'about=', 'about=%ZZ', 'about=../etc']) {
      const { route, dropped } = parse(`#/s/${SPACE}/home/chat?${raw}`);
      expect(dropped).toEqual([]);
      expect(route?.target).toEqual({ view: 'home', root: { type: 'chats', threadId: null } });
    }
  });

  it('rides alongside a thread and a stage without displacing either', () => {
    // Parse KEEPS it on a thread address (round-trip fidelity, the preserve
    // rule); the Home screen is what ignores it once a thread is selected,
    // because an open conversation's subject is already decided.
    const { route } = parse(`#/s/${SPACE}/home/chat/${id(1)}?stage=fleet&about=${id(9)}`);
    expect(route?.target).toEqual({
      view: 'home',
      root: { type: 'chats', threadId: id(1), stage: 'fleet', aboutId: id(9) },
    });
  });
});

describe('the Cockpit stage param `?stage=`', () => {
  /* REPLACES `?graph=full` and `?gf=`. The Cockpit ruling retires the
     fullscreen graph dialog and the facet rail that edited `gf`, and both
     stages that remain are ordinary occupants of region B. The lossy-tolerant
     parse is inherited verbatim, because a stale link to the retired
     parameters must degrade to the plain conversation rather than announce
     that it once meant something. */

  it('parses each stage on an addressed conversation', () => {
    for (const stage of ['fleet', 'graph'] as const) {
      const { route, dropped } = parse(`#/s/${SPACE}/home/chat/${id(1)}?stage=${stage}`);
      expect(dropped).toEqual([]);
      expect(route?.target).toEqual({
        view: 'home',
        root: { type: 'chats', threadId: id(1), stage },
      });
    }
  });

  it('round-trips through build, with and without a thread', () => {
    for (const threadId of [id(1), null]) {
      for (const stage of ['fleet', 'graph'] as const) {
        const route = routeOf({
          target: { view: 'home', root: { type: 'chats', threadId, stage } },
        });
        const { hash, dropped } = build(normalize(route));
        expect(dropped).toEqual([]);
        expect(hash).toContain(`stage=${stage}`);
        expect(parse(hash).route?.target).toEqual(route.target);
      }
    }
  });

  it('LOSSY-TOLERANT: an unknown value is silently ignored — no drop, no crash', () => {
    for (const raw of ['stage=weird', 'stage=', 'stage=%ZZ']) {
      const { route, dropped } = parse(`#/s/${SPACE}/home/chat/${id(1)}?${raw}`);
      expect(dropped).toEqual([]);
      expect(route?.target).toEqual({
        view: 'home',
        root: { type: 'chats', threadId: id(1) },
      });
    }
  });

  it('BACK-COMPAT: `?graph=full` decodes to the Graph stage, and is never encoded', () => {
    /* Route-token preserve rule, per the coordinator's ruling. Links to
       `?graph=full` are in histories and in pasted messages, and the view it
       named still exists — it is a stage now. So an old link lands on the
       thing it asked for, while `build` emits only `?stage=`, letting the
       alias fade from every URL the app produces without breaking the ones it
       already handed out. */
    const { route, dropped } = parse(`#/s/${SPACE}/home/chat/${id(1)}?graph=full`);
    expect(dropped).toEqual([]);
    expect(route?.target).toEqual({
      view: 'home',
      root: { type: 'chats', threadId: id(1), stage: 'graph' },
    });
    // Decode-only: re-encoding that route emits the new spelling, not the old.
    const { hash } = build(normalize(routeOf({ target: route!.target })));
    expect(hash).toContain('stage=graph');
    expect(hash).not.toContain('graph=full');
  });

  it('`?stage=` WINS over the alias when a link carries both', () => {
    const { route } = parse(`#/s/${SPACE}/home/chat/${id(1)}?stage=fleet&graph=full`);
    expect(route?.target).toEqual({
      view: 'home',
      root: { type: 'chats', threadId: id(1), stage: 'fleet' },
    });
  });

  it('`?gf=` dies undecoded — it addressed a rail that no longer exists', () => {
    /* Unlike `graph`, this has nothing to alias TO: it was opaque at this
       layer by design and named a facet rail the Cockpit ruling retired.
       Asserting it stops a later reader from reviving a filter vocabulary to
       honour its own URL. */
    for (const raw of ['gf=k%3Atask%3Bm', 'gf=']) {
      const { route, dropped } = parse(`#/s/${SPACE}/home/chat/${id(1)}?${raw}`);
      expect(dropped).toEqual([]);
      expect(route?.target).toEqual({
        view: 'home',
        root: { type: 'chats', threadId: id(1) },
      });
    }
  });

  it('normalize still collapses a bare chats root, but never one holding a stage', () => {
    const bare = routeOf({
      target: { view: 'home', root: { type: 'chats', threadId: null } },
    });
    expect(normalize(bare).target).toEqual({ view: 'home' });
    const staged = routeOf({
      target: { view: 'home', root: { type: 'chats', threadId: null, stage: 'fleet' } },
    });
    expect(normalize(staged).target).toEqual({
      view: 'home',
      root: { type: 'chats', threadId: null, stage: 'fleet' },
    });
    // Idempotent, as normalize must stay.
    expect(normalize(normalize(staged))).toEqual(normalize(staged));
  });

  it('bare /home never grows the param — only the /chat segment reads it', () => {
    const { route } = parse(`#/s/${SPACE}/home?stage=fleet`);
    expect(route?.target).toEqual({ view: 'home' });
  });
});

describe('craft routes (Craft → Designs)', () => {
  const D = id(41) as EntityId;
  const P = id(42) as EntityId;
  const N = id(43) as EntityId;
  const cases: [string, unknown][] = [
    [`#/s/${SPACE}/craft`, { view: 'craft' }],
    [`#/s/${SPACE}/craft/${D}`, { view: 'craft', craftId: D }],
    [`#/s/${SPACE}/craft/${D}/${P}`, { view: 'craft', craftId: D, pageId: P }],
    [`#/s/${SPACE}/craft/${D}/design`, { view: 'craft', craftId: D, design: true }],
  ];

  it.each(cases)('round-trips %s', (hash, target) => {
    const { route, dropped } = parse(hash);
    expect(dropped).toEqual([]);
    expect(route?.target).toEqual(target);
    expect(build(route!).hash).toBe(hash);
  });

  it('keeps bare /craft as the home: no design key at all', () => {
    expect(parse(`#/s/${SPACE}/craft`).route?.target).toStrictEqual({ view: 'craft' });
  });

  it('cuts the path at the first segment that is not an id', () => {
    expect(parse(`#/s/${SPACE}/craft/${D}/not!an!id/${N}`).route?.target).toEqual({ view: 'craft', craftId: D });
    expect(parse(`#/s/${SPACE}/craft/x`).route?.target).toEqual({ view: 'craft' });
    /* The full design is a craft's. */
    expect(parse(`#/s/${SPACE}/craft/design`).route?.target).toEqual({ view: 'craft' });
  });

  it('builds no page without its design', () => {
    const orphanPage = { ...routeOf(), target: { view: 'craft' as const, pageId: P } };
    expect(build(orphanPage).hash).toBe(`#/s/${SPACE}/craft`);
  });

  it('reads an old nested-page link as the page: a craft page opens inline as a tab', () => {
    expect(parse(`#/s/${SPACE}/craft/${D}/${P}/${N}`).route?.target).toEqual({ view: 'craft', craftId: D, pageId: P });
  });
});

// ---------------------------------------------------------------------------
// D31 — Work's address and the one redirect table
// ---------------------------------------------------------------------------

describe('Home (the tabs view) — /home is canonical, /work and /tabs permanent aliases', () => {
  const A = '01a11195-aaaa-7bbb-8ccc-000000000001';

  it('builds /home, bare and with ?tab=', () => {
    expect(build(defaultRoute(SPACE, { view: 'tabs' })).hash).toBe(`#/s/${SPACE}/home`);
    expect(build(defaultRoute(SPACE, { view: 'tabs', tab: A as never })).hash).toBe(`#/s/${SPACE}/home?tab=${A}`);
  });

  it('round-trips /home?tab=', () => {
    const hash = `#/s/${SPACE}/home?tab=${A}`;
    const { route } = parse(hash);
    expect(route?.target).toEqual({ view: 'tabs', tab: A });
    expect(build(route!).hash).toBe(hash);
  });

  it('round-trips bare /home on the three-mode desktop (homeAsTabs), no redirect', () => {
    const hash = build(defaultRoute(SPACE, { view: 'tabs' })).hash;
    expect(hash).toBe(`#/s/${SPACE}/home`);
    const route = homeAsTabs(parse(hash).route!);
    expect(route.target).toEqual({ view: 'tabs' });
    expect(workRedirectOf(route)).toBeNull();
    expect(build(route).hash).toBe(hash);
  });

  it('keeps bare /home as the shared Home target where the phone and legacy desktop read it', () => {
    expect(parse(`#/s/${SPACE}/home`).route?.target).toEqual({ view: 'home' });
  });

  it('homeAsTabs leaves a /home that carries anything (or names a root) to the redirect', () => {
    for (const path of [`/home?p=${A}`, `/home?pin=${A}`, '/home/k/docs', '/home/chat']) {
      const { route } = parse(`#/s/${SPACE}${path}`);
      expect(homeAsTabs(route!)).toBe(route);
    }
  });

  it('reads /home?tab=X&p=B back as written — X stays the active tab and the trail rides along', () => {
    const B = '01a11195-aaaa-7bbb-8ccc-000000000002';
    const hash = `#/s/${SPACE}/home?tab=${A}&p=${B}`;
    const { route } = parse(hash);
    expect(route?.target).toEqual({ view: 'tabs', tab: A });
    expect(route?.panels.stack).toEqual([B]);
    expect(workRedirectOf(route!)).toBeNull();
    expect(build(route!).hash).toBe(hash);
  });

  it.each(['work', 'tabs'])('decodes /%s to the same route, and builds it back as /home', (alias) => {
    const { route } = parse(`#/s/${SPACE}/${alias}?tab=${A}`);
    expect(route?.target).toEqual({ view: 'tabs', tab: A });
    expect(build(route!).hash).toBe(`#/s/${SPACE}/home?tab=${A}`);
  });

  it('leaves /home/k/{slug} and /home/chat as the retired Home roots', () => {
    expect(parse(`#/s/${SPACE}/home/k/docs`).route?.target.view).toBe('home');
    expect(parse(`#/s/${SPACE}/home/chat`).route?.target.view).toBe('home');
  });

  it('leaves the old /workspace decoding as itself (the phone keeps its card; the desktop redirects)', () => {
    expect(parse(`#/s/${SPACE}/workspace`).route?.target).toEqual({ view: 'workspace' });
  });
});

describe('workRedirectOf — every retired desktop address lands in Work', () => {
  const A = '01a11195-aaaa-7bbb-8ccc-000000000001';
  const B = '01a11195-aaaa-7bbb-8ccc-000000000002';
  const C = '01a11195-aaaa-7bbb-8ccc-000000000003';
  const redirectOf = (path: string) => workRedirectOf(parse(`#/s/${SPACE}${path}`).route!);

  it('bare /home and the bare space → Home (tabs), nothing opened', () => {
    for (const path of ['', '/home']) {
      expect(redirectOf(path)).toMatchObject({ to: { view: 'tabs' }, open: [], activate: null, browserSlug: null });
    }
  });

  it('a pre-D31 /home?p= trail → its ids as tabs', () => {
    const B2 = '01a11195-aaaa-7bbb-8ccc-000000000002';
    expect(redirectOf(`/home?p=${B2}`)).toMatchObject({ to: { view: 'tabs' }, open: [B2], activate: B2 });
  });

  it('/home/k/{slug} → Work with that browser kind', () => {
    expect(redirectOf('/home/k/docs')).toMatchObject({ to: { view: 'tabs' }, browserSlug: 'docs', onlyForWorkKinds: false });
  });

  it('/home/chat/{id} → that chat as the active tab', () => {
    expect(redirectOf(`/home/chat/${A}`)).toMatchObject({ open: [A], activate: A, trail: [] });
  });

  it('/home/chat?about={id} → the subject as a tab with a new chat in its dock', () => {
    expect(redirectOf(`/home/chat?about=${A}`)).toMatchObject({ open: [A], activate: A, chat: { thread: 'new' } });
  });

  it('/home/chat?stage=graph → Observe; ?stage=fleet → Work on Sessions', () => {
    expect(redirectOf('/home/chat?stage=graph')?.to).toEqual({ view: 'graph' });
    expect(redirectOf('/home/chat?stage=fleet')).toMatchObject({ to: { view: 'tabs' }, browserSlug: 'sessions' });
  });

  it("Home's trail (p + pc) → the cursor's entity as the tab, the hops before it as its trail", () => {
    expect(redirectOf(`/home?p=${A}.${B}.${C}&pc=${B}`)).toMatchObject({ activate: B, trail: [A], open: [A, B, C] });
    expect(redirectOf(`/home?p=${A}.${B}`)).toMatchObject({ activate: B, trail: [A] });
  });

  it('the old Work: ?p and ?pin all open, the top of the stack activates', () => {
    expect(redirectOf(`/workspace?p=${A}.${B}&pin=${C}`)).toMatchObject({ open: [C, A, B], activate: B });
    expect(redirectOf('/workspace')).toMatchObject({ to: { view: 'tabs' }, open: [], activate: null });
  });

  it('the old Work: ?session= and the ca/ct chat slot open as tabs', () => {
    expect(redirectOf(`/workspace?session=${A}`)).toMatchObject({ open: [A], activate: A });
    expect(redirectOf(`/workspace?ca=${A}&ct=${B}`)).toMatchObject({ open: [A], activate: A, chat: { thread: B } });
  });

  it('/board and /board-v2 → Work', () => {
    expect(redirectOf('/board')).toMatchObject({ to: { view: 'tabs' }, open: [] });
    expect(redirectOf('/board-v2')).toMatchObject({ to: { view: 'tabs' }, open: [] });
  });

  it('k/{slug} and e/{id} redirect only for kinds Work hosts (the caller checks)', () => {
    expect(redirectOf('/k/tasks')).toMatchObject({ browserSlug: 'tasks', onlyForWorkKinds: true });
    expect(redirectOf(`/e/${A}`)).toMatchObject({ open: [A], activate: A, onlyForWorkKinds: true });
    expect(redirectOf(`/e/${A}?full=1`)).toMatchObject({ open: [A], activate: A, onlyForWorkKinds: true });
  });

  it('is null for every place that stays: Work, Design, Observe, inbox, settings, help, new-session', () => {
    for (const path of ['/work', '/tabs', '/craft', '/graph', '/inbox', '/settings', '/settings/projects', '/help', '/new-session', '/work-v2']) {
      expect(redirectOf(path)).toBeNull();
    }
  });
});

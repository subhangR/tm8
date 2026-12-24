/**
 * OBSERVE'S ADDRESSES. The mode's pages have addresses of their own; the graph keeps the one it always had, so every
 * link to it that is already in a chat or a document still opens it.
 */
import { describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { landingOfRoute } from '../domain/nav-targets';
import { destKeyOf, insideTalk } from '../stores/phoneHistory';
import { build, defaultRoute, parse } from './codec';
import { OBSERVE_PAGES, type TalkPlace } from './types';

const SPACE = '019f98a0-1111-2222-3333-444455556666';
const SESSION = '019f98a0-aaaa-bbbb-cccc-444455556666' as EntityId;
const targetOf = (path: string) => parse(`#/s/${SPACE}${path}`).route?.target;

describe('observe addresses', () => {
  it.each([null, ...OBSERVE_PAGES])('keeps the page %s', (page) => {
    const target = { view: 'observe', page } as const;
    const { hash } = build(defaultRoute(SPACE, target));
    expect(hash).toBe(`#/s/${SPACE}/observe${page ? `/${page}` : ''}`);
    expect(parse(hash).route?.target).toEqual(target);
  });

  it('names one session on the page One agent, and only there', () => {
    const target = { view: 'observe', page: 'agent', sessionId: SESSION } as const;
    const { hash } = build(defaultRoute(SPACE, target));
    expect(hash).toBe(`#/s/${SPACE}/observe/agent/${SESSION}`);
    expect(parse(hash).route?.target).toEqual(target);
    expect(targetOf(`/observe/tokens/${SESSION}`)).toEqual({ view: 'observe', page: 'tokens' });
    expect(targetOf('/observe/agent/not an id')).toEqual({ view: 'observe', page: 'agent' });
  });

  describe('Talk', () => {
    const LEAD = `session.${SESSION}`;
    const HELPER = `helper.${SESSION}.a0123456789abcdef`;
    const inTalk = (talk: TalkPlace) => ({ view: 'observe', page: 'talk', talk }) as const;

    it.each<[string, TalkPlace]>([
      [`/observe/talk/earlier`, { view: 'earlier' }],
      // `session` in an address belongs to the panels, so the inside of a session is `in`.
      [`/observe/talk?in=${SESSION}`, { session: SESSION }],
      [`/observe/talk/messages?who=${LEAD.replaceAll('.', '%2E')}&what=task&since=today&words=two%20words%20%26%20more`, { view: 'messages', who: LEAD, what: 'task', since: 'today', words: 'two words & more' }],
      [`/observe/talk/line/${LEAD}/${HELPER}`, { view: 'line', a: LEAD, b: HELPER }],
      [`/observe/talk/line/${LEAD}/${HELPER}?in=${SESSION}&group=helpers%2Epump`, { view: 'line', a: LEAD, b: HELPER, session: SESSION, group: 'helpers.pump' }],
    ])('reads and writes %s', (path, talk) => {
      const { hash } = build(defaultRoute(SPACE, inTalk(talk)));
      expect(hash).toBe(`#/s/${SPACE}${path}`);
      expect(parse(hash).route?.target).toEqual(inTalk(talk));
      expect(parse(hash).route?.panels.session).toBeNull();
    });

    it('is its own first page when the rest of the address says nothing it can show', () => {
      const bare = { view: 'observe', page: 'talk' };
      expect(targetOf('/observe/talk')).toEqual(bare);
      expect(targetOf('/observe/talk/line/somebody/else')).toEqual(bare);
      expect(targetOf(`/observe/talk/line/${LEAD}/${LEAD}`)).toEqual(bare);
      expect(targetOf('/observe/talk/elsewhere')).toEqual(bare);
      expect(targetOf(`/observe/talk?words=${'x'.repeat(201)}&in=`)).toEqual(bare);
      expect(targetOf('/observe/tokens?since=week')).toEqual({ view: 'observe', page: 'tokens' });
    });

    it('is a new place for Back when somebody goes into a group or a list, and not when they choose a conversation or look for something', () => {
      const key = (talk: TalkPlace) => destKeyOf(inTalk(talk));
      const places = [{}, { session: SESSION }, { group: 'task.1' }, { view: 'earlier' }, { view: 'messages' }] as const;
      expect(new Set(places.map(key)).size).toBe(places.length);
      expect(places.map((p) => insideTalk(p).length > 0)).toEqual([false, true, true, true, true]);
      expect(key({ view: 'line', a: LEAD, b: HELPER })).toBe(key({}));
      expect(insideTalk({ view: 'line', a: LEAD, b: HELPER })).toEqual([]);
      expect(key({ view: 'line', a: LEAD, b: HELPER, group: 'task.1' })).toBe(key({ group: 'task.1' }));
      expect(key({ view: 'messages', who: LEAD, words: 'pump', since: 'week', what: 'task' })).toBe(key({ view: 'messages' }));
    });
  });

  it('opens the mode for a page this build does not have, never a wrong page', () => {
    expect(targetOf('/observe/machines')).toEqual({ view: 'observe', page: null });
  });

  it('leaves the graph where it was', () => {
    expect(targetOf('/graph')).toEqual({ view: 'graph' });
    expect(build(defaultRoute(SPACE, { view: 'graph' })).hash).toBe(`#/s/${SPACE}/graph`);
    expect(landingOfRoute({ view: 'graph' })?.target).toEqual({ type: 'view', ref: 'graph' });
  });

  it('is a screen with no seat in the menu, so nothing rewrites its address to the graph', () => {
    expect(landingOfRoute({ view: 'observe', page: 'server' })).toEqual({ target: null, openEntity: null });
  });

  it('is a place of its own on the phone for each page and each session, so Back walks them', () => {
    const keys = [
      destKeyOf({ view: 'observe', page: null }), destKeyOf({ view: 'observe', page: 'server' }), destKeyOf({ view: 'observe', page: 'agent' }),
      destKeyOf({ view: 'observe', page: 'agent', sessionId: SESSION }),
    ];
    expect(new Set(keys).size).toBe(4);
  });
});

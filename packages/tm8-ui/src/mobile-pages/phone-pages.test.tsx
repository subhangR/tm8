// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { Connections, EntityDetail, MessageView } from '@tm8/contract';
import { PhoneEntityPage, PhoneMessages, bodyTextOf, hasPhoneScreen, linkGroupsOf } from '.';

afterEach(cleanup);

const actor = { id: 'm1', kind: 'member', displayName: 'Subhang' };
const summary = (id: string, kind: string, title: string) =>
  ({
    id,
    kind,
    title,
    spaceId: 's',
    parentId: null,
    position: 0,
    visibility: 'space',
    version: 1,
    activityAt: '2026-10-18T00:00:00.000Z',
    createdAt: '2026-10-18T00:00:00.000Z',
    updatedAt: '2026-10-18T00:00:00.000Z',
    deletedAt: null,
    createdBy: actor,
    counters: {},
    state: { kind },
    badges: {},
  }) as never;

const message = (id: string, at: string, body: string): MessageView =>
  ({
    ...(summary(id, 'message', body) as object),
    createdAt: at,
    state: { kind: 'message', anchorId: 'x', rootMessageId: null, author: actor },
    content: { kind: 'message', body, mentions: [], attachments: [] },
    replyCount: 0,
  }) as never;

const connections: Connections = {
  outgoing: [
    {
      type: 'produces',
      direction: 'outgoing',
      label: 'Produces',
      edges: [{ id: 'e1', type: 'produces', source: summary('P', 'pull_request', 'PR'), target: summary('D', 'doc', 'Spec doc') } as never],
    },
  ],
  incoming: [
    {
      type: 'mentions',
      direction: 'incoming',
      label: 'Mentioned by',
      edges: [{ id: 'e2', type: 'mentions', source: summary('T', 'task', 'Fix nav'), target: summary('P', 'pull_request', 'PR') } as never],
    },
  ],
  unresolvedHardDependencyCount: 0,
};

const detail = {
  ...(summary('P', 'pull_request', 'Phone nav PR') as object),
  content: { kind: 'pull_request', description: 'Adds push/pop.' },
  connections,
} as unknown as EntityDetail;

describe('the generic entity page (CONTRACT §5 ruling 7)', () => {
  it('v1 phone screens are chat, doc, task, work_session and artifact; everything else is generic', () => {
    for (const k of ['chat', 'doc', 'task', 'work_session', 'artifact']) expect(hasPhoneScreen(k)).toBe(true);
    for (const k of ['pull_request', 'story', 'message', 'voice_channel', 'c:incident']) expect(hasPhoneScreen(k)).toBe(false);
  });

  it('reads the body from whatever the content calls it', () => {
    expect(bodyTextOf(detail)).toBe('Adds push/pop.');
  });

  it('groups Linked by edge label and points at the OTHER end of each edge', () => {
    const groups = linkGroupsOf(connections);
    expect(groups.map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([
      ['Produces', ['D']],
      ['Mentioned by', ['T']],
    ]);
  });

  it('a Linked row pushes that entity’s page; messages sit under Linked', () => {
    const open = vi.fn();
    const view = render(
      <PhoneEntityPage detail={detail} messages={[message('m1', '2026-10-18T01:00:00Z', 'hello')]} onOpenEntity={open} />,
    );
    const rows = view.getAllByTestId('phone-linked-row');
    fireEvent.click(rows[1]!);
    expect(open).toHaveBeenCalledWith('T', 'task');
    const linked = view.getByTestId('phone-linked');
    const messages = view.getByTestId('phone-messages');
    expect(linked.compareDocumentPosition(messages) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('draws the page’s shape while the read is in flight, never a blank', () => {
    const view = render(<PhoneEntityPage detail={null} onOpenEntity={() => {}} />);
    expect(view.getByTestId('phone-entity-page').getAttribute('aria-busy')).toBe('true');
  });
});

/**
 * An entry opened from a link lands on this page, and it had neither its
 * attachments nor, for a file, the file. A link is how people get here.
 */
describe('pictures and films on the generic page', () => {
  const file = (id: string, name: string, mimeType = 'application/octet-stream') => ({
    ...(summary(id, 'file', name) as object),
    state: { kind: 'file', name, mimeType, sizeBytes: 2048 },
    content: { kind: 'file' },
  });
  const linked = (id: string, source: unknown, target: unknown) => ({ id, type: 'attached_to', source, target });
  const page = (over: object, direction: 'incoming' | 'outgoing', edges: unknown[]) => ({
    ...over,
    connections: {
      outgoing: [],
      incoming: [],
      unresolvedHardDependencyCount: 0,
      [direction]: [{ type: 'attached_to', direction, label: 'attached_to', edges }],
    },
  }) as unknown as EntityDetail;
  const post = { ...(summary('POST', 'c:post', 'A post') as object), content: { kind: 'c:post', fields: {} } };
  const href = (id: string) => `/v2/files/${id}/download`;

  it('shows what is attached to an entry, and opens a film in the player', () => {
    const detail = page(post, 'incoming', [
      linked('e1', file('f-jpg', 'photo.jpg'), post),
      linked('e2', file('f-mp4', 'film.mp4'), post),
    ]);
    const { getByRole, getAllByTestId, getByAltText } = render(
      <PhoneEntityPage detail={detail} downloadHref={href} onOpenEntity={() => {}} />,
    );
    expect(getByAltText('photo.jpg').getAttribute('src')).toBe('/v2/files/f-jpg/download');
    fireEvent.click(getAllByTestId('attachment-item')[1]!);
    const film = getByRole('dialog').querySelector('video')!;
    expect(film.getAttribute('src')).toContain('/v2/files/f-mp4/download');
    expect(film.autoplay).toBe(false);
    // Looking only: nothing here attaches or removes a file.
    expect(getByRole('dialog').querySelector('[data-testid="attachment-detach"]')).toBeNull();
  });

  it.each([['film.mp4', 'video'], ['photo.jpg', 'img']])(
    'shows a file itself on its own page, with the download: %s', (name, tag) => {
      const self = file('f-self', name);
      // The file's own link names it as the source; it must not be listed as its own attachment.
      const { container, queryAllByTestId, getByRole } = render(
        <PhoneEntityPage detail={page(self, 'outgoing', [linked('e1', self, post)])} downloadHref={href} onOpenEntity={() => {}} />,
      );
      expect(container.querySelector(tag)?.getAttribute('src')).toContain('/v2/files/f-self/download');
      expect(getByRole('link', { name: /Download/ }).getAttribute('download')).toBe(name);
      expect(queryAllByTestId('attachment-item')).toHaveLength(0);
    },
  );

  it('adds nothing to a page that has no file', () => {
    const { container, queryByTestId } = render(<PhoneEntityPage detail={detail} downloadHref={href} onOpenEntity={() => {}} />);
    expect(container.querySelector('.pp-media')).toBeNull();
    expect(queryByTestId('attachment-strip')).toBeNull();
  });
});

describe('the Messages section (CONTRACT §5 ruling 8)', () => {
  const five = ['a', 'b', 'c', 'd', 'e'].map((b, i) => message(`m${i}`, `2026-10-18T0${i}:00:00Z`, b));

  it('shows the latest three in reading order, and View all opens the discussion', () => {
    const all = vi.fn();
    const view = render(<PhoneMessages messages={five} onViewAll={all} />);
    expect(view.getAllByTestId('phone-message').map((m) => m.textContent?.slice(-1))).toEqual(['c', 'd', 'e']);
    fireEvent.click(view.getByTestId('phone-messages-all'));
    expect(all).toHaveBeenCalledOnce();
    expect(view.getByTestId('phone-messages-all').textContent).toBe('View all 5');
  });

  it('says so when there are none, and while they load', () => {
    expect(render(<PhoneMessages messages={[]} onViewAll={() => {}} />).getByText('No messages yet.')).toBeTruthy();
    cleanup();
    expect(render(<PhoneMessages messages={undefined} />).getByText('Loading messages…')).toBeTruthy();
  });
});

/** An entry of an added kind says everything in its fields, and this page showed none of them. */
describe('the fields of a kind the space added', () => {
  const entry = (fields: Record<string, unknown>) => ({
    ...(summary('POST', 'c:campaign_post', 'First post') as object),
    content: { kind: 'c:campaign_post', fields },
    connections: { outgoing: [], incoming: [], unresolvedHardDependencyCount: 0 },
  }) as unknown as EntityDetail;
  const rows = (container: HTMLElement) =>
    [...container.querySelectorAll('.pn-fields__row')].map((row) => [row.querySelector('dt')!.textContent, row.querySelector('dd')!.textContent]);

  it('shows every filled field in the order it came, and leaves out the empty ones', () => {
    const { container, getByRole } = render(
      <PhoneEntityPage
        detail={entry({ stage: 'needs approval', format: '', network: 'X', publish_at: null, made_with_ai: false, views: 0 })}
        onOpenEntity={() => {}}
      />,
    );
    expect(getByRole('heading', { level: 1 }).textContent).toBe('First post');
    expect(rows(container)).toEqual([['stage', 'needs approval'], ['network', 'X'], ['made with ai', 'no'], ['views', '0']]);
  });

  it('shows a long text whole, with its paragraphs', () => {
    const caption = Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1}. ${'words '.repeat(16)}`).join('\n\n');
    expect(caption.length).toBeGreaterThan(3000);
    const { container } = render(<PhoneEntityPage detail={entry({ caption })} onOpenEntity={() => {}} />);
    expect(rows(container)).toEqual([['caption', caption]]);
  });

  it('adds nothing for an entry without fields, or for a built-in kind', () => {
    const empty = render(<PhoneEntityPage detail={entry({})} onOpenEntity={() => {}} />);
    expect(empty.container.querySelector('.pn-fields')).toBeNull();
    const builtIn = render(<PhoneEntityPage detail={detail} onOpenEntity={() => {}} />);
    expect(builtIn.container.querySelector('.pp-fields')).toBeNull();
  });
});

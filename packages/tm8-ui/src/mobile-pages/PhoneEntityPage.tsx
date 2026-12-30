/**
 * THE GENERIC ENTITY PAGE (CONTRACT §5 ruling 7, owner 2026-10-18).
 *
 * The phone's v1 screens are chat, doc, task, work_session and artifact. Every
 * other kind opens THIS: what the entity is, what it says, what it links to and
 * what was said about it — and every linked thing is one tap from its own page.
 * It replaces the "no phone screen" toast (audit E3), which told the reader
 * there was nowhere to go after they had already asked to go there.
 *
 * Its pictures, films and files show here as they do on the computer: the same
 * tiles, player and file preview, with the download.
 *
 * Deliberately read-only and registry-blind. A kind that needs verbs keeps
 * them on the entity's action button (EntityFab) where the host has one; a
 * kind that needs a real arrangement earns a v1 screen after a real-phone pass.
 */
import type { ReactNode } from 'react';
import type { Connections, EdgeView, EntityDetail, EntitySummary, MessageView } from '@tm8/contract';
import { BotBlock } from '../bots/BotBlock';
import { KindIcon, getKind } from '../domain';
import { AttachmentStrip } from '../files/AttachmentStrip';
import type { DownloadHref } from '../files/FilesScreen';
import { attachedFiles } from '../files/model';
import { FilePreviewBlock } from '../panels/bodies/GenericBody';
import { phoneTime } from '../mobile-lists/phone-row';
import { useDetailFreshness } from '../panels/detail/freshness';
import { PhoneFields } from './PhoneFields';
import { PhoneLinkRow } from './PhoneLinkRow';
import { PhoneMessages } from './PhoneMessages';
import './phone-page.css';

/** The kinds with a real phone screen in v1 (ruling 7). Everything else is generic. */
export const PHONE_SCREEN_KINDS: ReadonlySet<string> = new Set(['chat', 'doc', 'task', 'work_session', 'artifact']);

/** Pages whose Messages section sits below the body (ruling 8); others list them under Linked.
    A doc left this set on 2026-10-19 (owner ruling): it reads full screen, and its
    discussion is the Messages row on its action button. */
export const MESSAGES_ON_PAGE: ReadonlySet<string> = new Set(['task', 'work_session']);

export function hasPhoneScreen(kind: string): boolean {
  return PHONE_SCREEN_KINDS.has(kind);
}

export interface PhoneEntityPageProps {
  /** Null while the read is in flight. */
  detail: EntityDetail | null | undefined;
  connections?: Connections | undefined;
  messages?: readonly MessageView[] | undefined;
  /** Push a linked entity's page — `openEntityOnPhone`. */
  onOpenEntity: (id: string, kind: string) => void;
  /** Opens the full discussion; absent ⇒ every loaded message is listed. */
  onViewAllMessages?: () => void;
  /**
   * A kind's own page body, drawn under the hero in place of its text (the
   * bridge page, §4.1 Mobile). The host decides from registry data
   * (`phoneBodyFor`), so this page still never asks what a kind is.
   */
  bodySlot?: ReactNode;
  /** Resolves a file's bytes, as on the computer. Absent ⇒ a file says that it cannot be fetched here. */
  downloadHref?: DownloadHref | undefined;
}

/** The text an entity says about itself, whatever its content shape calls it. */
export function bodyTextOf(detail: EntityDetail): string {
  const content = detail.content as unknown as Record<string, unknown> | null;
  for (const key of ['body', 'description', 'summary', 'text']) {
    const value = content?.[key];
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return detail.excerpt ?? '';
}

interface LinkGroup {
  readonly label: string;
  readonly items: readonly EntitySummary[];
}

/** Edge groups → the OTHER end of each edge, grouped by the group's label. */
export function linkGroupsOf(connections: Connections | undefined): LinkGroup[] {
  if (!connections) return [];
  const groups = [...connections.outgoing, ...connections.incoming];
  const out: LinkGroup[] = [];
  for (const group of groups) {
    const items = group.edges
      .map((edge: EdgeView) => (group.direction === 'outgoing' ? edge.target : edge.source))
      .filter((other) => !other.deletedAt && other.kind !== 'message');
    if (items.length > 0) out.push({ label: group.label, items });
  }
  return out;
}

export function PhoneEntityPage(props: PhoneEntityPageProps): ReactNode {
  const { detail } = props;
  /* As on the computer: when somebody else edits what is open here, it is read again. */
  useDetailFreshness(detail?.id);
  if (!detail) {
    return (
      <div className="pp" data-testid="phone-entity-page" aria-busy="true">
        <div className="pp-hero">
          <span className="pp-sk pp-sk--eyebrow" />
          <span className="pp-sk pp-sk--title" />
          <span className="pp-sk pp-sk--line" />
        </div>
      </div>
    );
  }
  const config = getKind(detail.kind);
  const now = Date.now();
  const body = bodyTextOf(detail);
  const groups = linkGroupsOf(props.connections ?? detail.connections);
  const author = detail.createdBy?.displayName;
  const previews = (config.panel.blocks ?? []).some((b) => b.block === 'file-preview');
  const bot = (config.panel.blocks ?? []).some((b) => b.block === 'bot');
  const state = detail.state as unknown as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  /* A file's own links to what it is attached to name the file itself; it is not its own attachment. */
  const files = attachedFiles(detail).filter((file) => file.fileEntityId !== detail.id);
  return (
    <article className="pp" data-testid="phone-entity-page" data-kind={detail.kind}>
      <header className="pp-hero">
        <span className="pp-eyebrow">
          <KindIcon kind={detail.kind} size={14} />
          {config.label}
        </span>
        {/* A kind with its own page body (the bridge page) draws its own title
            line; repeating it here read as the same name twice (#1448 review).
            The heading stays for screen readers, and the byline goes. */}
        <h1 className={props.bodySlot ? 'pp-title pp-title--sr' : 'pp-title'}>{detail.title || 'Untitled'}</h1>
        {props.bodySlot ? null : <p className="pp-meta">
          {author ? <span>{author}</span> : null}
          <span>
            updated <time dateTime={detail.updatedAt}>{phoneTime(detail.updatedAt, now)}</time>
          </span>
        </p>}
      </header>
      {bot ? (
        <section className="pp-media" aria-label="Bot">
          <BotBlock name={detail.title} model={text(state.model)} avatar={text(state.avatar)} />
        </section>
      ) : null}
      <PhoneFields detail={detail} />
      {props.bodySlot ? <div className="pp-kindbody" data-testid="phone-kind-body">{props.bodySlot}</div> : body ? <div className="pp-body">{body}</div> : null}
      {/* The same preview, tiles and player as on the computer, only to be looked at. */}
      {previews ? (
        <section className="pp-media" aria-label="Preview">
          <FilePreviewBlock key={detail.id} detail={detail} downloadHref={props.downloadHref} />
        </section>
      ) : null}
      {files.length > 0 ? (
        <section className="pp-media" aria-label="Attachments">
          <AttachmentStrip anchorId={detail.id} files={files} downloadHref={props.downloadHref} />
        </section>
      ) : null}
      <section className="pp-sec" aria-label="Linked" data-testid="phone-linked">
        <h2 className="pp-sec__h">Linked</h2>
        {groups.length === 0 ? (
          <p className="pp-quiet">Nothing linked.</p>
        ) : (
          groups.map((group, gi) => (
            <div key={`${group.label}:${gi}`} className="pp-grp">
              <h3 className="pp-grp__h">{group.label}</h3>
              <ul className="pp-links">
                {group.items.map((item) => (
                  <li key={item.id}>
                    {/* An edge's endpoint is a summary whose state may be partial,
                        so the row reads only the facts every summary carries. */}
                    <PhoneLinkRow
                      kind={item.kind}
                      title={item.title}
                      at={item.activityAt || item.updatedAt}
                      now={now}
                      onOpen={() => props.onOpenEntity(item.id, item.kind)}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
      {/* Other kinds list messages UNDER Linked (ruling 8). */}
      <PhoneMessages
        messages={props.messages}
        {...(props.onViewAllMessages ? { onViewAll: props.onViewAllMessages } : {})}
      />
    </article>
  );
}

/**
 * MORE, of a chat on the phone: the messages people leave on it, and what it is linked with. A laptop has both in the
 * strip beside the tab. Here they are behind the one word at the right end of the bar with the chat's name, the same on
 * both of its addresses (`e/{id}?origin=chats` and `home/chat/{id}`).
 *
 * One sheet: two rows with their numbers, and what was pressed takes the place of the rows. Closing it leads back to the
 * chat; what is opened from it is a page of its own, over the chat.
 */
import { useEffect, useMemo, useState } from 'react';
import type { EntityId } from '@tm8/contract';
import { VIEW_ART, WORDS } from '../domain';
import { EmptyState, Row, Rows, VectorIcon } from '../kit';
import { MobileSheet } from '../mobile';
import { countConnections, countMessages } from '../panels';
import { ConnectionsTab } from '../panels/detail/tabs';
import { channelFeedPortFromGateData } from './channel-feed-port';
import { conversationSurfaceFor } from './conversationSurface';
import { graphSurfaceFor } from './graphSurface';
import type { GateData } from './useGateData';

const LINK_ART = ['M6.5 9.5l3-3', 'M7 4.5l1.2-1.2a2.6 2.6 0 0 1 3.7 3.7L10.7 8.2', 'M9 11.5l-1.2 1.2a2.6 2.6 0 0 1-3.7-3.7L5.3 7.8'];

export interface ChatMoreProps {
  data: GateData & { pull?: (id: string) => void };
  chatId: EntityId;
  viewerMemberId?: string | null | undefined;
  /** Opens the page of what is pressed in here, over the chat, and closes this sheet after it. */
  onOpenEntity(id: EntityId): void;
  onDismiss(): void;
}

export function ChatMore({ data, chatId, viewerMemberId, onOpenEntity, onDismiss }: ChatMoreProps) {
  const [shown, setShown] = useState<'messages' | 'links' | null>(null);
  const detail = data.detailOf(chatId);
  const { pull } = data;
  useEffect(() => {
    if (!detail) pull?.(chatId);
  }, [detail, pull, chatId]);
  const channelFeedPort = useMemo(() => channelFeedPortFromGateData(data, viewerMemberId), [data, viewerMemberId]);
  const title = shown === 'messages' ? 'Messages' : shown === 'links' ? 'Links' : WORDS.more;

  return (
    <MobileSheet title={title} size={shown === null ? 'content' : shown === 'messages' ? 'full' : 'default'} onDismiss={onDismiss} testId="chat-more">
      {!detail ? (
        <div className="mobile-new-rows"><EmptyState>Loading</EmptyState></div>
      ) : shown === 'messages' ? (
        conversationSurfaceFor(detail, chatId, {
          seam: data.seam,
          spaceId: data.spaceId,
          connection: data.connection,
          livenessOf: data.livenessOf,
          channelFeedPort,
          viewerMemberId,
          nodeKey: data.nodeKey,
          skillOptions: data.skillOptions,
          onOpenEntity,
          onSwitchToTerminal: onDismiss,
        }, 'discussion')
      ) : shown === 'links' ? (
        <ConnectionsTab
          detail={detail}
          connections={data.connectionsOf(chatId)}
          onOpenEntity={(id) => onOpenEntity(id as EntityId)}
          graph={graphSurfaceFor(data.seam, chatId, data.livenessOf, (id) => onOpenEntity(id as EntityId))}
        />
      ) : (
        <div className="mobile-new-rows">
          <Rows label={WORDS.more}>
            <Row lead={<VectorIcon paths={VIEW_ART.messages} size={20} />} title="Messages" aside={String(countMessages(detail, data.messagesOf(chatId)))} onOpen={() => setShown('messages')} testId="chat-more-messages" />
            <Row lead={<VectorIcon paths={LINK_ART} size={20} />} title="Links" aside={String(countConnections(detail, data.connectionsOf(chatId)))} onOpen={() => setShown('links')} testId="chat-more-links" />
          </Rows>
        </div>
      )}
    </MobileSheet>
  );
}

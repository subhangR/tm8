/**
 * THE CRAFT'S CHAT ON A PHONE: the desktop's own (`CraftChatPane`), in a sheet
 * over the craft. It opens on the newest chat about this craft, or on a new
 * one, with the text in its composer. The person sends it, or does not.
 */
import { useEffect, useState } from 'react';
import type { EntityId } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { readChatsAbout } from '../entity-chat/chatsAbout';
import { MobileSheet } from '../mobile';
import { CraftChatPane, type CraftChatPaneProps } from './CraftChatPane';

/** What the shell knows and a chat needs. */
export type CraftChatHost = Pick<CraftChatPaneProps, 'spaceId' | 'nodeKey' | 'bridge' | 'skillOptions' | 'viewerName' | 'viewerId'>;

export interface PhoneCraftChatProps {
  host: CraftChatHost;
  seam: Seam;
  craftId: EntityId;
  text: string;
  onOpenEntity(id: EntityId): void;
  onDismiss(): void;
}

const noop = () => undefined;

export function PhoneCraftChat({ host, seam, craftId, text, onOpenEntity, onDismiss }: PhoneCraftChatProps) {
  /** The chat on the screen: null is a new one, undefined not known yet. */
  const [threadId, setThreadId] = useState<EntityId | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void readChatsAbout(seam, craftId).then((chats) => live && setThreadId(chats[0]?.id ?? null));
    return () => {
      live = false;
    };
  }, [seam, craftId]);
  return (
    <MobileSheet title="Chat" size="full" onDismiss={onDismiss} testId="phone-craft-chat">
      {threadId === undefined ? <p className="crf-empty" role="status">Loading the chat…</p> : (
        <CraftChatPane
          {...host}
          seam={seam}
          craftId={craftId}
          composerSeed={{ text, nonce: 1 }}
          requestedThreadId={threadId}
          onSelectionChange={setThreadId}
          onThreadsChange={noop}
          onPrompt={noop}
          onOpenEntity={onOpenEntity}
          compact
        />
      )}
    </MobileSheet>
  );
}

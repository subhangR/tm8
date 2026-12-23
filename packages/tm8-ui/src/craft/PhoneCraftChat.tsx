/**
 * THE CRAFT'S CHAT ON A PHONE: the desktop's own (`CraftChatPane`), in a sheet
 * over the craft. It opens on the newest chat with the craft's agent about this
 * craft, as the desktop does, or on a new one, with the text in its composer.
 * The person sends it, or does not: what they typed is there when they return.
 */
import { useEffect, useMemo, useState } from 'react';
import type { EntityId } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { storedComposerDrafts } from '../chat-home/stored-drafts';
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
  const drafts = useMemo(() => storedComposerDrafts(host.viewerId ?? 'anonymous', craftId), [host.viewerId, craftId]);
  /** The chat on the screen, null for a new one; and the text for it, unless its composer still has it. */
  const [chat, setChat] = useState<{ id: EntityId | null; seed: CraftChatPaneProps['composerSeed'] } | null>(null);
  useEffect(() => {
    let live = true;
    void readChatsAbout(seam, craftId).then((chats) => {
      if (!live) return;
      const id = chats.find((one) => one.mode === 'craft')?.id ?? null;
      setChat({ id, seed: drafts.read(id ?? 'new-thread')?.includes(text.trim()) ? undefined : { text, nonce: 1 } });
    });
    return () => {
      live = false;
    };
  }, [seam, craftId, text, drafts]);
  return (
    <MobileSheet title="Chat" size="full" onDismiss={onDismiss} testId="phone-craft-chat">
      {chat === null ? <p className="crf-empty" role="status">Loading the chat…</p> : (
        <CraftChatPane
          {...host}
          seam={seam}
          craftId={craftId}
          composerSeed={chat.seed}
          composerDrafts={drafts}
          requestedThreadId={chat.id}
          onSelectionChange={(id) => setChat((now) => now && { ...now, id })}
          onThreadsChange={noop}
          onPrompt={noop}
          onOpenEntity={onOpenEntity}
          compact
        />
      )}
    </MobileSheet>
  );
}

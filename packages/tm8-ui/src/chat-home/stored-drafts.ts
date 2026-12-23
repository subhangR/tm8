import { readDraft, writeDraft, type ChatStateKeyParts } from '../channel-screen/chat-store';
import type { ComposerDraftStore } from './ChatHomeScreen';

/**
 * THE WORDS IN THE COMPOSER OF A CHAT ABOUT AN ENTITY, for a host whose chat comes and goes: in this browser, by viewer
 * and thread. A chat that is not made yet is kept by its subject, so its words cannot follow the viewer to another
 * entity's new chat.
 */
export function storedComposerDrafts(viewerMemberId: string, about: string): ComposerDraftStore {
  const storage = typeof window === 'undefined' ? null : window.localStorage;
  const partsOf = (threadKey: string): ChatStateKeyParts => ({
    viewerMemberId,
    sessionId: threadKey === 'new-thread' ? `about:${about}` : threadKey,
    filter: 'workspace-chat-composer',
  });
  return {
    read: (threadKey) => readDraft(storage, partsOf(threadKey)).newMessage || undefined,
    write: (threadKey, value) =>
      writeDraft(storage, partsOf(threadKey), { newMessage: value, replies: {}, updatedAt: new Date().toISOString() }),
  };
}

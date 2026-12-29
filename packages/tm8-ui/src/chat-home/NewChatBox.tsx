/**
 * THE BOX OF A NEW CHAT, ALONE, for a page that is not a chat: Home shows it under what
 * needs the person. It is the chat's own box, not a second kind: the same part, the same
 * size (840 by 110, 366 by 120 on a phone), the same choices in it.
 *
 * - No conversation, no question over it, no heading. It fills the column it stands in.
 * - Quiet until somebody begins: ＋, who answers and the model stand there in a low
 *   voice; the project and Jev come with the first press or letter.
 * - The words live on the page. One press there turns the same words into something else
 *   ("Start an agent"), and nothing typed is lost on the way there or back.
 * - It takes the keyboard only when the page says so (`autoFocus`).
 * - Enter starts the chat with the teammate shown, and `onStarted` has its id; the page
 *   opens it. When it does not start, the box says why right under it, and the words are
 *   back in it.
 */
import { useMemo, useRef } from 'react';
import type { EntityId } from '@tm8/contract';
import { ChatHomeSurface, type ChatHomeSurfaceProps } from './ChatHomeSurface';
import type { ComposerDraftStore } from './ChatHomeScreen';

export interface NewChatBoxProps extends Pick<ChatHomeSurfaceProps, 'seam' | 'spaceId' | 'nodeKey' | 'bridge' | 'skillOptions' | 'viewerName' | 'viewerId' | 'onOpenEntity'> {
  text: string;
  onTextChange: (text: string) => void;
  /** The first message is sent and its chat exists. */
  onStarted: (chatId: EntityId) => void;
  /** Right after a press that turned the page to this box: the caret goes behind the words. */
  autoFocus?: boolean;
}

export function NewChatBox({ text, onTextChange, onStarted, autoFocus = false, ...surface }: NewChatBoxProps) {
  const page = useRef({ text, onTextChange, onStarted });
  page.current = { text, onTextChange, onStarted };
  const words = useMemo<ComposerDraftStore>(() => ({
    live: true,
    read: () => page.current.text,
    write: (_chat, next) => {
      page.current.text = next;
      page.current.onTextChange(next);
    },
  }), []);
  const onlyBox = useMemo(() => ({ autoFocus, onStarted: (chatId: EntityId) => page.current.onStarted(chatId) }), [autoFocus]);
  return <ChatHomeSurface {...surface} soloConversation coldStart="composer" routeThreadId={null} composerDrafts={words} onlyBox={onlyBox} />;
}

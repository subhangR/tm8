/**
 * THE CHAT BOX ON HOME: the one of a new chat tab, with everything in it (files,
 * connections, the teammate, the folder, Ask Jev, the model and how hard it
 * thinks). The chat begins where it is sent from, and goes on in a tab of its own
 * with the same screen, so that nothing is read twice (`keptChatSurface.tsx`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EntityId } from '@tm8/contract';
import { ChatHomeSurface } from '../../chat-home/ChatHomeSurface';
import { KeptChatDraft, useKeptChatStore } from '../../chat-home/keptChatSurface';
import { nodeKeyOf } from '../../data/launch-cache';
import { useWorkspace } from './context';

/** How the keeper knows a screen that Home holds. Each time Home is opened it holds a new one. */
export const HOME_CHAT = 'home-chat:';
let opened = 0;

export function HomeChat() {
  const { gate, spaceId } = useWorkspace();
  const { seam, skillOptions } = gate.data;
  const { openEntity } = gate.home.doors;
  const nodeKey = nodeKeyOf(gate.serverBaseUrl);
  const kept = useKeptChatStore();
  const [place] = useState(() => `${HOME_CHAT}${opened += 1}`);
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const open = useRef(openEntity);
  open.current = openEntity;
  const onThreadSelected = useCallback((id: EntityId | null) => {
    /* Whoever has gone on to something else is not taken away from it. The chat is in the list. */
    if (!id || !here.current) return;
    kept?.bind(place, id);
    open.current(id, 'chat');
  }, [kept, place]);
  const surface = useMemo(() => (
    <ChatHomeSurface seam={seam} spaceId={spaceId} nodeKey={nodeKey} skillOptions={skillOptions} soloConversation coldStart="composer" onThreadSelected={onThreadSelected} />
  ), [seam, spaceId, nodeKey, skillOptions, onThreadSelected]);
  return <div className="tws-home-chat" data-testid="home-chat"><KeptChatDraft tabId={place} surface={surface} /></div>;
}

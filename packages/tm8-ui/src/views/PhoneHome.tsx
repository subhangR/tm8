/**
 * THE TWO PAGES AT HOME'S ADDRESS ON A PHONE: Home itself (`/home`), and over it
 * the chat screen (`/home/chat`). Back leads from the second to the first.
 */
import { useMemo, useState } from 'react';
import { ChatHomeSurface, type ChatHomeSurfaceProps } from '../chat-home';
import { giveFirstWords, PHONE_CHAT, takeFirstWords } from '../chat-home/first-words';
import { HomeScreen, type HomeGate, type HomeLands } from './HomeScreen';
import type { GateData } from './useGateData';

export function PhoneHome({ data, spaceId, gate, openNewChat }: { data: GateData; spaceId: string; gate: HomeGate; openNewChat(): void }) {
  const { doors } = gate;
  const lands = useMemo<HomeLands>(() => ({
    openEntity: (id, kind) => doors.openEntity(id, kind),
    talk: (words) => {
      giveFirstWords(PHONE_CHAT, words);
      openNewChat();
      return true;
    },
  }), [doors, openNewChat]);
  return <HomeScreen shape="phone" data={data} spaceId={spaceId} gate={gate} lands={lands} />;
}

/** `fresh`: a new chat was asked for, or its first words were sent from Home. Otherwise the last chat there was opens. */
export function PhoneChat({ fresh, ...screen }: ChatHomeSurfaceProps & { fresh: boolean }) {
  const [start] = useState(() => {
    const words = takeFirstWords(PHONE_CHAT);
    return {
      coldStart: words !== null || fresh ? 'composer' as const : 'latest' as const,
      ...(words === null ? {} : { composerSeed: { text: words, nonce: 1, send: true } }),
    };
  });
  return <ChatHomeSurface {...screen} {...start} />;
}

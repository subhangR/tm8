/**
 * TALK, a page of Observe: what agents write to each other. It opens with who talks now, as one graph, and one conversation
 * (`Home.tsx`). What is older (`Earlier.tsx`) and every message with its search (`Messages.tsx`) are one press away.
 */
import { useMemo } from 'react';
import type { TalkPlace } from '../../routes/types';
import { Earlier } from './Earlier';
import { Home } from './Home';
import { Messages } from './Messages';
import { Room, type TalkRoom } from './room';
import './talk.css';

const NOWHERE: TalkPlace = {};

export interface TalkPageProps extends Omit<TalkRoom, 'place' | 'go'> {
  place: TalkPlace | undefined;
  onOpen: TalkRoom['go'];
}
export function TalkPage({ reads, me, place = NOWHERE, onOpen, openEntity, phone }: TalkPageProps) {
  const room = useMemo<TalkRoom>(() => ({ reads, me, place, go: onOpen, openEntity, phone }), [reads, me, place, onOpen, openEntity, phone]);
  // A conversation that is chosen stands on the first screen.
  const list = place.view === 'line' ? undefined : place.view;
  return (
    <Room.Provider value={room}>
      <div className="tk-page" data-view={list ?? 'now'}>
        {list === 'earlier' ? <Earlier /> : list === 'messages' ? <Messages /> : <Home key={`${place.group} ${place.session}`} />}
      </div>
    </Room.Provider>
  );
}

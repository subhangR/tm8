/**
 * THE ONE BOX OF HOME: words, and what becomes of them. Two ways, beside it on the laptop and over it on the phone:
 *
 *   Chat             Enter sends them, and the conversation opens.
 *   Start an agent   Enter makes a task of them, starts an agent on it, and opens the agent.
 *
 * The words live here and not in either way, so a press on the other one keeps them, and so does a look at something else.
 * Both ways are the real thing in their own folders: the chat's box (`chat-home`) and the start box (`new-session`), in
 * this column and at the chat box's size.
 */
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { EntityId, SpaceId } from '@tm8/contract';
import { NewChatBox } from '../chat-home';
import { AGENT_TYPE, CHATS_ROOT_LIST_KIND, WORDS } from '../domain';
import { NewSessionScreen } from '../new-session';
import { useMobileSurface } from '../mobile/surface';
import type { GateData } from '../views/useGateData';
import type { HomeDoors } from './Home';

type Way = 'talk' | 'start';
const WAYS: readonly { way: Way; word: string }[] = [{ way: 'talk', word: 'Chat' }, { way: 'start', word: WORDS.startAgent }];

interface Kept { text: string; way: Way }

/* Where they are kept is the person's own: whoever signs in next in this window does not find them. Null, while it is not
   known who that is, keeps nothing. */
function read(place: string | null): Kept {
  try {
    const kept = JSON.parse((place && window.sessionStorage.getItem(place)) || 'null') as Partial<Record<keyof Kept, unknown>> | null;
    return { text: typeof kept?.text === 'string' ? kept.text : '', way: kept?.way === 'start' ? 'start' : 'talk' };
  } catch {
    return { text: '', way: 'talk' };
  }
}

function keep(place: string | null, kept: Kept): void {
  if (!place) return;
  try {
    if (kept.text || kept.way !== 'talk') window.sessionStorage.setItem(place, JSON.stringify(kept));
    else window.sessionStorage.removeItem(place);
  } catch {
    // No storage: what was typed lasts as long as Home is on the screen.
  }
}

/** What is typed and not sent, and what it is to become. */
function useKept(data: GateData): readonly [Kept, (next: Partial<Kept>) => void] {
  const who = data.viewerActor?.id;
  const place = who ? `tm8.home.draft:${data.spaceId}:${who}` : null;
  const [kept, setKept] = useState(() => read(place));
  /* Who looks can be known a moment after the box is there. What they kept comes back then, unless they have begun already. */
  useEffect(() => {
    setKept((was) => {
      if (!was.text) return read(place);
      keep(place, was);
      return was;
    });
  }, [place]);
  const change = useCallback((next: Partial<Kept>) => {
    setKept((was) => {
      const now = { ...was, ...next };
      keep(place, now);
      return now;
    });
  }, [place]);
  return [kept, change];
}

/**
 * THE BOX OF A NEW CHAT BY ITSELF, for the page of the chats while none is open. It has the words of the box on Home: they
 * are one box at two places, and what was typed at one stands at the other.
 */
export function NewChat({ data, autoFocus = false, onStarted }: { data: GateData; autoFocus?: boolean; onStarted(chat: EntityId): void }) {
  const [{ text }, change] = useKept(data);
  const setText = useCallback((next: string) => change({ text: next }), [change]);
  const started = useCallback((chat: EntityId) => {
    change({ text: '' });
    onStarted(chat);
  }, [change, onStarted]);
  return (
    <NewChatBox
      seam={data.seam}
      spaceId={data.spaceId}
      nodeKey={data.nodeKey}
      skillOptions={data.skillOptions}
      viewerName={data.viewerActor?.displayName}
      viewerId={data.viewerActor?.id}
      text={text}
      onTextChange={setText}
      autoFocus={autoFocus}
      onStarted={started}
    />
  );
}

export function Box({ data, doors }: { data: GateData; doors: HomeDoors }) {
  const id = useId();
  const { spaceId } = data;
  const [kept, change] = useKept(data);
  /* The keyboard goes into the box only when a person has just chosen a way, never because Home opened. */
  const [chosen, setChosen] = useState(false);
  const words = useRef<HTMLDivElement>(null);
  const { oneSurface: phone } = useMobileSurface();
  const setText = useCallback((text: string) => change({ text }), [change]);
  const choose = (way: Way) => {
    setChosen(true);
    change({ way });
  };
  const open = useCallback((kind: string, entity: EntityId) => {
    change({ text: '' });
    doors.openEntity(kind, entity);
  }, [change, doors]);
  const openAgent = useCallback((agent: EntityId) => open(AGENT_TYPE, agent), [open]);
  const openChat = useCallback((chat: EntityId) => open(CHATS_ROOT_LIST_KIND, chat), [open]);

  const walk = (event: KeyboardEvent) => {
    /* All four: a look may set the two words one under the other. */
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const next = kept.way === 'talk' ? 'start' : 'talk';
    change({ way: next });
    words.current?.querySelector<HTMLElement>(`[data-way="${next}"]`)?.focus();
  };

  return (
    <section className="hm-part hm-box" aria-label="Chat, or start an agent" data-testid="home-box" data-way={kept.way}>
      <div ref={words} className="hm-ways" role="tablist" aria-orientation={phone ? 'horizontal' : 'vertical'} aria-label="What to do with it" onKeyDown={walk}>
        {WAYS.map(({ way, word }) => (
          <button
            key={way}
            type="button"
            role="tab"
            id={`${id}-${way}`}
            className="hm-way"
            aria-selected={kept.way === way}
            aria-controls={`${id}-box`}
            tabIndex={kept.way === way ? 0 : -1}
            data-way={way}
            data-testid={`home-way-${way}`}
            onClick={() => choose(way)}
          >
            {word}
          </button>
        ))}
      </div>
      <div id={`${id}-box`} role="tabpanel" aria-labelledby={`${id}-${kept.way}`}>
        {kept.way === 'talk' ? (
          <NewChatBox
            seam={data.seam}
            spaceId={spaceId}
            nodeKey={data.nodeKey}
            skillOptions={data.skillOptions}
            viewerName={data.viewerActor?.displayName}
            viewerId={data.viewerActor?.id}
            text={kept.text}
            onTextChange={setText}
            autoFocus={chosen}
            onStarted={openChat}
          />
        ) : (
          <NewSessionScreen
            bare
            text={kept.text}
            onTextChange={setText}
            autoFocus={chosen}
            spaceId={spaceId as SpaceId}
            commands={data.seam.commands}
            spawn={data.spawn}
            launch={data.launch}
            skillOptions={data.skillOptions}
            onSessionReady={openAgent}
          />
        )}
      </div>
    </section>
  );
}

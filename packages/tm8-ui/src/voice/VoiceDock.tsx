/**
 * IN A ROOM, ON EVERY PAGE. A microphone that mutes with one press, and beside it who is there; those open the card. Where
 * the page has a place of its own for the card (the bar of Symphony), it stands there and not over the page.
 */
import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { RoomRef } from './call';
import { Face } from './parts';
import { useCall } from './voice';
import { MicPress, VoiceCard } from './VoiceCard';
import { unheard } from './words';
import './voice.css';

const places = createStore<{ n: number }>(() => ({ n: 0 }));

/** The card in a place of the page's own. `shown`: what has the page; the room itself has the card there. */
export function VoicePlace({ shown, onOpen }: { shown?: string | undefined; onOpen(room: RoomRef): void }) {
  const now = useCall();
  useEffect(() => { places.setState(({ n }) => ({ n: n + 1 })); return () => places.setState(({ n }) => ({ n: n - 1 })); }, []);
  const { room } = now;
  if (room && room.id === shown) return null;
  return room || now.problem ? <div className="vc vc-place"><VoiceCard onOpen={room ? () => onOpen(room) : undefined} /></div> : null;
}

/** More would cover the page. Who speaks is always among them. */
const FACES = 3;

export function VoiceDock({ onOpen }: { onOpen(room: RoomRef): void }) {
  const now = useCall();
  const placed = useStore(places, ({ n }) => n > 0);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { room, others, talking } = now;
  useEffect(() => { if (!room) setOpen(false); }, [room]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (event: Event) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); } };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', key, true); };
  }, [open]);
  if (placed || (!room && !now.problem)) return null;
  if (!room) return <div className="vc vc-dock" data-open=""><VoiceCard /></div>;
  const all = [...others];
  const warns = unheard(now);
  const shown = new Set([...all].sort(([a], [b]) => Number(talking.has(b)) - Number(talking.has(a))).slice(0, FACES).map(([id]) => id));
  return (
    <div ref={box} className="vc vc-dock" data-open={open ? '' : undefined} data-testid="voice-dock">
      {open ? <VoiceCard onOpen={() => { setOpen(false); onOpen(room); }} /> : null}
      {warns && !open ? <button type="button" className="vc-unheard" role="status" onClick={() => setOpen(true)} data-testid="voice-unheard">{warns}</button> : null}
      <div className="vc-pill" role="group" aria-label={`Voice room ${room.title}`}>
        <MicPress />
        <button type="button" className="vc-there" aria-expanded={open} aria-label={`${room.title}: ${all.length === 0 ? 'nobody else yet' : all.map(([, one]) => one.name).join(', ')}`} onClick={() => setOpen(!open)} data-testid="voice-there">
          {all.filter(([id]) => shown.has(id)).map(([id, one]) => <Face key={id} id={id} name={one.name} talks={talking.has(id)} mute={one.muted} />)}
          {all.length > shown.size ? <span>+{all.length - shown.size}</span> : null}
          {all.length === 0 ? <span className="vc-name">{room.title}</span> : null}
        </button>
      </div>
    </div>
  );
}

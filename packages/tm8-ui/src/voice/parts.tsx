/** SMALL PARTS OF VOICE: its icons, and a person in a room. */
import { Avatar, type AvatarSize } from '../kit/Avatar';

const ART = {
  mic: 'M8 2.2a1.9 1.9 0 0 1 1.9 1.9v3.6a1.9 1.9 0 0 1-3.8 0V4.1A1.9 1.9 0 0 1 8 2.2zM3.9 7.6a4.1 4.1 0 0 0 8.2 0M8 11.7v2.1',
  micOff: 'M9.9 6.6V4.1a1.9 1.9 0 0 0-3.7-.6M6.1 6.6v1.1a1.9 1.9 0 0 0 2.9 1.6M3.9 7.6a4.1 4.1 0 0 0 6.5 3.3M12 8.3c.1-.2.1-.5.1-.7M8 11.7v2.1M2.6 2.6l10.8 10.8',
  ears: 'M2.8 10.4V8a5.2 5.2 0 0 1 10.4 0v2.4M2.8 9.4h1.6c.5 0 .8.3.8.8v2c0 .5-.3.8-.8.8h-.8a.8.8 0 0 1-.8-.8zM13.2 9.4h-1.6c-.5 0-.8.3-.8.8v2c0 .5.3.8.8.8h.8c.5 0 .8-.3.8-.8z',
  earsOff: 'M2.8 10.4V8c0-1 .3-1.9.8-2.7M6 3.2A5.2 5.2 0 0 1 13.2 8v1.6M2.8 9.4h1.6c.5 0 .8.3.8.8v2c0 .5-.3.8-.8.8h-.8a.8.8 0 0 1-.8-.8zM2.6 2.6l10.8 10.8',
  leave: 'M2.3 9.9c-.5-.6-.4-1.5.2-2C4 6.7 5.9 6 8 6s4 .7 5.500 1.900c.6.5.7 1.400.2 2l-.6.7c-.4.4-1 .5-1.500.200l-1.500-1a1 1 0 0 1-.4-.9V7.800a7 7 0 0 0-3.400 0v1.100c0 .4-.2.700-.4.900l-1.500 1c-.5.300-1.100.200-1.500-.2z',
  room: 'M3 6.300h2L8.200 3.500v9L5 9.700H3zM10.500 6a2.800 2.800 0 0 1 0 4M12.300 4.300a5.300 5.300 0 0 1 0 7.400',
  open: 'M6.500 3.500h-3v9h9v-3M9 3.500h3.500V7M12.500 3.500 7.500 8.500',
  close: 'm4 4 8 8M12 4l-8 8',
} as const;
export type Art = keyof typeof ART;

export const VoiceIcon = ({ art, size = 16 }: { art: Art; size?: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={ART[art]} /></svg>
);

/** Who speaks has a ring, and who is mute has a mark: neither is told by colour alone. */
export const Face = ({ id, name, size = 22, talks = false, mute = false }: { id: string; name: string; size?: AvatarSize; talks?: boolean; mute?: boolean }) => (
  <span className="vc-face" data-talks={talks || undefined} data-mute={mute || undefined}>
    <Avatar actorId={id} provenance="human" label={name} size={size} />
    {mute ? <span className="vc-face__mute"><VoiceIcon art="micOff" size={10} /></span> : null}
  </span>
);

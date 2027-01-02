/** The help about a kind, with all its pages: loaded when somebody asks for it, and there from then on, as it closes with a movement. */
import { useState } from 'react';
import { part } from '../kit/part';
import { useEntityHelp } from './entityHelpStore';
import type { EntityHelpOverlayProps } from './EntityHelpOverlay';

const Overlay = part<EntityHelpOverlayProps>('The help', () => import('./EntityHelpOverlay').then((m) => m.EntityHelpOverlay));
export function EntityHelpOverlay(props: EntityHelpOverlayProps) {
  const open = useEntityHelp((state) => state.kind !== null);
  const [asked, setAsked] = useState(open);
  if (open && !asked) setAsked(true);
  return asked || open ? <Overlay {...props} /> : null;
}

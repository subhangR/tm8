import type { ReactNode } from 'react';
import { WORDS } from '../domain';
import { Button } from '../kit/Button';
import { useMobileSurface } from '../mobile/surface';
import './no-screen.css';

/**
 * Why an address shows no screen here. Five different facts, and none may borrow another's sentence: "open it on a
 * laptop" about a screen that no device has sends a person on an errand.
 */
export type NoScreenReason =
  /** The address names no screen at all. */
  | 'nowhere'
  /** It names an entry, and nothing can be read of it. */
  | 'gone'
  /** tm8 knows the screen, and it is on no device yet. */
  | 'not-built'
  /** The screen exists, and this server does not offer what it needs. */
  | 'not-served'
  /** It opens on a laptop and has no phone layout. */
  | 'too-wide';

/** What is said for each, the same on the laptop and on the phone. `name` is the screen's own word: "Graph". */
export function noScreenWords(reason: NoScreenReason, name: string): { title: string; text: string } {
  switch (reason) {
    case 'nowhere':
      return { title: 'There is no screen at this address', text: 'The link may be old, or a part of it is missing.' };
    case 'gone':
      return { title: 'This could not be opened', text: 'It may have been deleted, or it is in a space you are not in. The server gave nothing for it.' };
    case 'not-built':
      return { title: `${name} isn’t built yet`, text: 'The address is kept for it. No other device shows it either.' };
    case 'not-served':
      return { title: `${name} isn’t available on this server`, text: 'The link is right. This server does not offer that screen.' };
    case 'too-wide':
      return { title: `${name} opens on a laptop`, text: 'It has no layout for a phone yet. The address is the same there.' };
  }
}

export interface NoScreenProps {
  title: string;
  text: ReactNode;
  /** Where to go on from here: the nearest thing this device does have, or Home. */
  door?: { label: string; run(): void; look?: 'primary' | 'plain'; testId?: string } | null | undefined;
  /** The words of the server or the browser, one press away. */
  said?: string | null | undefined;
  /** Something failed, so a screen reader says it at once. */
  alert?: boolean;
  /** More ways on, under the sentence. */
  children?: ReactNode;
  testId?: string;
}

/** NO SCREEN HERE: what is the matter, why, and how to go on. Set like any page, not like a poster. */
export function NoScreen({ title, text, door, said, alert = false, children, testId }: NoScreenProps) {
  /* On the phone the top names every page, and this stands under that name. */
  const Title = useMobileSurface().oneSurface ? 'h2' : 'h1';
  return (
    <section className="no-screen" role={alert ? 'alert' : undefined} data-testid={testId}>
      <Title className="no-screen__title">{title}</Title>
      <p className="no-screen__text">{text}</p>
      {door ? <Button look={door.look ?? 'plain'} onClick={door.run} data-testid={door.testId}>{door.label}</Button> : null}
      {children}
      {said ? (
        <details className="no-screen__said">
          <summary>Details</summary>
          <p>{said}</p>
        </details>
      ) : null}
    </section>
  );
}

/** An entry is being read, and what it is called is not known yet. */
export function Opening() {
  return <p className="no-screen no-screen__opening" role="status">Opening…</p>;
}

/** The door that is always there. */
export function homeDoor(goHome: () => void): NonNullable<NoScreenProps['door']> {
  return { label: `Go to ${WORDS.home}`, run: goHome };
}

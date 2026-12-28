/**
 * THE BAR (28 December 2026): six places and More, each with its word, on every screen.
 *
 *   Home · Needs you · four types of the person's own · More            the person, at the foot
 *
 * It replaced fourteen buttons without words. A place says where it leads and nothing else: no hold, no hover-only
 * meaning, no badge on an icon. One place carries a number, because a person acts on it: how much waits for them. In a
 * narrow window the word goes under its icon; it never goes away (`frame.css`).
 *
 * The four types are the first four of the person's pins (`railStore`), the same list that `l 1` to `l 9` and the phone
 * read. More has "Change the bar", which writes that list.
 */
import { useMemo, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { useNeedsYou } from '../../attention';
import { useCustomKindsVersion } from '../../data/custom-kinds';
import { barTypes, isAgentType, KindIcon, MORE_SCREENS, placeName, VIEW_ART, WORDS } from '../../domain';
import { VectorIcon } from '../../kit';
import { getRailStore } from '../runtime/railStore';
import { useShellFrame } from './context';
import { MoreCard } from './MoreCard';
import { RAIL_BELL_ART } from './railArt';
import { useOpenKind } from './railParts';
import { RailPopoverButton, RailUser } from './RailStatus';
import './frame.css';

const MORE_ART = ['M4 8h.01', 'M8 8h.01', 'M12 8h.01'];

/** A number a person acts on; past 99 the exact one is on the page behind it. */
function shown(count: number | null | undefined): string | null {
  if (count === null || count === undefined || count <= 0) return null;
  return count > 99 ? '99+' : String(count);
}

function Place({ icon, word, count, says, quiet = false, current, onOpen, testId }: {
  icon: ReactNode;
  word: string;
  count?: number | null | undefined;
  /** The number in words, for a screen reader and the tooltip: "3 wait for you". */
  says?: string | undefined;
  /** The page on the screen says the same number in its own way: here it is only written, not called out. */
  quiet?: boolean;
  current: boolean;
  onOpen(): void;
  testId: string;
}) {
  const number = shown(count);
  return (
    <li>
      <button
        type="button"
        className="fr-place"
        aria-current={current ? 'page' : undefined}
        aria-label={number && says ? `${word}, ${says}` : undefined}
        title={number && says ? says : undefined}
        data-testid={testId}
        onClick={onOpen}
      >
        <span className="fr-place__icon" aria-hidden>{icon}</span>
        <span className="fr-place__word">{word}</span>
        {number ? <span className="fr-place__count" data-quiet={quiet || undefined} aria-hidden>{number}</span> : null}
      </button>
    </li>
  );
}

export function PlacesBar() {
  const { gate, spaceId, atHome = false, currentKind, currentSource, goHome } = useShellFrame();
  const customKinds = useCustomKindsVersion();
  const pins = useStore(getRailStore(spaceId), (s) => s.pins);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a space's own types join the registry later
  const types = useMemo(() => barTypes(pins), [pins, customKinds]);
  const { count, ready } = useNeedsYou();
  /* Not known is not nothing: until the list has answered, and knows who is looking, no number stands here. */
  const waiting = ready ? count : null;
  const openType = useOpenKind();

  const onType = (kind: string) => currentKind === kind || (isAgentType(kind) && gate.agentsBoard?.current === true);
  const screen = gate.activeScreenRef ?? null;
  const inMore =
    MORE_SCREENS.some((one) => one.id === screen) || screen === 'graph' || gate.activeViewTabId === 'graph' || currentSource !== null
    || (currentKind !== null && !types.some((config) => config.kind === currentKind));

  return (
    <nav className="fr-bar tws-rail" aria-label="Places" data-testid="places-bar">
      <ul className="fr-bar__places">
        <Place icon={<VectorIcon paths={VIEW_ART.dashboard} size={18} />} word={WORDS.home} current={atHome} onOpen={goHome} testId="place-home" />
        <Place
          icon={<VectorIcon paths={RAIL_BELL_ART} size={18} />}
          word={WORDS.needsYou}
          count={waiting}
          says={waiting === 1 ? '1 thing waits for you' : `${waiting} things wait for you`}
          quiet={atHome}
          current={gate.atNeedsYou === true}
          onOpen={() => gate.navigateView({ view: 'needsYou' })}
          testId="place-needs-you"
        />
        {types.map((config) => (
          <Place
            key={config.kind}
            icon={<KindIcon kind={config.kind} size={18} />}
            word={placeName(config)}
            current={onType(config.kind)}
            onOpen={() => (isAgentType(config.kind) && gate.agentsBoard ? gate.agentsBoard.open() : openType(config.kind))}
            testId={`place-${config.kind}`}
          />
        ))}
        <li>
          <RailPopoverButton
            label={WORDS.more}
            tip={WORDS.more}
            icon={<VectorIcon paths={MORE_ART} size={18} strokeWidth={2} />}
            expanded
            current={inMore}
            testId="place-more"
            popoverLabel={WORDS.more}
            variant="places"
            align="start"
          >
            {(close) => <MoreCard onBar={types} close={close} />}
          </RailPopoverButton>
        </li>
      </ul>
      <div className="fr-bar__foot">
        <RailUser expanded status={false} />
      </div>
    </nav>
  );
}

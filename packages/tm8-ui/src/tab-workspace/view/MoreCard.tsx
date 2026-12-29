/**
 * MORE: everything that has no place on the bar, one press away. The screens first, then every type by the groups the
 * app has always had, then what a space admin added in Settings, Menu.
 *
 * CHANGE THE BAR turns the same card into the choice of the four types. It writes the person's pins
 * (`workspace.rail.set`, through `railStore`), the place that hold-to-pin and the phone's sheet write too. Four fit:
 * with four chosen the others say so instead of pushing one off without a word.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { AGENT_LIST_NAME, BAR_TYPES, homeRootKinds, isAgentType, KindIcon, MORE_SCREENS, moreTypes, placeName, VIEW_ART, type KindConfig, type PlaceScreen } from '../../domain';
import { Button, VectorIcon } from '../../kit';
import { browserSources } from '../adapters/browserSources';
import { getRailStore } from '../runtime/railStore';
import { useShellFrame } from './context';
import { useOpenKind } from './railParts';

/** Arrow keys walk the rows, in the order they are read. */
function walk(event: KeyboardEvent<HTMLElement>): void {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('button')];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  event.preventDefault();
  rows[(at + step + rows.length) % rows.length]?.focus();
}

export function MoreCard({ onBar, close }: { onBar: readonly KindConfig[]; close(): void }) {
  const [changing, setChanging] = useState(false);
  return changing ? <ChangeBar onDone={() => setChanging(false)} /> : <Places onBar={onBar} close={close} onChange={() => setChanging(true)} />;
}

function Places({ onBar, close, onChange }: { onBar: readonly KindConfig[]; close(): void; onChange(): void }) {
  const { gate, currentKind, currentSource, selectSource, selectKind } = useShellFrame();
  const openType = useOpenKind();
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => card.current?.querySelector<HTMLElement>('button')?.focus(), []);
  const groups = useMemo(() => moreTypes(onBar), [onBar]);

  /* A mode that this space took out of its menu is out of here too. */
  const modes = new Set((gate.viewTabs ?? []).map((tab) => tab.id));
  const screens = MORE_SCREENS.filter((one) => (one.id === 'craft' ? modes.has('craft') : one.id === 'observe' ? modes.has('graph') : true));
  /* What an admin added in Settings, Menu: a group of the space's own, drawn nowhere else. */
  const added = (gate.shellTabs ?? []).filter((tab) => !['craft', 'graph', 'help', 'settings'].includes(tab.id));

  const go = (open: () => void) => () => {
    close();
    open();
  };
  const openScreen = (one: PlaceScreen) =>
    one.id === 'craft' ? gate.onSelectViewTab('craft') : one.id === 'observe' ? gate.onSelectViewTab('graph') : gate.navigateView(one.view);
  const agents = onBar.find((config) => isAgentType(config.kind));

  return (
    <div ref={card} className="fr-more" data-testid="more-card" onKeyDown={walk}>
      <div className="fr-more__columns">
        <Group label="Screens">
          {screens.map((one) => (
            <Entry key={one.id} icon={<VectorIcon paths={one.art} size={16} />} word={one.label} current={one.id === 'observe' ? gate.activeViewTabId === 'graph' : gate.activeScreenRef === one.id} onOpen={go(() => openScreen(one))} testId={`more-${one.id}`} />
          ))}
        </Group>
        {added.length > 0 ? (
          <Group label="Added for this space">
            {added.map((tab) => (
              <Entry key={tab.id} icon={<VectorIcon paths={VIEW_ART.workspace} size={16} />} word={tab.label} current={gate.activeViewTabId === tab.id} onOpen={go(() => gate.onSelectViewTab(tab.id))} testId={`more-added-${tab.id}`} />
            ))}
          </Group>
        ) : null}
        {groups.map((group) => (
          <Group key={group.id} label={group.label}>
            {/* The bar's Agents opens the agents' page. The list of the type, with its filters, stays here. */}
            {group.id === 'work' && agents && gate.agentsBoard ? (
              <Entry icon={<KindIcon kind={agents.kind} size={16} />} word={AGENT_LIST_NAME} current={currentKind === agents.kind} onOpen={go(() => selectKind(agents.kind))} testId={`more-type-${agents.kind}`} />
            ) : null}
            {group.types.map((config) => (
              <Entry key={config.kind} icon={<KindIcon kind={config.kind} size={16} />} word={placeName(config)} current={currentKind === config.kind} onOpen={go(() => openType(config.kind))} testId={`more-type-${config.kind}`} />
            ))}
            {group.id === 'code'
              ? browserSources().map((source) => (
                <Entry key={source.id} icon={<VectorIcon paths={source.art} size={16} />} word={source.label} current={currentSource === source.id} onOpen={go(() => selectSource(source.id))} testId={`more-source-${source.id}`} />
              ))
              : null}
          </Group>
        ))}
      </div>
      <div className="fr-more__foot">
        <Button look="quiet" onClick={onChange} data-testid="change-the-bar">Change the bar</Button>
      </div>
    </div>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="fr-more__group" aria-label={label}>
      <h3 className="fr-more__label">{label}</h3>
      <ul>{children}</ul>
    </section>
  );
}

function Entry({ icon, word, current, onOpen, testId }: { icon: React.ReactNode; word: string; current: boolean; onOpen(): void; testId: string }) {
  return (
    <li>
      <button type="button" className="fr-more__row" aria-current={current ? 'page' : undefined} onClick={onOpen} data-testid={testId}>
        {icon}
        <span>{word}</span>
      </button>
    </li>
  );
}

/** The four types on the bar, chosen from all of them. */
function ChangeBar({ onDone }: { onDone(): void }) {
  const { spaceId } = useShellFrame();
  const store = useMemo(() => getRailStore(spaceId), [spaceId]);
  const pins = useStore(store, (s) => s.pins);
  const types = homeRootKinds();
  const known = new Set<string>(types.map((config) => config.kind));
  /* What stands on the bar is the first four. Saving the first change leaves the others behind: they never stood there. */
  const chosen = pins.filter((kind) => known.has(kind)).slice(0, BAR_TYPES);
  const full = chosen.length >= BAR_TYPES;
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => card.current?.querySelector<HTMLElement>('button')?.focus(), []);

  return (
    <div ref={card} className="fr-more" data-testid="change-bar" onKeyDown={walk}>
      <p className="fr-more__lead" role="status">
        {full ? 'Four types stand on the bar. Take one off to put another there.' : `${chosen.length === 0 ? 'No type stands' : chosen.length === 1 ? 'One type stands' : `${chosen.length === 2 ? 'Two' : 'Three'} types stand`} on the bar. Four fit.`}
      </p>
      <ul className="fr-more__columns fr-more__choice">
        {types.map((config) => {
          const on = chosen.includes(config.kind);
          return (
            <li key={config.kind}>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-disabled={!on && full ? true : undefined}
                title={!on && full ? 'Four fit on the bar. Take one off first.' : undefined}
                className="fr-more__row"
                data-testid={`change-bar-${config.kind}`}
                onClick={() => {
                  if (!on && full) return;
                  store.getState().setPins(on ? chosen.filter((kind) => kind !== config.kind) : [...chosen, config.kind]);
                }}
              >
                <KindIcon kind={config.kind} size={16} />
                <span>{placeName(config)}</span>
                <span className="fr-more__check" aria-hidden>{on ? '✓' : ''}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="fr-more__foot">
        <Button onClick={onDone}>Done</Button>
      </div>
    </div>
  );
}

/**
 * THE MODEL CONTROL. Two presses: the control, then a model; the menu closes on
 * the pick.
 *
 * The menu opens on the SHORT LIST, at most six rows, which the host computes
 * with the one rule of `domain/model-catalog.ts` (`shortModelList`). "All models"
 * is one press away: tm8's whole list by maker, with search. Nothing is left out
 * of it; a model that cannot run stays, says why, and offers the door that fixes
 * it. Effort sits under the list, so a person who does not change it never meets
 * it, and changing it does not close the menu.
 *
 * It takes its models and its change handlers from outside, so any host can hold
 * it: the chat's box, a crew's row, the start of an agent. Every row is a NAME;
 * an identifier is never drawn, not in a tooltip either. A person who looks for
 * one types it into the search, or follows the last line to the settings, where
 * identifiers belong.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { LaunchModelEffort } from '@tm8/contract';
import { shortModelList, type ShortListRow } from '../../domain/model-catalog';
import { ULTRA_COST } from '../../domain/launch';
import { WORDS } from '../../domain/words';
import { Button } from '../../kit';
import { useMobileSurface } from '../../mobile';
import type { ChatModelOption } from '../types';
import { CHAT_WORDS, EFFORT_ENDS, effortWord } from '../words';
import { ComposerIcon } from './ComposerIcons';
import { ComposerPopover, type Door } from './ComposerPopover';
import { effortAvailability, type ModelChoice } from './composer-model';
import { modelGroups, namedModelChoices } from './model-groups';
import './model-menu.css';

export interface ModelEffortPickerProps {
  label: string;
  models: readonly ChatModelOption[];
  choices: readonly ModelChoice[];
  value: string;
  onChange: (model: string) => void;
  effort: LaunchModelEffort | null;
  onEffortChange: (effort: LaunchModelEffort) => void;
  disabled?: boolean;
  /** Why the model cannot be changed. The control stays reachable and says it. */
  disabledReason?: string;
  /** What a person can do about that. */
  lockedDoor?: Door | undefined;
  /** The rows to open on (`shortModelList`). Absent ⇒ the rule over `choices` alone. */
  short?: readonly ShortListRow[] | undefined;
  /** A change is on its way to the server. The control stays usable. */
  saving?: boolean;
  /** Opens the menu from outside: every change of this number is one press. */
  request?: number;
  /** Where the models are managed and their identifiers stand. Absent ⇒ no such line. */
  onOpenSettings?: (() => void) | undefined;
  /** Draw the trigger without the `Model` word — a crew row already has a column for it. */
  compact?: boolean;
  className?: string;
  testId: string;
}

const MENU_WIDTH = 340;
/** The whole list keeps one height, so the search field stays still while it filters. */
const ALL_HEIGHT = 520;

export function ModelEffortPicker(props: ModelEffortPickerProps) {
  const { label, testId, models, value, effort, disabled, disabledReason, lockedDoor, saving, request, className } = props;
  const choices = useMemo(() => namedModelChoices(props.choices, models), [props.choices, models]);
  const selected = models.find((model) => model.model === value);
  const name = choices.find((item) => item.id === value)?.label ?? selected?.label ?? 'Choose a model';
  const stops = effortAvailability(selected).stops;
  const word = saving ? CHAT_WORDS.saving : effort && stops.includes(effort) ? effortWord(effort) : null;
  const locked = Boolean(disabled && disabledReason);
  /** Where Stop stands beside Send on a phone this word gives its room: "Opus 5" says enough there. */
  const family = name.startsWith('Claude ') ? 'Claude ' : '';

  return (
    <ComposerPopover
      label={label}
      value={word && !saving ? `${name}, ${word}` : name}
      heading={CHAT_WORDS.model}
      testId={testId}
      disabled={disabled}
      disabledReason={disabledReason}
      door={lockedDoor}
      className={className}
      title={word && !saving ? `${name} · ${word}` : name}
      menuHeight={ALL_HEIGHT}
      menuWidth={MENU_WIDTH}
      fitViewport
      searchable
      {...(request !== undefined ? { request } : {})}
      trigger={<>
        <span className="tch-pop__value">{family ? <span className="tch-model__family">{family}</span> : null}{name.slice(family.length)}</span>
        {word ? <span className="tch-pop__sub" data-saving={saving || undefined}>{word}</span> : null}
        <ComposerIcon name={locked ? 'lock' : 'chevronDown'} size={14} className="tch-pick__caret" />
      </>}
    >
      {(close) => <ModelMenu {...props} choices={choices} close={close} />}
    </ComposerPopover>
  );
}

function ModelMenu({
  models, choices, value, onChange, effort, onEffortChange, short, onOpenSettings, testId, close,
}: ModelEffortPickerProps & { close: () => void }) {
  /** `null` is the short list; a text, empty or not, is what is looked for in all of them. */
  const [query, setQuery] = useState<string | null>(null);
  const pick = (model: string) => {
    // Closed first: the pick can lock the control, and a menu must not outlive its use.
    close();
    if (model !== value) onChange(model);
  };
  if (query !== null) {
    return (
      <AllModels
        choices={choices}
        models={models}
        value={value}
        query={query}
        onQuery={setQuery}
        onBack={() => setQuery(null)}
        onPick={pick}
        onOpenSettings={onOpenSettings ? () => { close(); onOpenSettings(); } : undefined}
        testId={testId}
      />
    );
  }
  return (
    <div className="tch-models">
      <ShortList
        rows={short ?? shortModelList({
          models: choices.flatMap((choice) => {
            const model = models.find((entry) => entry.model === choice.id);
            return model && !choice.disabledReason ? [model] : [];
          }),
          inUse: value || null,
        })}
        choices={choices}
        value={value}
        onPick={pick}
        onType={setQuery}
        testId={testId}
      />
      <button type="button" className="tch-models__all" data-testid={`${testId}-all`} onClick={() => setQuery('')}>
        {CHAT_WORDS.allModels(choices.length)}
        <ComposerIcon name="chevronRight" size={14} />
      </button>
      <EffortLine
        model={models.find((model) => model.model === value)}
        value={effort}
        onChange={onEffortChange}
        testId={`${testId}-effort`}
      />
    </div>
  );
}

/* ── the rows ─────────────────────────────────────────────────────────────── */

/** One keyboard for both lists: the arrows move, Enter picks, and the focus stays where it is. */
function useCursor(ids: readonly string[], start: string, onPick: (id: string) => void) {
  const [cursor, setCursor] = useState(start);
  const active = ids.includes(cursor) ? cursor : ids.includes(start) ? start : ids[0];
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): boolean => {
    if (!active || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return false;
    const at = ids.indexOf(active);
    if (event.key === 'Enter') onPick(active);
    else if (event.key === 'ArrowDown') setCursor(ids[(at + 1) % ids.length]!);
    else if (event.key === 'ArrowUp') setCursor(ids[(at + ids.length - 1) % ids.length]!);
    else if (event.key === 'Home') setCursor(ids[0]!);
    else if (event.key === 'End') setCursor(ids[ids.length - 1]!);
    else return false;
    event.preventDefault();
    return true;
  };
  return { active, onKeyDown };
}

function ModelRow({ choice, id, selected, active, aside, showWhy = true, onPick, testId }: {
  choice: ModelChoice;
  id: string;
  selected: boolean;
  active: boolean;
  /** A quiet word at the far end: whose default it is. */
  aside?: string | undefined;
  /** False where the maker's heading already says why none of its models can run. */
  showWhy?: boolean;
  onPick: () => void;
  testId: string;
}) {
  return (
    <div
      id={id}
      role="option"
      className="tch-modelrow"
      data-testid={`${testId}-${choice.id}`}
      data-active={active || undefined}
      aria-selected={selected}
      aria-disabled={choice.disabledReason ? true : undefined}
      aria-description={choice.disabledReason}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => { if (!choice.disabledReason) onPick(); }}
    >
      <span className="tch-modelrow__name">{choice.label}</span>
      {showWhy && choice.disabledReason ? <span className="tch-modelrow__aside">{choice.disabledReason}</span>
        : aside ? <span className="tch-modelrow__aside">{aside}</span> : null}
      {selected ? <ComposerIcon name="check" /> : null}
    </div>
  );
}

function ShortList({ rows, choices, value, onPick, onType, testId }: {
  rows: readonly ShortListRow[];
  choices: readonly ModelChoice[];
  value: string;
  onPick: (model: string) => void;
  /** Typing starts a search in all of them. */
  onType: (text: string) => void;
  testId: string;
}) {
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const shown = rows.flatMap((row) => {
    const choice = choices.find((entry) => entry.id === row.model);
    return choice ? [{ row, choice }] : [];
  });
  const { active, onKeyDown } = useCursor(shown.map(({ row }) => row.model), value, onPick);
  const optionId = (model: string) => `${listId}-${encodeURIComponent(model)}`;
  const door = choices.find((choice) => choice.door)?.door;
  useEffect(() => { list.current?.focus({ preventScroll: true }); }, []);
  return (
    <div
      ref={list}
      role="listbox"
      tabIndex={0}
      aria-label={CHAT_WORDS.shortList}
      aria-activedescendant={active ? optionId(active) : undefined}
      className="tch-models__short"
      data-testid={`${testId}-short`}
      onKeyDown={(event) => {
        if (onKeyDown(event)) return;
        if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault();
          onType(event.key);
        }
      }}
    >
      {shown.map(({ row, choice }) => (
        <ModelRow
          key={row.model}
          choice={choice}
          id={optionId(row.model)}
          selected={row.model === value}
          active={row.model === active}
          aside={row.defaultOf ? `${row.defaultOf}’s default` : undefined}
          onPick={() => onPick(row.model)}
          testId={testId}
        />
      ))}
      {shown.length === 0 ? (
        <div className="tch-models__none">
          <p>{CHAT_WORDS.noModel}</p>
          {door ? <Button onClick={door.run}>{door.label}</Button> : null}
        </div>
      ) : null}
    </div>
  );
}

function AllModels({ choices, models, value, query, onQuery, onBack, onPick, onOpenSettings, testId }: {
  choices: readonly ModelChoice[];
  models: readonly ChatModelOption[];
  value: string;
  query: string;
  onQuery: (text: string) => void;
  onBack: () => void;
  onPick: (model: string) => void;
  onOpenSettings?: (() => void) | undefined;
  testId: string;
}) {
  const { oneSurface } = useMobileSurface();
  const listId = useId();
  const groups = useMemo(() => modelGroups(choices, models, query), [choices, models, query]);
  const usable = groups.flatMap((group) => group.choices).filter((choice) => !choice.disabledReason).map((choice) => choice.id);
  const { active, onKeyDown } = useCursor(usable, value, onPick);
  const optionId = (model: string) => `${listId}-${encodeURIComponent(model)}`;
  useLayoutEffect(() => {
    if (active) document.getElementById(`${listId}-${encodeURIComponent(active)}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, listId, query]);
  return (
    <div className="tch-models tch-models--all" data-testid={`${testId}-everything`}>
      <div className="tch-models__find">
        <button type="button" className="tch-models__back" aria-label={CHAT_WORDS.shortList} title={CHAT_WORDS.shortList} onClick={onBack}>
          <ComposerIcon name="chevronLeft" />
        </button>
        <input
          type="search"
          role="combobox"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={active ? optionId(active) : undefined}
          /* On the phone the keyboard would cover the list a person came for. */
          autoFocus={!oneSurface}
          placeholder={CHAT_WORDS.findModel}
          aria-label={CHAT_WORDS.findModel}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      <div role="listbox" id={listId} aria-label={CHAT_WORDS.allModels(choices.length)} className="tch-models__list">
        {groups.map(({ maker, choices: rows, why, door }) => (
          <div key={maker} role="group" aria-label={why ? `${maker}. ${why}` : maker}>
            <div className="tch-models__maker">
              <span aria-hidden="true">{maker}</span>
              {why ? <span className="tch-models__why" aria-hidden="true">{why}</span> : null}
              {door ? <Button look="quiet" onClick={door.run}>{door.label}</Button> : null}
            </div>
            {rows.map((choice) => (
              <ModelRow
                key={choice.id}
                choice={choice}
                id={optionId(choice.id)}
                selected={choice.id === value}
                active={choice.id === active}
                showWhy={!why}
                onPick={() => onPick(choice.id)}
                testId={testId}
              />
            ))}
          </div>
        ))}
        {groups.length === 0 ? <p className="tch-models__none" role="status">{CHAT_WORDS.noSuchModel}</p> : null}
      </div>
      {onOpenSettings ? (
        <button type="button" className="tch-models__all" data-testid={`${testId}-settings`} onClick={onOpenSettings}>
          {CHAT_WORDS.modelSettings}
          <ComposerIcon name="chevronRight" size={14} />
        </button>
      ) : null}
    </div>
  );
}

/* ── effort ───────────────────────────────────────────────────────────────── */

/**
 * EFFORT AS A LINE from quick to thorough, with one stop per level the model
 * takes. Each stop is a press of its own, at least 44 wide and high under a
 * thumb; the knob can be dragged, and takes the arrow keys.
 */
function EffortLine({ model, value, onChange, testId }: {
  model: ChatModelOption | undefined;
  value: LaunchModelEffort | null;
  onChange: (effort: LaunchModelEffort) => void;
  testId: string;
}) {
  const { stops } = effortAvailability(model);
  const current = value && stops.includes(value) ? value : null;
  // A model nobody measured says nothing about effort, and neither does the menu.
  if (!model?.efforts) return null;
  if (stops.length < 2) {
    return (
      <div className="tch-effort" data-testid={testId}>
        <p className="tch-effort__fixed">{WORDS.effort}: this model has one level.</p>
      </div>
    );
  }
  return (
    <div className="tch-effort" data-testid={testId}>
      <div className="tch-effort__label">
        {WORDS.effort}{' '}
        <span data-testid={`${testId}-now`}>{current ? effortWord(current) : 'Default'}</span>
      </div>
      <EffortSlider key={model.model} stops={stops} value={current} onChange={onChange} testId={testId} />
      <div className="tch-effort__ends" aria-hidden="true"><span>{EFFORT_ENDS[0]}</span><span>{EFFORT_ENDS[1]}</span></div>
      {current === 'ultra' ? <p className="tch-effort__cost" data-testid={`${testId}-cost`}>{ULTRA_COST}</p> : null}
    </div>
  );
}

/**
 * The line itself. A press on a stop, a drag of the knob, ← → ↑ ↓ Home End. Only
 * the last stop of a drag is saved: an open chat writes each change to the server.
 */
export function EffortSlider({ stops, value, onChange: change, testId, disabled = false }: {
  stops: readonly LaunchModelEffort[];
  value: LaunchModelEffort | null;
  onChange: (effort: LaunchModelEffort) => void;
  testId: string;
  disabled?: boolean;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const last = Math.max(1, stops.length - 1);
  const index = drag === null ? Math.max(0, value ? stops.indexOf(value) : 0) : Math.round(drag * last);
  const at = drag ?? index / last;
  const current = drag === null ? value : stops[index];
  const set = (next: LaunchModelEffort | undefined) => { if (!disabled && next && next !== value) change(next); };
  const step = (delta: number) => set(stops[Math.min(stops.length - 1, Math.max(0, index + delta))]);
  const fractionAt = (clientX: number) => {
    const box = track.current?.getBoundingClientRect();
    if (!box || box.width === 0) return index / last;
    // The outer stops stand half a stop in from the ends of the track.
    const half = box.width / stops.length / 2;
    return Math.min(1, Math.max(0, (clientX - box.left - half) / (box.width - 2 * half)));
  };
  const place = (fraction: number) => `calc(${String(50 / stops.length)}% + ${String(fraction)} * ${String(100 - 100 / stops.length)}%)`;

  return (
    <div
      ref={track}
      className="tch-slider"
      data-dragging={drag !== null || undefined}
      onPointerMove={(event) => { if (drag !== null) setDrag(fractionAt(event.clientX)); }}
      onPointerUp={(event) => {
        if (drag === null) return;
        set(stops[Math.round(fractionAt(event.clientX) * last)]);
        setDrag(null);
      }}
      onPointerCancel={() => setDrag(null)}
    >
      <span className="tch-slider__rail" style={{ left: place(0), right: place(0) }} aria-hidden="true" />
      <span className="tch-slider__fill" style={{ left: place(0), width: `calc(${String(at)} * ${String(100 - 100 / stops.length)}%)` }} aria-hidden="true" />
      {stops.map((stop, i) => (
        <button
          key={stop}
          type="button"
          className="tch-slider__stop"
          data-testid={`${testId}-${stop}`}
          data-passed={i <= index || undefined}
          tabIndex={-1}
          aria-pressed={stop === current}
          aria-label={effortWord(stop)}
          title={effortWord(stop)}
          disabled={disabled}
          onClick={() => set(stop)}
        />
      ))}
      <span
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled || undefined}
        className="tch-slider__thumb"
        style={{ left: place(at) }}
        aria-label={WORDS.effort}
        aria-valuemin={0}
        aria-valuemax={stops.length - 1}
        aria-valuenow={index}
        aria-valuetext={current ? effortWord(current) : 'Default'}
        data-testid={`${testId}-thumb`}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return;
          track.current?.setPointerCapture?.(event.pointerId);
          setDrag(at);
          event.currentTarget.focus();
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight' || event.key === 'ArrowUp') step(1);
          else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') step(-1);
          else if (event.key === 'Home') set(stops[0]);
          else if (event.key === 'End') set(stops[stops.length - 1]);
          else return;
          event.preventDefault();
        }}
      />
    </div>
  );
}

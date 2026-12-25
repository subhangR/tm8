import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { LaunchModelEffort } from '@tm8/contract';
import { useMobileSurface } from '../../mobile';
import type { ChatModelOption } from '../types';
import { ComposerIcon } from './ComposerIcons';
import { ComposerPopover } from './ComposerPopover';
import { EFFORT_LABELS, effortAvailability, type ModelChoice } from './composer-model';
import { modelGroups, namedModelChoices } from './model-groups';

export interface ModelEffortPickerProps {
  label: string;
  models: readonly ChatModelOption[];
  choices: readonly ModelChoice[];
  value: string;
  onChange: (model: string) => void;
  effort: LaunchModelEffort | null;
  onEffortChange: (effort: LaunchModelEffort) => void;
  disabled?: boolean;
  disabledReason?: string;
  /** Draw the trigger without the `Model` word — a crew row already has a column for it. */
  compact?: boolean;
  className?: string;
  testId: string;
}

/** The popover stays open after selection so the model and its effort can be set together. */
export function ModelEffortPicker(props: ModelEffortPickerProps) {
  const { label, testId, models, value, effort, disabled, disabledReason, className } = props;
  const choices = useMemo(() => namedModelChoices(props.choices), [props.choices]);
  const selected = models.find(model => model.model === value);
  const choice = choices.find(item => item.id === value);
  const name = choice?.label ?? selected?.label ?? (value || 'Choose model');
  const availability = effortAvailability(selected);
  const effortWord = effort && availability.stops.includes(effort) ? EFFORT_LABELS[effort].short : null;

  return (
    <ComposerPopover
      label={label}
      testId={testId}
      disabled={disabled}
      disabledReason={disabledReason}
      className={className}
      title={effortWord ? `${name} · ${effortWord}` : name}
      menuHeight={490}
      menuWidth={370}
      fitViewport
      searchable
      trigger={<>
        <span className="tch-pop__value">{name}</span>
        {effortWord ? <span className="tch-pop__sub">· {effortWord}</span> : null}
        <ComposerIcon name="chevronDown" size={14} className="tch-pick__caret" />
      </>}
    >
      {close => <ModelMenu {...props} choices={choices} name={name} close={close} />}
    </ComposerPopover>
  );
}

function ModelMenu({
  label, models, choices, value, onChange, effort, onEffortChange,
  disabled, disabledReason, testId, name, close,
}: ModelEffortPickerProps & { name: string; close: () => void }) {
  const { oneSurface } = useMobileSurface();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const groups = useMemo(() => modelGroups(choices, models, query), [choices, models, query]);
  const visible = groups.flatMap(group => group.choices);
  const available = visible.filter(choice => !choice.disabledReason);
  const active = available.find(choice => choice.id === (cursor ?? value)) ?? available[0];
  const optionId = (choice: ModelChoice) => `${listId}-${encodeURIComponent(choice.id)}`;
  const selected = models.find(model => model.model === value);
  const availability = effortAvailability(selected);
  const current = effort && availability.stops.includes(effort) ? effort : null;

  // Keep the active option in view on open, search and keyboard navigation.
  useLayoutEffect(() => {
    if (active) document.getElementById(optionId(active))?.scrollIntoView?.({ block: 'nearest' });
  }, [active?.id, query]);

  const pick = (choice: ModelChoice) => {
    if (disabled || choice.disabledReason) return;
    setCursor(choice.id);
    if (value !== choice.id) onChange(choice.id);
  };

  return (
    <div className="tch-modelmenu">
      <div className="tch-modelmenu__group">Meta Harness</div>
      <label className="tch-modelmenu__search">
        <ComposerIcon name="search" />
        <input
          type="search"
          role="combobox"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={active ? optionId(active) : undefined}
          autoFocus={!oneSurface}
          placeholder="Search models or providers"
          aria-label="Search models"
          value={query}
          onChange={(event) => {
            setCursor(null);
            setQuery(event.target.value);
          }}
          onKeyDown={(event) => {
            if (!active || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
            const index = available.indexOf(active);
            const key = event.key;
            if (key === 'Enter') {
              event.preventDefault();
              pick(active);
            } else if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
              event.preventDefault();
              const next = key === 'Home' ? 0 : key === 'End' ? available.length - 1
                : (index + (key === 'ArrowDown' ? 1 : -1) + available.length) % available.length;
              setCursor(available[next]!.id);
            }
          }}
        />
      </label>
      <div role="listbox" id={listId} aria-label={`${label} options`} className="tch-modelmenu__list">
        {groups.map(({ provider, family, choices: rows }) => (
          <div key={`${provider}/${family}`} role="group" aria-label={[provider, family].filter(Boolean).join(' · ')}>
            <div className="tch-modelmenu__group" aria-hidden="true">
              {provider}{family && <span>{family}</span>}
            </div>
            {rows.map(choice => (
              <div
                key={choice.id}
                id={optionId(choice)}
                role="option"
                className="tch-modelrow"
                data-testid={`${testId}-${choice.id}`}
                data-active={active?.id === choice.id || undefined}
                aria-selected={value === choice.id}
                aria-disabled={disabled || !!choice.disabledReason || undefined}
                title={choice.disabledReason ?? (disabled ? disabledReason : choice.id)}
                onMouseDown={event => event.preventDefault()}
                onClick={() => pick(choice)}
              >
                <span className="tch-modelrow__name">
                  {choice.label}
                  {choice.disabledReason && <span className="tch-modelrow__why">{choice.disabledReason}</span>}
                </span>
                {value === choice.id && <ComposerIcon name="check" />}
              </div>
            ))}
          </div>
        ))}
      </div>
      {!visible.length && (
        <p className="tch-modelmenu__empty" role="status">
          {choices.length ? 'No matching models. Try another name or provider.' : 'No model is available from the launch catalog.'}
        </p>
      )}
      <div className="tch-effort" data-testid={`${testId}-effort`} aria-disabled={availability.disabledReason || disabled ? true : undefined}>
        {availability.disabledReason ? (
          <span className="tch-effort__why" role="note">
            {value && !selected ? 'Reasoning effort is unavailable for this saved model.' : availability.disabledReason}
          </span>
        ) : (
          <>
            <div className="tch-effort__label">
              Reasoning effort
              <span data-testid={`${testId}-effort-now`}>{current ? EFFORT_LABELS[current].short : 'Default'}</span>
            </div>
            <EffortSlider key={value} stops={availability.stops} value={current} onChange={onEffortChange} testId={`${testId}-effort`} disabled={disabled} />
          </>
        )}
      </div>
      <div className="tch-modelmenu__selection">
        <span aria-live="polite" aria-atomic="true">Selected <strong title={value}>{name}</strong></span>
        {!oneSurface && <button type="button" onClick={close}>Done</button>}
      </div>
    </div>
  );
}

/**
 * THE DRAGGABLE EFFORT. A track with one notch per stop the model accepts,
 * filled up to the thumb. Dragging moves the thumb smoothly and the value to
 * the nearest notch as it goes (so the hint reads live); letting go settles
 * the thumb on that notch. Labels under the notches are clickable; the thumb
 * takes ← → ↑ ↓ Home End.
 */
export function EffortSlider({ stops, value, onChange: change, testId, disabled = false }: {
  stops: readonly LaunchModelEffort[];
  value: LaunchModelEffort | null;
  onChange: (effort: LaunchModelEffort) => void;
  testId: string;
  /** A setting write is in flight: the stops stay visible but inert. */
  disabled?: boolean;
}) {
  const onChange = (next: LaunchModelEffort) => { if (!disabled) change(next); };
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const last = Math.max(1, stops.length - 1);
  const index = drag === null ? Math.max(0, value ? stops.indexOf(value) : 0) : Math.round(drag * last);
  const at = drag ?? index / last;
  const current = drag === null ? value : stops[index];

  const fractionAt = (clientX: number) => {
    const box = track.current?.getBoundingClientRect();
    if (!box || box.width === 0) return index / last;
    return Math.min(1, Math.max(0, (clientX - box.left) / box.width));
  };
  const settle = (fraction: number) => {
    const next = stops[Math.round(fraction * last)];
    if (next && next !== value) onChange(next);
  };
  const step = (delta: number) => {
    const next = stops[Math.min(stops.length - 1, Math.max(0, index + delta))];
    if (next && next !== value) onChange(next);
  };

  if (stops.length === 1) {
    return <p className="tch-effort__hint">{EFFORT_LABELS[stops[0]!].band} · the only level this model offers</p>;
  }

  return (
    <>
      <div
        ref={track}
        className="tch-slider"
        style={{ marginInline: `${50 / stops.length}%` }}
        data-dragging={drag !== null || undefined}
        onPointerDown={(event: ReactPointerEvent<HTMLDivElement>) => {
          if (disabled || event.button !== 0) return;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          const fraction = fractionAt(event.clientX);
          setDrag(fraction);
          event.currentTarget.querySelector<HTMLElement>('[role="slider"]')?.focus();
        }}
        onPointerMove={(event) => {
          if (drag === null) return;
          setDrag(fractionAt(event.clientX));
        }}
        onPointerUp={(event) => {
          // An open chat serializes writes. Save only the final stop of a drag.
          if (drag !== null) settle(fractionAt(event.clientX));
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)}
      >
        <span className="tch-slider__rail" aria-hidden />
        <span className="tch-slider__fill" style={{ width: `${at * 100}%` }} aria-hidden />
        {stops.map((stop, i) => (
          <span
            key={stop}
            className="tch-slider__notch"
            data-passed={i <= index || undefined}
            style={{ left: `${(i / last) * 100}%` }}
            aria-hidden
          />
        ))}
        <span
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-disabled={disabled || undefined}
          className="tch-slider__thumb"
          style={{ left: `${at * 100}%` }}
          aria-label="Reasoning effort"
          aria-valuemin={0}
          aria-valuemax={stops.length - 1}
          aria-valuenow={index}
          aria-valuetext={current ? EFFORT_LABELS[current].short : 'Default'}
          data-testid={`${testId}-thumb`}
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight' || event.key === 'ArrowUp') { event.preventDefault(); step(1); }
            else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') { event.preventDefault(); step(-1); }
            else if (event.key === 'Home') { event.preventDefault(); onChange(stops[0]!); }
            else if (event.key === 'End') { event.preventDefault(); onChange(stops[stops.length - 1]!); }
          }}
        />
      </div>
      <div className="tch-slider__labels">
        {stops.map((stop) => (
          <button
            key={stop}
            type="button"
            className="tch-slider__label"
            data-testid={`${testId}-${stop}`}
            tabIndex={-1}
            aria-pressed={stop === current}
            title={EFFORT_LABELS[stop].band}
            disabled={disabled}
            onClick={() => onChange(stop)}
          >
            {EFFORT_LABELS[stop].short}
          </button>
        ))}
      </div>
      {current ? <p className="tch-effort__hint" data-testid={`${testId}-hint`}>{EFFORT_LABELS[current].band}</p> : null}
    </>
  );
}

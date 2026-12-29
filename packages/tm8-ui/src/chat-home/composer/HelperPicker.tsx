/**
 * WHO CAN HELP: the teammates a "Talk it through" chat may give parts of the work
 * to, each on a model and an effort of its own.
 *
 * The server stores the picks beside the message and tells the agent about them
 * (`teamPayload`). With nobody picked nothing is sent, and the agent chooses. As
 * soon as somebody is picked, an agent without a teammate goes with them: that is
 * what the agent always can start, so its row stands first and cannot be taken out.
 *
 * The model and the effort are the device's own select: this is a menu already, and
 * a second menu inside it would close the first.
 */
import { useMemo, useState } from 'react';
import type { LaunchModelEffort } from '@tm8/contract';
import { EFFORT_LABELS, effortChoiceLabel } from '../../domain/launch';
import type { ChatModelOption, ChatTeammateOption } from '../types';
import { CHAT_WORDS } from '../words';
import { ComposerIcon } from './ComposerIcons';
import {
  effortAvailability, slotEffort, slotModel, TEAM_DEFAULT_EFFORT, teamIsDefault,
  type ComposerTeam, type ModelChoice, type TeamSlot,
} from './composer-model';
import { modelGroups, namedModelChoices } from './model-groups';

/** Past this many teammates the list grows a search field. */
const SEARCH_AT = 6;

/** The picks in a few words, for the row that leads here. */
export function helperWords(team: ComposerTeam, teammates: readonly ChatTeammateOption[], who: string | null): string {
  if (teamIsDefault(team)) return CHAT_WORDS.itChooses(who);
  const names = team.teammates.flatMap(({ teammateId }) => {
    const label = teammates.find((teammate) => teammate.id === teammateId)?.label;
    return label ? [label] : [];
  });
  const more = names.length - 1 + team.workers.length;
  const [first] = names;
  return first === undefined ? CHAT_WORDS.noTeammate : more > 0 ? CHAT_WORDS.andMore(first, more) : first;
}

let addedSeq = 0;
function addedWorkerId(): string {
  addedSeq += 1;
  return `w${Date.now().toString(36)}${addedSeq}`;
}

export interface HelperPickerProps {
  who: string | null;
  team: ComposerTeam;
  onChange: (team: ComposerTeam) => void;
  teammates: readonly ChatTeammateOption[];
  models: readonly ChatModelOption[];
  choices: readonly ModelChoice[];
  /** What an agent without a teammate runs on unless told otherwise: the chat's model. */
  defaultModel: string | null;
  testId?: string;
}

export function HelperPicker({ who, team, onChange, teammates, models, choices, defaultModel, testId = 'tch-team' }: HelperPickerProps) {
  const [query, setQuery] = useState('');
  const others = teammates.filter((teammate) => !team.teammates.some((slot) => slot.teammateId === teammate.id));
  const needle = query.trim().toLowerCase();
  const found = needle ? others.filter((teammate) => teammate.label.toLowerCase().includes(needle)) : others;
  const named = useMemo(() => namedModelChoices(choices, models), [choices, models]);
  const nameOf = (model: string) => named.find((choice) => choice.id === model)?.label;
  const empty = teamIsDefault(team);
  const addWorker = () => onChange(empty
    // The first one is the agent that is always possible, now with settings of its own.
    ? { ...team, worker: { model: defaultModel, effort: TEAM_DEFAULT_EFFORT } }
    : { ...team, workers: [...team.workers, { id: addedWorkerId(), model: null, effort: null }] });
  const slot = { models, choices: named };

  return (
    <div data-testid={`${testId}-picker`}>
      <p className="tch-menu__note">{CHAT_WORDS.helpersMeans(who)}</p>
      {empty ? null : (
        <ul className="tch-helpers__picked" aria-label={CHAT_WORDS.helpers}>
          <Helper {...slot} name={CHAT_WORDS.noTeammate} note={CHAT_WORDS.alwaysPossible} value={team.worker} fallback={defaultModel} testId={`${testId}-worker`}
            onChange={(worker) => onChange({ ...team, worker })} />
          {team.workers.map((worker, index) => (
            <Helper key={worker.id} {...slot} name={CHAT_WORDS.noTeammate} value={worker} fallback={defaultModel} testId={`${testId}-added-${index}`}
              onChange={(next) => onChange({ ...team, workers: team.workers.map((entry) => (entry.id === worker.id ? { ...entry, ...next } : entry)) })}
              onRemove={() => onChange({ ...team, workers: team.workers.filter((entry) => entry.id !== worker.id) })} />
          ))}
          {team.teammates.map((mate) => {
            const teammate = teammates.find((entry) => entry.id === mate.teammateId);
            return teammate ? (
              <Helper key={mate.teammateId} {...slot} name={teammate.label} value={mate} fallback={teammate.model} testId={`${testId}-${teammate.id}`}
                onChange={(next) => onChange({ ...team, teammates: team.teammates.map((entry) => (entry.teammateId === mate.teammateId ? { ...entry, ...next } : entry)) })}
                onRemove={() => onChange({ ...team, teammates: team.teammates.filter((entry) => entry.teammateId !== mate.teammateId) })} />
            ) : null;
          })}
        </ul>
      )}
      {others.length > SEARCH_AT ? (
        <input
          type="search"
          className="tch-helpers__find"
          placeholder={CHAT_WORDS.findTeammate}
          aria-label={CHAT_WORDS.findTeammate}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}
      <div className="tch-choices">
        {found.map((teammate) => (
          <button
            key={teammate.id}
            type="button"
            className="tch-choice"
            data-testid={`${testId}-${teammate.id}`}
            aria-label={CHAT_WORDS.addNamed(teammate.label)}
            onClick={() => onChange({ ...team, teammates: [...team.teammates, { teammateId: teammate.id, model: null, effort: null }] })}
          >
            <ComposerIcon name="plus" className="tch-choice__icon" />
            <span className="tch-choice__text"><span className="tch-choice__name">{teammate.label}</span></span>
            {teammate.model && nameOf(teammate.model) ? <span className="tch-choice__hint">{nameOf(teammate.model)}</span> : null}
          </button>
        ))}
        {found.length === 0 && others.length > 0 ? <p className="tch-menu__note" role="status">{CHAT_WORDS.noSuchTeammate}</p> : null}
        <button type="button" className="tch-choice" data-testid={`${testId}-add-model`} onClick={addWorker}>
          <ComposerIcon name="plus" className="tch-choice__icon" />
          <span className="tch-choice__text"><span className="tch-choice__name">{CHAT_WORDS.addHelper}</span></span>
        </button>
      </div>
    </div>
  );
}

/** One who can help: the name, and under it the model and the effort. */
function Helper({ name, note, value, fallback, onChange, onRemove, models, choices, testId }: {
  name: string;
  note?: string;
  value: TeamSlot;
  fallback: string | null | undefined;
  onChange: (slot: TeamSlot) => void;
  onRemove?: () => void;
  models: readonly ChatModelOption[];
  choices: readonly ModelChoice[];
  testId: string;
}) {
  const model = slotModel(value, fallback);
  const effort = slotEffort(value);
  const { stops } = effortAvailability(models.find((entry) => entry.model === model));
  const levels = stops.length === 0 ? [effort] : stops.includes(effort) ? stops : [effort, ...stops];
  return (
    <li>
      <div className="tch-helper__head">
        <span className="tch-helper__name">{name}</span>
        {note ? <span className="tch-helper__note">{note}</span> : null}
        {onRemove ? (
          <button type="button" className="tch-helper__remove" aria-label={CHAT_WORDS.removeNamed(name)} data-testid={`${testId}-remove`} onClick={onRemove}>
            <ComposerIcon name="close" />
          </button>
        ) : null}
      </div>
      <div className="tch-helper__runs">
        <ModelSelect label={CHAT_WORDS.modelOf(name)} value={model} models={models} choices={choices} testId={`${testId}-model`}
          onChange={(next) => onChange({ ...value, model: next })} />
        <select
          aria-label={CHAT_WORDS.effortOf(name)}
          data-testid={`${testId}-effort`}
          value={effort}
          onChange={(event) => onChange({ ...value, effort: event.target.value as LaunchModelEffort })}
        >
          {levels.map((stop) => <option key={stop} value={stop}>{stop === 'ultra' ? effortChoiceLabel(stop) : EFFORT_LABELS[stop]}</option>)}
        </select>
      </div>
    </li>
  );
}

/** All models by maker, in the device's own list. */
function ModelSelect({ label, value, models, choices, onChange, testId }: {
  label: string;
  value: string | null;
  models: readonly ChatModelOption[];
  choices: readonly ModelChoice[];
  onChange: (model: string | null) => void;
  testId: string;
}) {
  const listed = value !== null && choices.some((choice) => choice.id === value);
  return (
    <select aria-label={label} data-testid={testId} value={value ?? ''} onChange={(event) => onChange(event.target.value || null)}>
      {value === null ? <option value="">{CHAT_WORDS.itsOwnModel}</option> : null}
      {value !== null && !listed ? <option value={value}>{CHAT_WORDS.notOffered}</option> : null}
      {modelGroups(choices, models, '').map(({ maker, choices: rows }) => (
        <optgroup key={maker} label={maker}>
          {rows.map((choice) => <option key={choice.id} value={choice.id} disabled={Boolean(choice.disabledReason)}>{choice.label}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

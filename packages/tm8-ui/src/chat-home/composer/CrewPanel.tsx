/**
 * THE AGENTS A NEW "SPLIT THE WORK" CHAT MAY START, set before the first message.
 *
 * Each line is a teammate, a model with its effort, and what else that agent should
 * get. Under them stands how they are started. None of it is a limit the server
 * keeps: all of it is told to the chat's agent in the first message, which starts
 * them. The panel says so, and the last line shows the exact words it is told.
 */
import { useMemo, useState } from 'react';
import type { EntityId, EntitySummary, LaunchModelEffort } from '@tm8/contract';
import { WORDS } from '../../domain/words';
import { Button } from '../../kit';
import { useMcpCatalog } from '../../mcp/context';
import { ComposerSelect } from '../ComposerSelect';
import { EntryPicker } from '../EntryPicker';
import type { ChatModelOption, ChatTeammateOption } from '../types';
import { CHAT_WORDS, CREW_WORDS } from '../words';
import { ComposerIcon } from './ComposerIcons';
import { ComposerPopover } from './ComposerPopover';
import { ModelEffortPicker } from './ModelEffortPicker';
import {
  CREW_POLICY,
  PERMISSION_RUNGS,
  crewBrief,
  newCrewWorker,
  policyValue,
  workerAccessOptions,
  workerExtraCount,
  type CrewPolicy,
  type CrewSpec,
  type CrewWorker,
  type ModelChoice,
  type PermissionRung,
} from './composer-model';

export interface CrewPanelProps {
  /** Who will start them. */
  who: string | null;
  crew: CrewSpec;
  onChange: (crew: CrewSpec) => void;
  teammates: readonly ChatTeammateOption[];
  models: readonly ChatModelOption[];
  choices: readonly ModelChoice[];
  /** What all of them may do; one of them can be allowed less. */
  permission: PermissionRung;
  onPermissionChange: (rung: PermissionRung) => void;
  policy: CrewPolicy | undefined;
  onPolicyChange: (policy: CrewPolicy) => void;
  skills?: readonly NamedOption[];
  /** Finds a memory of this space by its title. Absent ⇒ none can be added. */
  searchMemories?: ((text: string) => Promise<readonly EntitySummary[]>) | undefined;
  testId?: string;
}

export interface NamedOption {
  id: string;
  label: string;
}

const MAX_AGENTS = 8;

export function CrewPanel({
  who, crew, onChange, teammates, models, choices, permission, onPermissionChange, policy, onPolicyChange, skills = [],
  searchMemories, testId = 'tch-crew',
}: CrewPanelProps) {
  const { catalog } = useMcpCatalog();
  const connectors = useMemo<NamedOption[]>(() => (catalog?.servers ?? []).map(({ title }) => ({ id: title, label: title })), [catalog]);
  const update = (key: string, patch: Partial<CrewWorker>) =>
    onChange({ workers: crew.workers.map((worker) => (worker.key === key ? { ...worker, ...patch } : worker)) });
  const add = () => {
    const first = teammates.find((teammate) => teammate.mode === 'worker' || teammate.mode === 'coordinated-worker') ?? teammates[0];
    const model = models[0];
    onChange({
      workers: [...crew.workers, newCrewWorker({
        teammateId: first?.id ?? '',
        model: model?.model ?? '',
        effort: model?.efforts?.includes('high') ? 'high' : model?.efforts?.[0] ?? null,
      })],
    });
  };
  const full = crew.workers.length >= MAX_AGENTS;
  const refused = teammates.length === 0 ? CREW_WORDS.nobody : full ? CREW_WORDS.full(MAX_AGENTS) : undefined;
  const brief = crewBrief(crew, { teammates, models, permission, policy });
  return (
    <section className="tch-crew" data-testid={testId} aria-label={CREW_WORDS.title}>
      <header className="tch-crew__head">
        <h3 className="tch-crew__title">{CREW_WORDS.title}</h3>
        <Button data-testid={`${testId}-add`} onClick={add} {...(refused ? { refused } : {})}>{CREW_WORDS.add}</Button>
      </header>
      {crew.workers.length === 0 ? <p className="tch-crew__note">{CREW_WORDS.none(who)}</p> : (
        <>
          <ol className="tch-crew__list">
            {crew.workers.map((worker, index) => (
              <CrewRow
                key={worker.key}
                n={index + 1}
                worker={worker}
                teammates={teammates}
                models={models}
                choices={choices}
                permission={permission}
                skills={skills}
                connectors={connectors}
                searchMemories={searchMemories}
                onChange={(patch) => update(worker.key, patch)}
                onRemove={() => onChange({ workers: crew.workers.filter((entry) => entry.key !== worker.key) })}
                testId={`${testId}-w${index + 1}`}
              />
            ))}
          </ol>
          <div className="tch-crew__policy" data-testid={`${testId}-policy`}>
            <PolicyRow label={CREW_WORDS.mayDo} testId={`${testId}-may`} value={permission}
              choices={PERMISSION_RUNGS.map(({ id, says }) => ({ id, label: says }))} onChange={(id) => onPermissionChange(id as PermissionRung)} />
            {CREW_POLICY.map((field) => (
              <PolicyRow key={field.key} label={field.label} testId={`${testId}-${field.key}`} value={policyValue(field, policy)}
                choices={field.choices} onChange={(id) => onPolicyChange({ ...policy, [field.key]: id })} />
            ))}
          </div>
        </>
      )}
      {brief ? (
        <details className="tch-crew__brief" data-testid={`${testId}-brief`}>
          <summary>{CREW_WORDS.told(who)}</summary>
          <pre>{brief.trim()}</pre>
        </details>
      ) : null}
    </section>
  );
}

function PolicyRow({ label, value, choices, onChange, testId }: {
  label: string; value: string; choices: readonly NamedOption[]; onChange: (id: string) => void; testId: string;
}) {
  return (
    <div className="tch-crew__rule">
      <span>{label}</span>
      <ComposerSelect label={label} testId={testId} options={choices} value={value} onChange={onChange} emptyNote="" />
    </div>
  );
}

function CrewRow({ n, worker, teammates, models, choices, permission, skills, connectors, searchMemories, onChange, onRemove, testId }: {
  n: number;
  worker: CrewWorker;
  teammates: readonly ChatTeammateOption[];
  models: readonly ChatModelOption[];
  choices: readonly ModelChoice[];
  permission: PermissionRung;
  skills: readonly NamedOption[];
  connectors: readonly NamedOption[];
  searchMemories: CrewPanelProps['searchMemories'];
  onChange: (patch: Partial<CrewWorker>) => void;
  onRemove: () => void;
  testId: string;
}) {
  const extra = workerExtraCount(worker);
  /** The titles of memories found here; the worker itself keeps ids for the agent that starts it. */
  const [titles, setTitles] = useState<ReadonlyMap<string, string>>(new Map());
  return (
    <li className="tch-crew__row" data-testid={testId}>
      <ComposerSelect
        label={`${CREW_WORDS.agent(n)}: ${WORDS.whoDoesIt}`}
        testId={`${testId}-teammate`}
        options={teammates.map((teammate) => ({ id: teammate.id, label: teammate.label, actor: { id: teammate.id, avatar: teammate.avatar ?? null } }))}
        value={worker.teammateId}
        onChange={(id) => onChange({ teammateId: id as EntityId })}
        emptyNote={CREW_WORDS.nobody}
      />
      <ModelEffortPicker
        label={`${CREW_WORDS.agent(n)}: ${CHAT_WORDS.model}`}
        testId={`${testId}-model`}
        models={models}
        choices={choices}
        value={worker.model}
        onChange={(model) => {
          const next = models.find((entry) => entry.model === model);
          onChange({ model, effort: worker.effort && next?.efforts?.includes(worker.effort) ? worker.effort : next?.efforts?.[0] ?? null });
        }}
        effort={worker.effort}
        onEffortChange={(effort: LaunchModelEffort) => onChange({ effort })}
      />
      <ComposerPopover
        label={`${CREW_WORDS.agent(n)}: ${CREW_WORDS.more}`}
        heading={CREW_WORDS.agent(n)}
        testId={`${testId}-gear`}
        badge={extra}
        menuWidth={340}
        menuHeight={460}
        fitViewport
        trigger={<span className="tch-pop__value">{CREW_WORDS.more}</span>}
      >
        {() => (
          <div className="tch-crew__form" data-testid={`${testId}-gearform`}>
            <label className="tch-field">
              <span className="tch-field__label">{WORDS.mayDo}</span>
              <select
                data-testid={`${testId}-access`}
                value={worker.accessMode ?? ''}
                onChange={(event) => onChange({ accessMode: (event.target.value || null) as CrewWorker['accessMode'] })}
              >
                <option value="">{CREW_WORDS.sameAsAll}</option>
                {workerAccessOptions(permission).map((option) => (
                  <option key={option.id} value={option.id} disabled={Boolean(option.disabledReason)}>
                    {option.disabledReason ? `${option.label} (${option.disabledReason})` : option.label}
                  </option>
                ))}
              </select>
            </label>
            <NamesField label={CREW_WORDS.skills} testId={`${testId}-skills`} values={worker.skills} options={skills} onChange={(next) => onChange({ skills: next })} />
            <NamesField label={CREW_WORDS.connectors} testId={`${testId}-mcps`} values={worker.mcps} options={connectors} onChange={(next) => onChange({ mcps: next })} />
            {searchMemories ? (
              <div className="tch-field">
                <span className="tch-field__label">{CREW_WORDS.memories}</span>
                <Picked values={worker.memories} nameOf={(id) => titles.get(id) ?? CREW_WORDS.memory} onChange={(memories) => onChange({ memories })} />
                <EntryPicker
                  label={CREW_WORDS.findMemory}
                  testId={`${testId}-memories`}
                  focus={false}
                  search={searchMemories}
                  taken={(entry) => worker.memories.includes(entry.id)}
                  onPick={(entry) => {
                    setTitles((current) => new Map(current).set(entry.id, entry.title));
                    onChange({ memories: [...worker.memories, entry.id] });
                  }}
                />
              </div>
            ) : null}
            <label className="tch-field">
              <span className="tch-field__label">{CREW_WORDS.extra}</span>
              <textarea data-testid={`${testId}-prompt`} rows={2} value={worker.promptExtra} onChange={(event) => onChange({ promptExtra: event.target.value })} />
            </label>
          </div>
        )}
      </ComposerPopover>
      <button type="button" className="tch-iconbtn" data-testid={`${testId}-remove`} aria-label={CREW_WORDS.remove(n)} title={CREW_WORDS.remove(n)} onClick={onRemove}>
        <ComposerIcon name="close" />
      </button>
    </li>
  );
}

/** What was picked, each with its way out. */
function Picked({ values, nameOf, onChange }: { values: readonly string[]; nameOf: (id: string) => string; onChange: (values: string[]) => void }) {
  if (values.length === 0) return null;
  return (
    <ul className="tch-picked">
      {values.map((value) => (
        <li key={value}>
          <span>{nameOf(value)}</span>
          <button type="button" className="tch-iconbtn" aria-label={CHAT_WORDS.removeNamed(nameOf(value))} onClick={() => onChange(values.filter((entry) => entry !== value))}>
            <ComposerIcon name="close" size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Several of a short list, by name: the device's own select adds, a press removes. */
function NamesField({ label, values, options, onChange, testId }: {
  label: string; values: readonly string[]; options: readonly NamedOption[]; onChange: (values: string[]) => void; testId: string;
}) {
  const left = options.filter((option) => !values.includes(option.id));
  return (
    <div className="tch-field">
      <span className="tch-field__label">{label}</span>
      <Picked values={values} nameOf={(id) => options.find((option) => option.id === id)?.label ?? id} onChange={onChange} />
      {left.length > 0 ? (
        <select data-testid={testId} aria-label={label} value="" onChange={(event) => { if (event.target.value) onChange([...values, event.target.value]); }}>
          <option value="">{CHAT_WORDS.add}</option>
          {left.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>
      ) : values.length === 0 ? <span className="tch-crew__note">{CREW_WORDS.noneHere}</span> : null}
    </div>
  );
}

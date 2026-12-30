/**
 * WHAT IS BEHIND THE ROBOT AND THE FOLDER. A panel stays open while things are
 * changed in it: nothing in here closes it.
 */
import { useState, type ReactNode } from 'react';
import type { LaunchModelEffort } from '@tm8/contract';

import { ACCESS_MODE_CYCLE, agentTool, describeAccessMode, effortChoiceLabel, effortLabel, type LaunchAccessMode, type LaunchTeammate, type WorkdirMode } from '../domain/launch';
import { Avatar } from '../kit';
import type { ComposerWorkdir } from './NewSessionComposer';
import { VERBS, type JevButton, type LaunchVerb } from './LaunchCardV3';
import { ChoiceList, LaunchGroups, type LaunchGroupDef } from './LaunchGroups';
import { projectWords } from './launch-projects';

export interface LaunchCardModel {
  id: string;
  label: string;
  note?: string;
  /** Who serves it: the list's group. */
  provider?: string;
  /** Which tool runs it. */
  agentTool?: string;
}

/** Jev's teammate or model, shown with its reason and applied ONLY when clicked (owner, form 01a0df34-2cd4). */
export interface JevMenuSuggestion {
  label: string;
  reason: string;
  /** The launch already runs with it. */
  current: boolean;
  /** Why it can't be applied here; null when it can. */
  refusal: string | null;
  onApply(): void;
}

const PROVIDER_WORD: Readonly<Record<string, string>> = {
  anthropic: 'Anthropic', openai: 'OpenAI', moonshot: 'Moonshot AI', grok: 'xAI', deepseek: 'DeepSeek', antigravity: 'Google Antigravity', custom: 'Added in this browser',
};

/** "Default", "Full access", and what it means. */
export function accessWords(mode: LaunchAccessMode | null): { name: string; hint: string } {
  const [name = '', hint = ''] = describeAccessMode(mode).split(' · ');
  return { name, hint: mode === null ? 'As this teammate is set up' : hint.charAt(0).toUpperCase() + hint.slice(1) };
}

function Segments<V extends string>({ label, options, value, onChange, testId }: {
  label: string; options: readonly { value: V; name: string; title?: string }[]; value: V | null; onChange(next: V): void; testId: string;
}) {
  return (
    <div className="lcd-seg" role="radiogroup" aria-label={label} data-testid={testId}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} title={o.title} data-testid={`${testId}-${o.value}`} onClick={() => onChange(o.value)}>{o.name}</button>
      ))}
    </div>
  );
}

export interface RobotPanelProps {
  verb: LaunchVerb;
  onVerbChange(next: LaunchVerb): void;
  /** A dispatcher decides the rest, so there is nothing more to set. */
  handOver: boolean;
  teammates: readonly LaunchTeammate[];
  teammateId: string | null;
  onPickTeammate(id: string): void;
  models: readonly LaunchCardModel[];
  model: string | null;
  onPickModel(id: string): void;
  effortStops: readonly LaunchModelEffort[];
  effort: LaunchModelEffort | null;
  onEffortChange(next: LaunchModelEffort): void;
  accessMode: LaunchAccessMode | null;
  onAccessModeChange(next: LaunchAccessMode | null): void;
  /** The node fixes the access for this role, and why. */
  accessLock: string | null;
  login: LaunchGroupDef | null;
  remember: boolean;
  onRememberChange(next: boolean): void;
  restoredLine: string | null;
  jev: JevButton | null;
  jevTeammate: JevMenuSuggestion | null;
  jevModel: JevMenuSuggestion | null;
}

/** Many teammates get a field to find one. */
const FIND_OVER = 10;

export function RobotPanel(props: RobotPanelProps) {
  const { verb, handOver, teammates, teammateId, models, model, effortStops, effort, accessMode, accessLock } = props;
  const [query, setQuery] = useState('');
  const chosen = teammates.find((t) => t.id === teammateId) ?? teammates[0] ?? null;
  const needle = query.trim().toLowerCase();
  const shown = needle ? teammates.filter((t) => t.name.toLowerCase().includes(needle)) : teammates;
  const access = accessWords(accessLock ? 'fullAccess' : accessMode);
  const providers = [...new Set(models.map((m) => m.provider ?? 'other'))];
  const modelRow: LaunchGroupDef = {
    id: 'model', title: 'Model', value: models.find((m) => m.id === model)?.label ?? model ?? 'None',
    body: (
      <div role="radiogroup" aria-label="Model" data-testid="nsx-model-menu">
        {models.length === 0 ? <p className="lcd-p">No models are known here.</p> : null}
        {providers.map((provider) => {
          const rows = models.filter((m) => (m.provider ?? 'other') === provider);
          const tools = [...new Set(rows.map((r) => r.agentTool).filter(Boolean))].map((t) => agentTool(t)?.label ?? t).join(', ');
          return (
            <div key={provider} role="group" aria-label={PROVIDER_WORD[provider] ?? provider}>
              <div className="lcd-grp">{PROVIDER_WORD[provider] ?? provider}{tools ? <span>{tools}</span> : null}</div>
              {rows.map((m) => (
                <button key={m.id} type="button" role="radio" aria-checked={m.id === model} className="lcd-mi" title={m.note} onClick={() => props.onPickModel(m.id)}>
                  <span className="lcd-r__n">{m.label}</span><span className="lcd-ck" aria-hidden="true">{m.id === model ? '✓' : ''}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
    ),
  };
  return (
    <>
      <Segments label="Role" testId="lcd-verb" options={VERBS.map((v) => ({ value: v.id, name: v.label, title: v.desc }))} value={verb} onChange={props.onVerbChange} />
      <p className="lcd-p" data-testid="lcd-verb-says">{handOver
        ? 'A dispatcher picks the teammate, model and place, and starts it. Only the task and your notes are sent.'
        : VERBS.find((v) => v.id === verb)?.desc}</p>
      {handOver ? null : (
        <>
          {props.jevTeammate ? <Suggestion s={props.jevTeammate} testId="lcd3-jev-teammate" /> : null}
          {teammates.length > FIND_OVER ? <input type="text" className="lcd-in" placeholder="Find a teammate" aria-label="Find a teammate" value={query} onChange={(event) => setQuery(event.target.value)} /> : null}
          <div className="lcd-bots" role="radiogroup" aria-label="Teammate" data-testid="nsx-team-menu">
            {shown.map((t) => (
              <button key={t.id} type="button" role="radio" aria-checked={t.id === chosen?.id} title={t.name} data-testid={`lcd-bot-${t.id}`} onClick={() => props.onPickTeammate(t.id)}>
                <Avatar actorId={t.id} provenance="agent" label={t.name} initials={t.initial} size={32} {...(t.id === chosen?.id ? { model, effort } : {})} />
                <span>{t.name}</span>
              </button>
            ))}
            {shown.length === 0 ? <p className="lcd-p">{needle ? `Nobody matches “${query.trim()}”.` : 'No teammates in this space yet.'}</p> : null}
          </div>
          {props.jevModel ? <Suggestion s={props.jevModel} testId="lcd3-jev-model" /> : null}
          <LaunchGroups groups={[modelRow]} />
          <div className="lcd-line">
            <span>Effort</span>
            {effortStops.length > 0
              ? <Segments label="Effort" testId="nsx-effort" options={effortStops.map((stop) => ({ value: stop, name: effortLabel(stop), title: effortChoiceLabel(stop) }))} value={effort} onChange={props.onEffortChange} />
              : <span className="lcd-r__s" data-testid="nsx-effort-none">This model has none to set</span>}
          </div>
          <LaunchGroups groups={[
            {
              id: 'access', title: 'Permissions', value: access.name, changed: !accessLock && accessMode !== null,
              body: accessLock ? <p className="lcd-p">{accessLock}</p> : (
                <ChoiceList label="Permissions" testId="nsx-perm" value={accessMode ?? ''} onChange={(next) => props.onAccessModeChange(next === '' ? null : next)}
                  choices={ACCESS_MODE_CYCLE.map((mode) => ({ value: mode ?? ('' as const), name: accessWords(mode).name, sub: accessWords(mode).hint }))} />
              ),
            },
            ...(props.login ? [props.login] : []),
          ]} />
          <label className="lcd-r">
            <input type="checkbox" checked={props.remember} data-testid="lcd-remember" onChange={(event) => props.onRememberChange(event.target.checked)} />
            <span className="lcd-r__n">Remember this for {chosen?.name ?? 'the teammate'}<small data-testid="lcd-restored">{props.restoredLine ? `As last time: ${props.restoredLine}` : 'Nothing remembered yet'}</small></span>
          </label>
          {props.jev ? <JevLines jev={props.jev} /> : null}
        </>
      )}
    </>
  );
}

function Suggestion({ s, testId }: { s: JevMenuSuggestion; testId: string }) {
  return (
    <button type="button" className="lcd-suggest" data-testid={testId} aria-disabled={Boolean(s.refusal) || s.current || undefined} onClick={() => { if (!s.refusal && !s.current) s.onApply(); }}>
      ✦ {s.current ? 'Jev’s pick' : 'Jev suggests'}: {s.label}<small>{s.refusal ?? s.reason}</small>
    </button>
  );
}

function JevLines({ jev }: { jev: JevButton }) {
  if (jev.status === 'off') {
    return <p className="lcd-p" data-testid="lcd3-jev" data-status="off">✦ {jev.reason ?? 'Jev is off.'} {jev.onFixKey ? <button type="button" className="lcd-link" data-testid="lcd3-jev-fix" onClick={jev.onFixKey}>Add a key</button> : null}</p>;
  }
  if (jev.status !== 'done') {
    return (
      <p className="lcd-p">
        <button type="button" className="lcd-link" data-testid="lcd3-jev" data-status={jev.status} aria-disabled={jev.status === 'busy' || undefined} onClick={() => { if (jev.status !== 'busy') jev.onAsk(); }}>
          ✦ {jev.status === 'busy' ? 'Asking Jev…' : 'Ask Jev who and what fits'}
        </button>
        {jev.status === 'stale' ? ' Its picks were for another teammate and are gone.' : null}
      </p>
    );
  }
  return (
    <div className="lcd-p" data-testid="lcd3-jev" data-status="done">
      ✦ Jev chose {jev.picked}, left out {jev.leftOut}{jev.cost ? ` (${jev.cost})` : ''}.
      {jev.teammate ? <span data-testid="lcd3-jev-teammate-applied"> It picked {jev.teammate}.</span> : null}{' '}
      <button type="button" className="lcd-link" data-testid="lcd3-jev-undo" onClick={jev.onUndo}>Undo</button>{' '}
      <button type="button" className="lcd-link" data-testid="lcd3-jev-again" onClick={jev.onAskAgain}>Ask again</button>
      {jev.failures.map((f) => (
        <div key={f.group}>No answer for {f.group} ({f.reason}). <button type="button" className="lcd-link" data-testid={`lcd3-jev-retry-${f.group}`} onClick={f.onRetry}>Try again</button></div>
      ))}
    </div>
  );
}

export interface PlacePanelProps {
  workdirs: readonly ComposerWorkdir[];
  workdirId: string;
  onPickWorkdir(id: string): void;
  workdirMode: WorkdirMode;
  onWorkdirModeChange(next: WorkdirMode): void;
  /** False without a project: there is nothing to copy. */
  workdirChoosable: boolean;
  worktreeBaseRef: string | null;
  onWorktreeBaseRefChange(next: string | null): void;
}

/** "tm8, own worktree": what the folder icon says. */
export function placeWords(p: Pick<PlacePanelProps, 'workdirs' | 'workdirId' | 'workdirMode' | 'workdirChoosable' | 'worktreeBaseRef'>): string {
  const chosen = p.workdirs.find((w) => w.id === p.workdirId);
  if (!chosen || !p.workdirChoosable) return 'No project';
  return `${projectWords(chosen.name, chosen.detail)}, ${p.workdirMode === 'worktree' ? `own worktree${p.worktreeBaseRef ? ` from ${p.worktreeBaseRef}` : ''}` : 'shared folder'}`;
}

export function PlacePanel(p: PlacePanelProps): ReactNode {
  return (
    <>
      <ChoiceList label="Project" testId="nsx-workdir" value={p.workdirId} onChange={p.onPickWorkdir}
        choices={[
          ...p.workdirs.filter((w) => w.id !== 'scratch').map((w) => ({ value: w.id, name: projectWords(w.name, w.detail), sub: w.detail || undefined, off: w.disabledReason })),
          { value: 'scratch', name: 'No project', sub: 'Starts in an empty folder' },
        ]} />
      {p.workdirChoosable ? (
        <>
          <div className="lcd-grp">Folder</div>
          <ChoiceList<WorkdirMode> label="Folder" testId="nsx-copy" value={p.workdirMode} onChange={p.onWorkdirModeChange}
            choices={[
              { value: 'worktree', name: 'Own worktree', sub: 'A new branch that nothing else edits' },
              { value: 'project', name: 'Shared folder', sub: 'The project as it is now, with unsaved changes' },
            ]} />
          {p.workdirMode === 'worktree' ? (
            <label className="lcd-line"><span>Branch from</span>
              <input type="text" className="lcd-in" data-testid="lcd-base-ref" placeholder="the default branch" value={p.worktreeBaseRef ?? ''} onChange={(event) => p.onWorktreeBaseRefChange(event.target.value.trim() || null)} />
            </label>
          ) : null}
        </>
      ) : null}
    </>
  );
}

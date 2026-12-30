import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { EntityDetail, EntityId, EntitySummary, LaunchDefaultsResult } from '@tm8/contract';

import { useEntityEdit, type AuthoringCommands } from '../authoring';
import type { KindConfig } from '../domain/types';
import { Markdown } from '../kit';
import type { LoadLaunchDefaults } from '../launch-selection/port';
import { McpEquipment } from '../mcp/McpEquipment';
import { MemorySetBlock, edgesOf, suggestedOf, type MemoryAuthoring } from '../panels/bodies/MemorySetBlock';
import { SkillEquipment } from '../skills/SkillEquipment';
import { MemoryRuleBlock, ToolSwitchBlock } from './TeammateRules';
import { ancestorsOf, subtreeOf } from './layout';
import './entity-map.css';

/**
 * ONE ENTITY'S SETTINGS, beside the map (a sheet over it on the phone).
 *
 * Every control here is one tm8 already has, gathered from the entity's page:
 * the working set, the skill and connector rows, the prompt. What is new is
 * what the map is about, the parent link and what comes down it.
 *
 * WHAT IT "STARTS WITH" IS ASKED OF THE NODE (`launch.defaults`), never worked
 * out here from edges, so this panel and a spawn cannot disagree. Edges are
 * read only to say WHICH entity up the chain a memory came from.
 *
 * The tabs are the registry's: a tab exists only where the kind declares the
 * block it shows.
 */
export interface MapInspectorProps {
  detail: EntityDetail | null;
  config: KindConfig;
  rows: readonly EntitySummary[];
  /** An entity just made from the map: open on its name. */
  fresh: boolean;
  detailOf: (id: string) => EntityDetail | null;
  /** Ask for a detail this panel needs and does not have yet. */
  need: (id: string) => void;
  commands: AuthoringCommands;
  loadDefaults?: LoadLaunchDefaults;
  memoryAuthoring: MemoryAuthoring | null;
  onSaved: (id: EntityId) => void;
  /** Move under `parentId`; rejects with what the node said. */
  onLink: (parentId: EntityId | null) => Promise<void>;
  onAddChild?: () => void;
  onSelect: (id: string) => void;
  onOpenEntity: (id: string) => void;
  onOpenPage: () => void;
  /** Absent where the host's own frame already closes it (the phone sheet). */
  onClose?: () => void;
}

type Tab = 'knows' | 'rules' | 'prompt' | 'links' | 'tools' | 'skills' | 'connectors';
const TAB_LABEL: Record<Tab, string> = {
  knows: 'Knows',
  rules: 'Rules',
  prompt: 'Prompt',
  links: 'Links',
  tools: 'Tools',
  skills: 'Skills',
  connectors: 'Connectors',
};

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

export function MapInspector(props: MapInspectorProps) {
  const { detail, config } = props;
  const blocks = config.panel.blocks ?? [];
  const memoryBlock = blocks.find((b) => b.block === 'memory-set');
  const bioBlock = blocks.find((b) => b.block === 'bio');
  const hasSkills = blocks.some((b) => b.block === 'skill-equipment');
  const rules = config.list.map?.rules === true;
  const tabs: Tab[] = [
    ...(memoryBlock ? (['knows'] as const) : []),
    ...(memoryBlock && rules ? (['rules'] as const) : []),
    ...(bioBlock ? (['prompt'] as const) : []),
    'links',
    ...(rules ? (['tools'] as const) : []),
    ...(hasSkills ? (['skills'] as const) : []),
    ...(config.mcpEquipment ? (['connectors'] as const) : []),
  ];
  const [tab, setTab] = useState<Tab>(tabs[0]!);
  const id = detail?.id ?? null;
  useEffect(() => {
    if (props.fresh && bioBlock) setTab('prompt');
  }, [props.fresh, id]); // eslint-disable-line react-hooks/exhaustive-deps

  const byId = useMemo(() => new Map(props.rows.map((row) => [row.id as string, row])), [props.rows]);
  const above = useMemo(() => (id === null ? [] : ancestorsOf(id, byId)), [id, byId]);
  const defaults = useDefaults(detail, above, props, memoryBlock?.params ?? null);

  if (!detail) {
    return (
      <div className="em-panel" data-testid="map-inspector">
        <p className="em-note" role="status">Loading…</p>
      </div>
    );
  }

  const parent = above[0] ?? null;
  const waiting = memoryBlock?.params ? suggestedOf(detail, memoryBlock.params).length : 0;
  const noun = config.label.toLowerCase();
  const map = config.list.map!;
  return (
    <section className="em-panel" aria-label={`${detail.title} settings`} data-testid="map-inspector">
      <header className="em-panel__head">
        <div>
          <h2>{detail.title}</h2>
          <p className="em-note">{parent ? `${map.link} ${parent.title}` : `A base ${config.label.toLowerCase()}`}</p>
        </div>
        <button type="button" className="em-btn" onClick={props.onOpenPage}>
          Open full page
        </button>
        {props.onClose ? (
          <button type="button" className="em-close" aria-label="Close settings" onClick={props.onClose}>
            ✕
          </button>
        ) : null}
      </header>
      <div className="em-tabs" role="tablist" aria-label={`${config.label} settings`}>
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`em-tab-${t}`}
            aria-selected={t === tab}
            aria-controls="em-tabpanel"
            onClick={() => setTab(t)}
          >
            {TAB_LABEL[t]}
            {t === 'knows' && waiting > 0 ? <i aria-label={`, ${waiting} waiting for you`}>{waiting}</i> : null}
          </button>
        ))}
      </div>
      <div className="em-panel__body" id="em-tabpanel" role="tabpanel" aria-labelledby={`em-tab-${tab}`} key={`${detail.id}:${tab}`}>
        {tab === 'knows' ? (
          <Knows {...props} detail={detail} above={above} defaults={defaults} params={memoryBlock?.params ?? {}} />
        ) : null}
        {tab === 'rules' ? <MemoryRuleBlock detail={detail} noun={noun} commands={props.commands} onSaved={props.onSaved} /> : null}
        {tab === 'tools' ? <ToolSwitchBlock detail={detail} noun={noun} commands={props.commands} onSaved={props.onSaved} /> : null}
        {tab === 'prompt' ? (
          <Prompt {...props} detail={detail} source={String(bioBlock?.params?.source ?? '')} />
        ) : null}
        {tab === 'links' ? <Links {...props} detail={detail} parent={parent} hidden={[memoryBlock?.params?.edgeType, memoryBlock?.params?.suggestedType]} /> : null}
        {tab === 'skills' ? (
          <>
            <SkillEquipment detail={detail} port={props.commands.skills} onOpenEntity={props.onOpenEntity} />
            <ComesDown
              items={(defaults.result?.skills.items ?? []).filter((item) => item.via === 'inherited')}
              from={(skillId) => above.find((up) => equips(props.detailOf(up.id), skillId)) ?? null}
              onOpenEntity={props.onOpenEntity}
            />
          </>
        ) : null}
        {tab === 'connectors' ? (
          <>
            <McpEquipment key={detail.id} targetId={detail.id} />
            {parent ? (
              <p className="em-note">
                It can also use the connectors switched on for {above.map((up) => up.title).join(', ')}.
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    </section>
  );
}

const equips = (detail: EntityDetail | null, skillId: string): boolean =>
  detail?.connections.outgoing.some((g) => g.type === 'equips' && g.edges.some((e) => e.target.id === skillId)) ?? false;

interface Defaults {
  result: LaunchDefaultsResult | null;
  failed: boolean;
}

/** `launch.defaults`, asked again whenever something that decides it moved. */
function useDefaults(
  detail: EntityDetail | null,
  above: readonly EntitySummary[],
  props: MapInspectorProps,
  params: Readonly<Record<string, string | number | boolean>> | null,
): Defaults {
  const { loadDefaults, detailOf, need } = props;
  const [state, setState] = useState<Defaults & { id: string | null }>({ id: null, result: null, failed: false });
  const id = detail?.id ?? null;

  const missing = above.find((up) => detailOf(up.id) === null)?.id ?? null;
  useEffect(() => {
    if (missing !== null) need(missing);
  }, [missing, need]);

  const facts = [detail, ...above.map((up) => detailOf(up.id))]
    .map((d) => (d ? `${d.id}:${d.version}:${params ? edgesOf(d, params).map((e) => e.id).join(',') : ''}` : '?'))
    .join('|');
  useEffect(() => {
    if (id === null || !loadDefaults) return;
    let live = true;
    const input = { teamMemberId: id };
    setState((prev) => (prev.id === id ? prev : { id, result: loadDefaults.peek?.(input) ?? null, failed: false }));
    loadDefaults(input).then(
      (result) => live && setState({ id, result, failed: false }),
      () => live && setState((prev) => ({ ...prev, id, failed: true })),
    );
    return () => {
      live = false;
    };
  }, [id, facts, loadDefaults]);
  return state.id === id ? state : { result: null, failed: false };
}

type TabProps = MapInspectorProps & { detail: EntityDetail };

function Knows({
  detail,
  config,
  above,
  defaults,
  params,
  detailOf,
  memoryAuthoring,
  onOpenEntity,
}: TabProps & {
  above: readonly EntitySummary[];
  defaults: Defaults;
  params: Readonly<Record<string, string | number | boolean>>;
}) {
  const group = defaults.result?.memories ?? null;
  const inherited = group?.items.filter((item) => item.via === 'inherited') ?? [];
  const used = group?.items.reduce((sum, item) => sum + item.promptBytes, 0) ?? 0;
  const noun = config.label.toLowerCase();
  const verb = config.list.map!.verb;
  return (
    <>
      {group ? (
        <div className="em-sum">
          <p>
            Starts every session knowing <b>{count(group.total, 'memory', 'memories')}</b>
            {inherited.length > 0 ? `, ${inherited.length === group.total ? 'all' : `${inherited.length} of them`} from what it ${verb}` : ''}.
          </p>
          {group.budget !== null ? (
            <>
              <div className="em-meter" aria-hidden="true">
                <i style={{ width: `${Math.min(100, (used / group.budget) * 100)}%` }} />
              </div>
              <p className="em-note">
                {kb(used)} of {kb(group.budget)}. Past that, its own are kept before the ones that come down.
              </p>
            </>
          ) : null}
        </div>
      ) : defaults.failed ? (
        <p className="em-note" role="alert">What this {noun} starts with could not be read.</p>
      ) : null}
      <h3>Its own</h3>
      <MemorySetBlock
        detail={detail}
        params={{ ...params, empty: `Nothing of its own yet.` }}
        onOpenEntity={onOpenEntity}
        authoring={memoryAuthoring}
      />
      {above.length > 0 ? (
        <>
          <h3>From what it {verb}</h3>
          {inherited.length > 0 ? (
            <ComesDown
              items={inherited}
              from={(memoryId) =>
                above.find((up) => {
                  const d = detailOf(up.id);
                  return d !== null && edgesOf(d, params).some((edge) => edge.target.id === memoryId);
                }) ?? null}
              onOpenEntity={onOpenEntity}
            />
          ) : (
            <p className="em-note">
              {group ? `${above.map((up) => up.title).join(', ')} ${above.length === 1 ? 'has' : 'have'} no memories to pass down.` : 'Reading…'}
            </p>
          )}
        </>
      ) : (
        <p className="em-note em-gap">Nothing comes down to it, because it stands on its own.</p>
      )}
    </>
  );
}

function ComesDown({
  items,
  from,
  onOpenEntity,
}: {
  items: LaunchDefaultsResult['memories']['items'];
  from: (id: string) => EntitySummary | null;
  onOpenEntity: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <ul className="em-down" aria-label="Comes down to it">
      {items.map((item) => {
        const source = from(item.entityId);
        return (
          <li key={item.entityId}>
            <button type="button" onClick={() => onOpenEntity(item.entityId)}>
              <span>{item.title}</span>
              {source ? <small>From {source.title}</small> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Prompt({ detail, source, fresh, commands, onSaved, config }: TabProps & { source: string }) {
  const text = String((detail.content as unknown as Record<string, unknown>)[source] ?? '');
  const nameRef = useRef<HTMLInputElement | null>(null);
  const edit = useEntityEdit({ detail, commands, onSaved: () => onSaved(detail.id) });
  const begin = () => edit.begin({ title: detail.title, text });
  useEffect(() => {
    if (!fresh || edit.unavailable) return;
    begin();
    requestAnimationFrame(() => nameRef.current?.select());
  }, [fresh, detail.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!edit.open) {
    return (
      <>
        {text ? <Markdown source={text} className="em-prose" /> : <p className="em-note">No prompt yet.</p>}
        <button
          type="button"
          className="em-btn em-btn--main"
          disabled={edit.unavailable !== null}
          title={edit.unavailable ? `${edit.unavailable.cause}: ${edit.unavailable.remedy}` : undefined}
          onClick={begin}
        >
          Edit name and prompt
        </button>
        {edit.unavailable ? <p className="em-note">{edit.unavailable.cause}: {edit.unavailable.remedy}.</p> : null}
      </>
    );
  }

  const title = (edit.values.title ?? '').trim();
  const saving = edit.state.phase === 'saving';
  const problem = edit.state.phase === 'conflict' || edit.state.phase === 'refused' ? edit.state.failure : null;
  return (
    <form
      className="em-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!title || !edit.dirty || saving) return;
        void edit.save({
          ...(title !== detail.title ? { title } : {}),
          ...(edit.values.text !== edit.initialValues.text ? { content: { [source]: edit.values.text } } : {}),
        });
      }}
    >
      <label>
        Name
        <input ref={nameRef} value={edit.values.title ?? ''} onChange={(e) => edit.set('title', e.target.value)} />
      </label>
      <label>
        Prompt
        <small>What this {config.label.toLowerCase()} is for and how it works.</small>
        <textarea rows={10} value={edit.values.text ?? ''} onChange={(e) => edit.set('text', e.target.value)} />
      </label>
      {problem ? (
        <p role="alert" className="em-problem">
          {edit.state.phase === 'conflict'
            ? 'Someone changed this while you were editing. Copy your text, cancel, and edit again.'
            : `${problem.cause}. ${problem.detail}`}
        </p>
      ) : null}
      <div className="em-acts">
        <button type="submit" className="em-btn em-btn--main" disabled={!title || !edit.dirty || saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="em-btn" onClick={edit.cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Links({
  detail,
  config,
  rows,
  parent,
  hidden,
  onLink,
  onAddChild,
  onSelect,
  onOpenEntity,
}: TabProps & { parent: EntitySummary | null; hidden: readonly unknown[] }) {
  const map = config.list.map!;
  const noun = config.label.toLowerCase();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const below = useMemo(() => subtreeOf(detail.id, rows), [detail.id, rows]);
  const options = useMemo(
    () => rows.filter((row) => row.deletedAt === null && !below.has(row.id)).sort((a, b) => a.title.localeCompare(b.title)),
    [rows, below],
  );
  const children = rows.filter((row) => row.deletedAt === null && row.parentId === detail.id);
  const canEdit = detail.capabilities.canEdit;

  /* The other tabs own these edges; listing them twice would be two places to
     look for one fact. */
  const elsewhere = new Set<unknown>([...hidden, 'equips']);
  const others = [...detail.connections.outgoing, ...detail.connections.incoming]
    .filter((group) => !elsewhere.has(group.type) && group.edges.length > 0);

  const link = async (next: string) => {
    setPending(true);
    setFailure(null);
    try {
      await onLink(next === '' ? null : (next as EntityId));
    } catch (error) {
      setFailure(String((error as { message?: string })?.message ?? error));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <label className="em-field">
        {map.link}
        <select
          value={parent?.id ?? ''}
          disabled={!canEdit || pending}
          onChange={(event) => void link(event.target.value)}
        >
          <option value="">Nobody</option>
          {options.map((row) => (
            <option key={row.id} value={row.id}>{row.title}</option>
          ))}
        </select>
      </label>
      <p className="em-note">{canEdit ? map.passes : `You can’t change this ${noun}.`}</p>
      {failure ? <p role="alert" className="em-problem">That link was not saved. {failure}</p> : null}

      <h3>What {map.verb} it</h3>
      {children.length > 0 ? (
        <Rows rows={children} onOpen={onSelect} />
      ) : (
        <p className="em-note">Nothing yet.</p>
      )}
      {onAddChild ? (
        <button type="button" className="em-btn" onClick={onAddChild}>
          Add a {noun} that {map.verb} it
        </button>
      ) : null}

      {others.map((group): ReactNode => (
        <div key={`${group.direction}:${group.type}`}>
          <h3>{group.label}</h3>
          <Rows
            rows={group.edges.map((edge) => (group.direction === 'outgoing' ? edge.target : edge.source))}
            onOpen={onOpenEntity}
          />
        </div>
      ))}
    </>
  );
}

function Rows({ rows, onOpen }: { rows: readonly EntitySummary[]; onOpen: (id: string) => void }) {
  return (
    <ul className="em-down em-down--plain">
      {rows.map((row) => (
        <li key={row.id}>
          <button type="button" onClick={() => onOpen(row.id)}>
            <span>{row.title}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

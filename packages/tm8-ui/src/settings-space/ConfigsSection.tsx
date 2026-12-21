/**
 * Configs — every setting that shapes tm8's behaviour, with its current value.
 *
 * READ-ONLY, AND IT HOLDS NO LIST OF ITS OWN. Everything drawn here is what
 * `spaces.configs` answers, and that answer is built from the server's config
 * registry (`packages/server/src/configs/registry.ts`). A new knob is one
 * registry entry and appears here without a UI edit.
 *
 * READABLE FIRST, EXACT ON REQUEST. Each setting leads with a plain name
 * (derived from its technical one, `settingTitle`), its value, the registry's
 * own summary and one sentence on where it can be changed. The technical name,
 * the default, the defining file and the exact way to set it sit behind
 * "Technical details" on that setting, so nothing the old dump showed is lost.
 *
 * Secrets arrive already redacted — `{ kind: 'secret', present }` — so there
 * is no value in the browser to hide. Node env arrives only for a node admin;
 * anyone else gets the server's reason, drawn as it is.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import type { ConfigKnobView, ConfigSubjectView, ConfigValue, SpaceConfigsView } from '@tm8/contract';
import { SectionAbsent, SectionFrame } from './SectionFrame';
import './configs-section.css';

export interface ConfigsSectionProps {
  heading: string;
  load?: () => Promise<SpaceConfigsView>;
}

export function valueLabel(value: ConfigValue): string {
  switch (value.kind) {
    case 'value':
      return value.text;
    case 'unset':
      return 'unset';
    case 'secret':
      return value.present ? 'set (value hidden)' : 'not set';
    case 'unobservable':
      return 'not visible to the server';
  }
}

/** The value as this page says it: the same facts as `valueLabel`, in plain words. */
function shownValue(value: ConfigValue): string {
  switch (value.kind) {
    case 'value':
      return value.text === '' ? 'Empty' : value.text;
    case 'unset':
      return 'Not set';
    case 'secret':
      return value.present ? 'Set (value hidden)' : 'Not set';
    case 'unobservable':
      return 'Set on your own computer';
  }
}

/** Words that keep their own spelling when a technical name is turned into a title. */
const TITLE_WORDS: Record<string, string> = {
  api: 'API', db: 'database', pg: 'Postgres', url: 'URL', id: 'ID', ui: 'UI', mcp: 'MCP', cli: 'CLI',
  tls: 'TLS', ca: 'CA', sha256: 'SHA-256', uid: 'UID', ms: 'in milliseconds', oauth: 'OAuth', gh: 'GitHub',
  github: 'GitHub', livekit: 'LiveKit', whatsapp: 'WhatsApp', openai: 'OpenAI', anthropic: 'Anthropic',
  claude: 'Claude', codex: 'Codex', hermes: 'Hermes', slack: 'Slack', figma: 'Figma', google: 'Google',
  typesafe: 'TypeSafe', apple: 'Apple', android: 'Android', env: 'environment', dir: 'folder', max: 'maximum',
  cmd: 'command', bin: 'program', cwd: 'working folder', cert: 'certificate', tm8: 'tm8',
};

/**
 * A readable title for a technical name: `TM8_DB_POOL_MAX` → "Database pool
 * maximum", `capabilities.launch.harnessSurface` → "Harness surface". Derived,
 * never authored, so a new registry entry gets one without an edit here; the
 * technical name itself is always one disclosure away.
 */
export function settingTitle(name: string): string {
  const last = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name;
  const words = last
    .replace(/^TM8_/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((word) => TITLE_WORDS[word.toLowerCase()] ?? word.toLowerCase());
  const title = words.join(' ');
  return title ? title.charAt(0).toUpperCase() + title.slice(1) : name;
}

const SOURCE_LABEL: Record<ConfigKnobView['source'], string> = {
  env: 'Set on the server',
  persona: 'Set on the teammate',
  profile: 'Set in the profile',
  default: 'Default',
  code: 'Built in',
};

/** One plain sentence: can this be changed, and where. Nothing here is changed from this page. */
function changeSentence(knob: ConfigKnobView, cli: boolean): string {
  switch (knob.change) {
    case 'env':
      return cli
        ? 'Cannot be changed here. You set it on the computer where you run the tm8 command.'
        : 'Cannot be changed here. A server admin sets it, then restarts the server.';
    case 'persona':
      return 'Cannot be changed here. Edit the teammate to change it.';
    case 'profile':
      return 'Cannot be changed here. Edit the interaction profile to change it.';
    case 'code':
      return 'Fixed. It changes only with a new version of tm8.';
  }
}

/** The exact route, for the person who will make the change. */
function changeLabel(knob: ConfigKnobView, cli: boolean): string {
  switch (knob.change) {
    case 'env':
      return cli ? `set ${knob.name} in your shell` : `set ${knob.name} in the server environment and restart`;
    case 'persona':
      return 'edit the teammate';
    case 'profile':
      return 'edit the interaction profile draft, then validate and activate it';
    case 'code':
      return 'code change';
  }
}

function matches(knob: ConfigKnobView, query: string): boolean {
  if (!query) return true;
  return [knob.name, settingTitle(knob.name), knob.summary, knob.group]
    .some((text) => text.toLowerCase().includes(query));
}

function KnobRow({ knob, cli = false }: { knob: ConfigKnobView; cli?: boolean }) {
  const value = shownValue(knob.value);
  const quiet = knob.value.kind !== 'value';
  // A long value (a JSON bag of budgets) gets its own line instead of pushing the title around.
  const long = value.length > 48;
  const changed = knob.source === 'env' || knob.source === 'persona' || knob.source === 'profile';
  const showDefault = knob.default !== null && knob.value.kind === 'value' && knob.value.text !== knob.default;
  return (
    <li className="set-configs__knob" data-testid={`config-${knob.name}`}>
      <div className={`set-configs__line${long ? ' set-configs__line--long' : ''}`}>
        <span className="set-configs__name">{settingTitle(knob.name)}</span>
        <span className={`set-configs__value${quiet ? ' set-configs__value--quiet' : ''}`}>{value}</span>
      </div>
      <p className="set-configs__summary">{knob.summary}</p>
      <p className="set-configs__meta">
        <span className={`set-configs__source${changed ? ' set-configs__source--changed' : ''}`}>{SOURCE_LABEL[knob.source]}</span>
        {showDefault ? <span>The default is {knob.default}.</span> : null}
        <span>{changeSentence(knob, cli)}</span>
      </p>
      <details className="set-configs__tech">
        <summary>Technical details</summary>
        <dl className="set-configs__facts">
          <dt>Name</dt>
          <dd><code>{knob.name}</code></dd>
          {knob.default !== null ? (
            <>
              <dt>Default</dt>
              <dd><code>{knob.default}</code></dd>
            </>
          ) : null}
          <dt>Defined at</dt>
          <dd><code>{knob.definedAt}</code></dd>
          <dt>To change</dt>
          <dd>{changeLabel(knob, cli)}</dd>
          {knob.value.kind === 'unobservable' ? (
            <>
              <dt>Why no value</dt>
              <dd>{knob.value.reason}</dd>
            </>
          ) : null}
        </dl>
      </details>
    </li>
  );
}

function grouped(knobs: readonly ConfigKnobView[]): [string, ConfigKnobView[]][] {
  const out = new Map<string, ConfigKnobView[]>();
  for (const k of knobs) out.set(k.group, [...(out.get(k.group) ?? []), k]);
  return [...out];
}

function Group({ title, knobs, cli }: { title: string; knobs: readonly ConfigKnobView[]; cli?: boolean }) {
  return (
    <div className="set-configs__group">
      <h4 className="set-configs__group-title">{title}</h4>
      <ul className="set-configs__list">
        {knobs.map((k) => <KnobRow key={k.name} knob={k} cli={cli} />)}
      </ul>
    </div>
  );
}

interface PartGroup {
  key: string;
  title: string;
  knobs: ConfigKnobView[];
}

/**
 * One family of settings: a plain title, one line on what it is, and its
 * groups. Closed until opened; a search opens every part that has a match.
 */
function Part({
  id,
  title,
  about,
  groups,
  searching,
  open,
  onToggle,
  cli,
  note,
}: {
  id: string;
  title: string;
  about: string;
  groups: readonly PartGroup[];
  searching: boolean;
  open: boolean;
  onToggle(next: boolean): void;
  cli?: boolean;
  /** Said in place of the groups: an empty family, or the server's reason for withholding one. */
  note?: { text: string; testId?: string } | null;
}) {
  const count = groups.reduce((sum, g) => sum + g.knobs.length, 0);
  if (searching && count === 0) return null;
  const shown = open || searching;
  return (
    <details
      className="set-configs__part"
      data-testid={`configs-part-${id}`}
      open={shown}
      onToggle={(event) => {
        const next = (event.currentTarget as HTMLDetailsElement).open;
        if (!searching && next !== open) onToggle(next);
      }}
    >
      <summary className="set-configs__part-head">
        <span className="set-configs__part-text">
          <span className="set-configs__part-title">{title}</span>
          <span className="set-configs__part-about">{about}</span>
        </span>
        {note && count === 0 ? null : (
          <span className="set-configs__count">{count === 1 ? '1 setting' : `${count} settings`}</span>
        )}
      </summary>
      <div className="set-configs__part-body">
        {note && count === 0 ? (
          <p className="set-configs__note" data-testid={note.testId}>{note.text}</p>
        ) : (
          groups.map((g) => <Group key={g.key} title={g.title} knobs={g.knobs} cli={cli} />)
        )}
      </div>
    </details>
  );
}

function knobGroups(knobs: readonly ConfigKnobView[], query: string): PartGroup[] {
  return grouped(knobs.filter((k) => matches(k, query))).map(([title, list]) => ({ key: title, title, knobs: list }));
}

function subjectGroups(subjects: readonly ConfigSubjectView[], query: string): PartGroup[] {
  return subjects
    .map((s) => ({
      key: s.id,
      title: s.name,
      // A subject's own name matches every one of its settings.
      knobs: query && s.name.toLowerCase().includes(query) ? s.knobs : s.knobs.filter((k) => matches(k, query)),
    }))
    .filter((g) => !query || g.knobs.length > 0);
}

export function ConfigsSection({ heading, load }: ConfigsSectionProps) {
  const [view, setView] = useState<SpaceConfigsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [openParts, setOpenParts] = useState<ReadonlySet<string>>(() => new Set());
  const searchId = useId();

  useEffect(() => {
    // A new reader starts from nothing: neither the last reader's answer nor
    // its refusal may be drawn as this one's.
    setView(null);
    setError(null);
    if (!load) return;
    let live = true;
    load().then(
      (next) => { if (live) setView(next); },
      (err: unknown) => { if (live) setError(err instanceof Error ? err.message : String(err)); },
    );
    return () => { live = false; };
  }, [load]);

  const query = filter.trim().toLowerCase();
  const parts = useMemo(() => {
    if (!view) return null;
    return {
      node: view.node.visible ? knobGroups(view.node.knobs, query) : [],
      teammates: subjectGroups(view.teammates, query),
      profiles: subjectGroups(view.profiles, query),
      code: knobGroups(view.code, query),
      cli: knobGroups(view.cli, query),
    };
  }, [view, query]);

  if (!load) {
    return (
      <SectionFrame title={heading}>
        <SectionAbsent head="Configs are not wired on this surface." why="this settings host passed no configs reader" />
      </SectionFrame>
    );
  }
  if (error) {
    return (
      <SectionFrame title={heading}>
        <SectionAbsent head="Configs could not be read." why={error} />
      </SectionFrame>
    );
  }
  if (!view || !parts) {
    return (
      <SectionFrame title={heading}>
        <p className="set-configs__note">Reading settings…</p>
      </SectionFrame>
    );
  }

  const searching = query !== '';
  const found = Object.values(parts).reduce((sum, groups) => sum + groups.reduce((n, g) => n + g.knobs.length, 0), 0);
  const toggle = (id: string) => (next: boolean) =>
    setOpenParts((prev) => {
      const out = new Set(prev);
      if (next) out.add(id);
      else out.delete(id);
      return out;
    });
  const part = (id: string) => ({ id, searching, open: openParts.has(id), onToggle: toggle(id) });

  return (
    <SectionFrame title={heading} bodyTestId="configs-body">
      <div className="set-configs">
        <p className="set-configs__lede">
          Every setting that shapes how tm8 runs, with its current value. This page only shows them.
          Each setting says where it can be changed. Secret values are never shown, only whether one is set.
        </p>

        <div className="set-configs__search">
          <label className="set-configs__search-label" htmlFor={searchId}>Find a setting</label>
          <input
            id={searchId}
            type="search"
            className="set-configs__search-input"
            placeholder="Search by name or what it does"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && filter) {
                event.stopPropagation();
                setFilter('');
              }
            }}
          />
          <span className="set-configs__search-count" role="status" data-testid="configs-search-count">
            {searching ? (found === 0 ? 'No settings match' : found === 1 ? '1 setting matches' : `${found} settings match`) : ''}
          </span>
        </div>

        <Part
          {...part('node')}
          title="Server"
          about="Read by the server when it starts. A change needs a server admin and a restart."
          groups={parts.node}
          note={view.node.visible ? null : { text: view.node.reason, testId: 'configs-node-hidden' }}
        />
        <Part
          {...part('teammates')}
          title="Teammates"
          about="How each teammate starts its sessions."
          groups={parts.teammates}
          note={view.teammates.length === 0 ? { text: 'No teammates in this space.' } : null}
        />
        <Part
          {...part('profiles')}
          title="Interaction profiles"
          about="How sessions behave and how much context they are given."
          groups={parts.profiles}
          note={view.profiles.length === 0
            ? { text: 'No interaction profiles in this space. Sessions use the built-in default.' }
            : null}
        />
        <Part
          {...part('code')}
          title="Built-in limits"
          about="Limits that are part of tm8 itself. They change only with a new version."
          groups={parts.code}
        />
        {view.cli.length > 0 ? (
          <Part
            {...part('cli')}
            title="Command line"
            about="Read by the tm8 command on your own computer. The server cannot see these values."
            groups={parts.cli}
            cli
          />
        ) : null}
      </div>
    </SectionFrame>
  );
}

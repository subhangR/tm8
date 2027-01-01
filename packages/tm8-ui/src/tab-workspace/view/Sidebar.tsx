/**
 * THE LABELLED SIDEBAR: the pinned-only layout's open form. What people use
 * most comes first, in plain words:
 *
 *   home · close · Work / Craft / Observe
 *   Search · Needs you · Agents at work
 *   Chats · Sessions · Tasks · Files · Artifacts · Docs
 *   More     every other kind, each with a line on what it holds
 *   Code     Project files · Projects · Pull requests
 *   Agents   the most recently active, then All teammates
 *   Skills   a few, then All skills
 *   Pinned   kinds the viewer pinned that have no place above
 *   profile  one button: status, people, usage, Settings, the look, sign-out
 *
 * The order and words are data (`domain/sidebar.ts`). Counts are the space's
 * own totals, read by the shell already. Closed, the icon strip takes over.
 */
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { useAttentionOptional } from '../../attention';
import { useCustomKindsVersion } from '../../data/custom-kinds';
import {
  homeRailGroups,
  kindHint,
  KindIcon,
  SIDEBAR_AGENT_KIND,
  SIDEBAR_SKILL_KIND,
  sidebarCodeKinds,
  sidebarEverydayKinds,
  sidebarPlaces,
  VIEW_ART,
  type KindConfig,
} from '../../domain';
import { Avatar } from '../../kit/Avatar';
import { BrandMark } from '../../kit/BrandMark';
import { VectorIcon } from '../../kit/VectorIcon';
import { browserSources } from '../adapters/browserSources';
import { getRailStore, workspacePinnedKinds } from '../runtime/railStore';
import { useShellFrame } from './context';
import { RAIL_BELL_ART, RAIL_COLLAPSE_ART, RAIL_HOME_ART } from './railArt';
import { useCollapseKey, useOpenKind, useScrollHints, useTogglePin } from './railParts';
import { RailPopoverButton, RailUser } from './RailStatus';
import { railCountLabel, useRailCounts } from './useRailCounts';
import { useRecentOf } from './useRecentOf';
import { RailMoreKinds } from './WorkspaceRail';
import './sidebar.css';

const SEARCH_ART = ['M7 11.4a4.4 4.4 0 1 0 0-8.8 4.4 4.4 0 0 0 0 8.8z', 'M10.3 10.3 13.4 13.4'];
const MORE_ART = ['M4 8h.01', 'M8 8h.01', 'M12 8h.01'];
const CHEVRON_ART = ['M5.5 6.5 8 9l2.5-2.5'];
const SKILL_LIMIT = 4;
const AGENT_LIMIT = 6;

const shortCount = (n: number | undefined): string | undefined => (n === undefined || n <= 0 ? undefined : n > 999 ? '999+' : String(n));

function Row({
  icon,
  label,
  meta,
  live,
  current,
  hint,
  onClick,
  mono = false,
  ...data
}: {
  icon: ReactNode;
  label: string;
  meta?: string | undefined;
  /** A number of things running now: drawn with a green dot. */
  live?: string | undefined;
  current?: boolean;
  hint?: string | undefined;
  onClick(): void;
  mono?: boolean;
  'data-kind'?: string;
  'data-source'?: string;
  'data-testid'?: string;
}) {
  return (
    <button
      type="button"
      className="tws-sb-row"
      aria-current={current ? 'page' : undefined}
      aria-label={live ? `${label}, ${live} running` : meta ? `${label}, ${meta}` : label}
      title={hint}
      data-mono={mono || undefined}
      onClick={onClick}
      {...data}
    >
      <span className="tws-sb-row__icon" aria-hidden>{icon}</span>
      <span className="tws-sb-row__label">{label}</span>
      {live ? <span className="tws-sb-row__live" aria-hidden>{live}</span> : null}
      {meta ? <span className="tws-sb-row__meta" aria-hidden>{meta}</span> : null}
    </button>
  );
}

export function Sidebar() {
  const customKinds = useCustomKindsVersion();
  const { spaceId, currentKind, currentSource, selectSource, gate } = useShellFrame();
  const railStore = useMemo(() => getRailStore(spaceId), [spaceId]);
  const pins = useStore(railStore, (s) => s.pins);
  const sectionsOpen = useStore(railStore, (s) => s.open);
  const railRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [announcement, setAnnouncement] = useState('');
  const running = useRailCounts();
  const attention = useAttentionOptional();
  const agents = useRecentOf(SIDEBAR_AGENT_KIND, AGENT_LIMIT);

  const everyday = useMemo(sidebarEverydayKinds, [customKinds]);
  const code = useMemo(sidebarCodeKinds, [customKinds]);
  const pinnedExtra = useMemo(
    () => workspacePinnedKinds(pins).filter((config) => !sidebarPlaces(config.kind)),
    [pins, customKinds],
  );
  const moreGroups = useMemo(() => {
    const shown = new Set(pinnedExtra.map((config) => config.kind));
    return homeRailGroups()
      .map((group) => ({
        id: group.id,
        label: group.label,
        kinds: group.kinds.filter((config) => !sidebarPlaces(config.kind) && !shown.has(config.kind)),
      }))
      .filter((group) => group.kinds.length > 0);
  }, [pinnedExtra, customKinds]);
  const edges = useScrollHints(scrollRef, `${pinnedExtra.length}:${agents?.length ?? 0}:${JSON.stringify(sectionsOpen)}`);

  const openKindNow = useOpenKind();
  const openKind = useCallback(
    (kind: string) => {
      if (railStore.getState().collapsed) railStore.getState().setCollapsed(false);
      openKindNow(kind);
    },
    [railStore, openKindNow],
  );
  const openSource = useCallback(
    (id: string) => {
      if (railStore.getState().collapsed) railStore.getState().setCollapsed(false);
      selectSource(id);
    },
    [railStore, selectSource],
  );
  const openEntity = (id: string) => gate.navigateView({ view: 'tabs', tab: id as never });
  const togglePin = useTogglePin(railRef, setAnnouncement);
  useCollapseKey(
    useCallback(() => railStore.getState().setCollapsed(!(railStore.getState().collapsed ?? false)), [railStore]),
  );

  const kindRow = (config: KindConfig) => {
    const counts = gate.data?.countsFor?.(config.kind);
    const live = (running as Partial<Record<string, number>>)[config.kind];
    return (
      <Row
        key={config.kind}
        icon={<KindIcon kind={config.kind} size={17} />}
        label={config.labelPlural}
        live={railCountLabel(live) ?? undefined}
        meta={shortCount(counts?.total)}
        hint={kindHint(config.kind)}
        current={config.kind === currentKind}
        onClick={() => openKind(config.kind)}
        data-kind={config.kind}
      />
    );
  };

  const section = (id: string, label: string, body: ReactNode) => {
    const key = `side-${id}`;
    const open = sectionsOpen[key] ?? true;
    return (
      <section className="tws-sb-section" data-section={id}>
        <button
          type="button"
          className="tws-sb-heading"
          aria-expanded={open}
          onClick={() => railStore.getState().setOpen(key, !open)}
        >
          {label}
          <VectorIcon paths={CHEVRON_ART} size={12} />
        </button>
        {open ? body : null}
      </section>
    );
  };

  const space = gate.data?.spaces?.find((entry) => entry.id === spaceId);
  const needs = attention && attention.status !== 'error' && attention.status !== 'loading' ? attention.counts().mine : undefined;
  const modes = (gate.viewTabs ?? []).filter((tab) => tab.id !== 'settings');
  const skills = gate.data?.skillOptions ?? [];
  const agentTotal = gate.data?.countsFor?.(SIDEBAR_AGENT_KIND)?.total;
  const skillTotal = gate.data?.countsFor?.(SIDEBAR_SKILL_KIND)?.total;

  return (
    <nav ref={railRef} className="tws-rail tws-sb" aria-label="Sidebar" data-testid="tws-sidebar">
      <div className="tws-sb-head">
        <div className="tws-sb-top">
          <button type="button" className="tws-sb-home" aria-label="Home" title="Home" onClick={gate.goHome}>
            <BrandMark />
          </button>
          <button
            type="button"
            className="tws-sb-tool"
            aria-label="Close sidebar"
            title="Close sidebar"
            data-testid="tws-sidebar-close"
            onClick={() => railStore.getState().setSidebarOpen(false)}
          >
            <VectorIcon paths={RAIL_COLLAPSE_ART} size={16} />
          </button>
        </div>
        {modes.length > 1 ? (
          <div className="tws-sb-modes" role="group" aria-label="Modes">
            {modes.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className="tws-sb-mode"
                data-mode={tab.id}
                aria-current={tab.id === gate.activeViewTabId ? 'page' : undefined}
                onClick={() => gate.onSelectViewTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div
        ref={scrollRef}
        className="tws-sb-scroll tws-rail-top"
        data-more-above={edges.above || undefined}
        data-more-below={edges.below || undefined}
      >
        <div className="tws-sb-section">
          <Row icon={<VectorIcon paths={RAIL_HOME_ART} size={17} />} label="Home" hint="Everybody at work, and a box to start a chat" onClick={gate.goHome} data-testid="tws-rail-home" />
          <Row icon={<VectorIcon paths={SEARCH_ART} size={17} />} label="Search" meta="⌘K" hint="Find anything in this space" onClick={gate.openPalette} />
          <Row
            icon={<VectorIcon paths={RAIL_BELL_ART} size={17} />}
            label="Needs you"
            meta={shortCount(needs)}
            hint="Questions and approvals waiting for you"
            current={Boolean(gate.atNeedsYou)}
            onClick={() => gate.navigateView({ view: 'needsYou' })}
          />
          {gate.agentsBoard ? (
            <Row
              icon={<VectorIcon paths={VIEW_ART.board} size={17} />}
              label="Agents at work"
              hint="What every agent is doing now"
              current={gate.agentsBoard.current}
              onClick={gate.agentsBoard.open}
              data-testid="tws-rail-agents"
            />
          ) : null}
        </div>

        <div className="tws-sb-section" role="group" aria-label="Everyday">
          {everyday.map(kindRow)}
          <div className="tws-sb-more">
            <RailPopoverButton
              label="More"
              tip="Everything else in tm8"
              icon={<VectorIcon paths={MORE_ART} size={17} strokeWidth={2} />}
              expanded
              testId="tws-rail-more-toggle"
              popoverLabel="More"
              variant="more"
              inRail
            >
              {(close) => (
                <RailMoreKinds
                  groups={moreGroups}
                  currentKind={currentKind}
                  currentSource={currentSource}
                  showSources={false}
                  onOpenKind={(kind) => {
                    close();
                    openKind(kind);
                  }}
                  onOpenSource={openSource}
                  onTogglePin={togglePin}
                />
              )}
            </RailPopoverButton>
          </div>
        </div>

        {section('code', 'Code', (
          <>
            {browserSources().map((source) => (
              <Row
                key={source.id}
                icon={<VectorIcon paths={source.art} size={17} />}
                label={source.label}
                hint="Read the code in a project"
                current={source.id === currentSource}
                onClick={() => openSource(source.id)}
                data-source={source.id}
              />
            ))}
            {code.map(kindRow)}
          </>
        ))}

        {section('agents', 'Agents', (
          <>
            {(agents ?? []).map((agent) => (
              <Row
                key={agent.id}
                icon={<Avatar actorId={agent.id} provenance="agent" label={agent.title} size={22} />}
                label={agent.title}
                onClick={() => openEntity(agent.id)}
              />
            ))}
            <Row
              icon={<KindIcon kind={SIDEBAR_AGENT_KIND} size={17} />}
              label="All teammates"
              meta={shortCount(agentTotal)}
              hint={kindHint(SIDEBAR_AGENT_KIND)}
              current={currentKind === SIDEBAR_AGENT_KIND}
              onClick={() => openKind(SIDEBAR_AGENT_KIND)}
              data-kind={SIDEBAR_AGENT_KIND}
            />
          </>
        ))}

        {section('skills', 'Skills', (
          <>
            {skills.slice(0, SKILL_LIMIT).map((skill) => (
              <Row
                key={skill.id}
                mono
                icon={<KindIcon kind={SIDEBAR_SKILL_KIND} size={17} />}
                label={`/${skill.display}`}
                hint={skill.meta}
                onClick={() => openEntity(skill.id)}
              />
            ))}
            <Row
              icon={<KindIcon kind={SIDEBAR_SKILL_KIND} size={17} />}
              label="All skills"
              meta={shortCount(skillTotal)}
              hint={kindHint(SIDEBAR_SKILL_KIND)}
              current={currentKind === SIDEBAR_SKILL_KIND}
              onClick={() => openKind(SIDEBAR_SKILL_KIND)}
              data-kind={SIDEBAR_SKILL_KIND}
            />
          </>
        ))}

        {pinnedExtra.length > 0 ? section('pinned', 'Pinned', pinnedExtra.map(kindRow)) : null}
      </div>

      <div className="tws-sb-foot">
        <RailUser expanded subtitle={space?.name} places />
      </div>
      <span className="tws-sr-only" aria-live="polite" data-testid="tws-rail-live">{announcement}</span>
    </nav>
  );
}

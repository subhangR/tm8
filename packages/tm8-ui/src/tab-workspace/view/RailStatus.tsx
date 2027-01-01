import { VIEW_ART } from '../../domain/kind-art';
/**
 * Status and attention in Work (D31 audit gap G1; Design Advisor R39).
 *
 * Work hides the top bar (D4), which took the attention segment and the status
 * strip with it. They come back in the rail's bottom group, reusing the top
 * bar's own parts and data (task 01a122ea-b5d9 folded Status into [You]):
 *
 *   [Needs you] — a bell with the Personal count badge; the tooltip carries
 *                 both counts; a click opens the existing `AttentionList`
 *                 (mine) in a popover to the right of the rail, which leads on
 *                 to the page with the same list.
 *   [You]       — the viewer's avatar; a click opens one card: server
 *                 health (`ServerHealth`, the status strip's data drawn as
 *                 bars) above the account menu.
 */
import { cloneElement, isValidElement, useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { EntityId, SpaceId } from '@tm8/contract';
import type { Seam } from '../../data/seam';
import { AttentionList, useAttentionOptional, viewOf } from '../../attention';
import { CRAFT_KIND, SIDEBAR_PEOPLE_KIND } from '../../domain';
import { useAnchoredPopover } from '../../kit/anchoredPopover';
import { Avatar } from '../../kit/Avatar';
import { VectorIcon } from '../../kit/VectorIcon';
import { useDismissable } from '../../panels/useDismissable';
import { build, defaultRoute } from '../../routes';
import { ServerHealth } from '../../status-strip/ServerHealth';
import { getRailStore } from '../runtime/railStore';
import { useShellFrame } from './context';
import { RAIL_BELL_ART, RAIL_USER_ART } from './railArt';
import { useOpenKind } from './railParts';

/** The popover's offset from the rail (R39). */
const POP_OFFSET_PX = 8;
const CHART_ART = ['M2.8 13.2h10.4', 'M4.6 10.8V8', 'M8 10.8V3.6', 'M11.4 10.8V6'];

interface RailPopoverButtonProps {
  label: string;
  /** Tooltip text; the rail's own tip is not used so the readout can change live. */
  tip: string;
  icon: ReactNode;
  /** Drawn at the icon's top right: the count badge or the run dot. */
  mark?: ReactNode;
  expanded: boolean;
  /** The page behind this button is on the screen. */
  current?: boolean | undefined;
  /** The expanded rail's label (defaults to `label`). */
  rowLabel?: ReactNode;
  testId: string;
  popoverLabel: string;
  /** Styles one popover apart (`data-pop`), e.g. the account card's own padding. */
  variant?: string;
  /** `end` (default): bottom-aligned with the button, for the bottom three; `start`: top-aligned. */
  align?: 'start' | 'end';
  /**
   * Draw the card in the rail's own `<nav>`, not beside the button. A button
   * inside the scrolling top group needs it: that group's edge-fade mask clips
   * every descendant, a fixed one too.
   */
  inRail?: boolean;
  children(close: () => void): ReactNode;
}

export function RailPopoverButton({
  label,
  tip,
  icon,
  mark,
  expanded,
  current,
  rowLabel,
  testId,
  popoverLabel,
  variant,
  align = 'end',
  inRail = false,
  children,
}: RailPopoverButtonProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const [rail, setRail] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (inRail) setRail(button.current?.closest<HTMLElement>('.tws-rail') ?? null);
  }, [inRail]);
  const pop = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus();
  }, []);
  useDismissable(open, [button, pop], () => setOpen(false));
  /* To the right of the rail, aligned with the button (bottom edges by
     default), clamped to the viewport (a short window pushes it down, never
     past the top edge). */
  const style = useAnchoredPopover(
    open,
    () => {
      const rect = button.current?.getBoundingClientRect();
      if (!rect) return null;
      const rail = button.current?.closest('.tws-rail')?.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rail?.right ?? rect.right };
    },
    pop,
    { side: 'right', align, gap: POP_OFFSET_PX },
  );
  const portal = (card: ReactNode) => (rail ? createPortal(card, rail) : card);
  return (
    <div className="tws-tip-anchor tws-rail-pop-anchor">
      <button
        ref={button}
        type="button"
        className="tws-rail-btn"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-current={current ? 'page' : undefined}
        title={tip}
        data-testid={testId}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="tws-rail-icon">
          {icon}
          {mark}
        </span>
        {expanded ? <span className="tws-rail-label">{rowLabel ?? label}</span> : null}
      </button>
      {open
        ? portal(
            <div
              ref={pop}
              className="tws-rail-pop"
              role="dialog"
              aria-label={popoverLabel}
              data-pop={variant}
              style={style}
              data-testid={`${testId}-popover`}
            >
              {children(close)}
            </div>,
          )
        : null}
    </div>
  );
}

/** [Needs you]: the attention bell. Renders nothing without the attention provider. */
export function RailAttention({ expanded }: { expanded: boolean }) {
  const { gate, spaceId } = useShellFrame();
  const api = useAttentionOptional();
  if (!api) return null;
  const counts = api.counts();
  const failed = api.status === 'error';
  const loading = api.status === 'loading';
  const stale = Boolean(api.refreshError);
  /* A failed read is not an all-clear: it says so, and never shows a 0. */
  const tip = failed
    ? 'Needs you · attention could not be loaded'
    : loading
      ? 'Needs you · loading'
      : `${stale ? 'Needs you · refresh failed · last loaded' : 'Needs you'} · ${counts.mine} personal · ${counts.all} team`;
  return (
    <RailPopoverButton
      label="Needs you"
      tip={tip}
      icon={
        /* The attention yellow (--pn-wait) disc, as every attention surface draws it. */
        <span className="tws-rail-disc" data-disc="attention">
          <VectorIcon paths={RAIL_BELL_ART} size={16} />
        </span>
      }
      mark={
        !failed && !loading && (counts.mine > 0 || stale) ? (
          <span className="tws-rail-badge" data-testid="tws-rail-attention-count">
            {stale ? '?' : counts.mine > 99 ? '99+' : counts.mine}
          </span>
        ) : null
      }
      expanded={expanded}
      current={gate.atNeedsYou}
      testId="tws-rail-attention"
      popoverLabel="Needs you"
    >
      {(close) => (
        <AttentionList
          filter="mine"
          title="Needs you"
          onOpen={(id: EntityId, row) => {
            close();
            /* Work holds every kind but the craft, which has its own screen. For
               the rest the route opens a Work tab (the URL sync's history path). */
            const craft = row.kind === CRAFT_KIND && id === row.rootId;
            gate.navigateView(viewOf(row) ?? (craft ? { view: 'craft', craftId: id } : { view: 'tabs', tab: id }));
          }}
          foot={gate.atNeedsYou ? null : (
            <a className="att-list__more" href={build(defaultRoute(spaceId, { view: 'needsYou' })).hash} onClick={close}>Open Needs you</a>
          )}
        />
      )}
    </RailPopoverButton>
  );
}

/**
 * [You]: the viewer's avatar (Subhang, 2026-10-10). A click opens ONE card
 * beside the rail: the system status on top, then the account menu inline.
 * It replaced the avatar switch that swapped the rail to a tools face. The
 * menu used to sit inside that face's scrolling column, absolutely placed
 * below a 56px-wide trigger, which clipped it out of sight.
 *
 * With no account (a node without sign-in) the card still opens: status,
 * then the viewer's name and a Settings row.
 */
export function RailUser({ expanded, align, subtitle, places = false }: {
  expanded: boolean; align?: 'start' | 'end'; subtitle?: string | undefined;
  /** Also lead to the people, the usage and Settings, where nothing else in the rail does. */
  places?: boolean;
}) {
  const { gate, spaceId } = useShellFrame();
  const openKind = useOpenKind();
  const viewer = gate.data?.viewerActor ?? null;
  const seam = gate.data?.seam;
  const name = viewer?.displayName ?? 'You';
  const tabs = [...(gate.viewTabs ?? []), ...(gate.shellTabs ?? [])];
  const settings = tabs.find((tab) => tab.id === 'settings');
  const observe = tabs.find((tab) => tab.id === 'graph');
  const rows: { label: string; paths: readonly string[]; open(): void }[] = !places ? [] : [
    {
      label: 'People in this space', paths: RAIL_USER_ART,
      open: () => {
        getRailStore(spaceId).getState().setCollapsed(false);
        openKind(SIDEBAR_PEOPLE_KIND);
      },
    },
    ...(observe ? [{ label: 'Activity and usage', paths: CHART_ART, open: () => gate.onSelectViewTab(observe.id) }] : []),
    ...(settings ? [{ label: 'Settings', paths: VIEW_ART.settings, open: () => gate.onSelectViewTab(settings.id) }] : []),
  ];
  return (
    <RailPopoverButton
      label={`Account: ${name}`}
      tip={name}
      icon={
        <span className="tws-rail-disc" data-disc="user">
          {viewer ? (
            <Avatar
              actorId={viewer.id}
              provenance={viewer.isAgent ? 'agent' : 'human'}
              label={name}
              size={32}
              src={viewer.avatar ?? null}
            />
          ) : (
            <VectorIcon paths={RAIL_USER_ART} size={16} />
          )}
        </span>
      }
      expanded={expanded}
      rowLabel={subtitle === undefined ? name : (
        <>
          <span className="tws-sb-name">{name}</span>
          <span className="tws-sb-sub">{subtitle}</span>
        </>
      )}
      testId="tws-rail-user"
      popoverLabel="Account"
      variant="user"
      {...(align ? { align } : {})}
    >
      {(close) => (
        <>
          {seam ? (
            <div className="tws-rail-user-status">
              <ServerHealth seam={seam} spaceId={spaceId as SpaceId} />
            </div>
          ) : null}
          {rows.length > 0 ? (
            <div className="auth-menu__group tws-rail-user-places" role="group" aria-label="Places">
              {rows.map((place) => (
                <button key={place.label} type="button" className="auth-menu__row auth-menu__row--live" onClick={() => { close(); place.open(); }}>
                  <span className="auth-menu__glyph auth-menu__glyph--art" aria-hidden><VectorIcon paths={place.paths} size={15} /></span>
                  {place.label}
                </button>
              ))}
            </div>
          ) : null}
          {isValidElement<{ inline?: boolean; onClose?: () => void }>(gate.accountSlot) ? (
            cloneElement(gate.accountSlot, { inline: true, onClose: close })
          ) : (
            <div className="tws-rail-user-fallback">
              <div className="tws-rail-user-name">{name}</div>
              {settings ? (
                <button
                  type="button"
                  className="tws-menu-row"
                  onClick={() => {
                    close();
                    gate.onSelectViewTab(settings.id);
                  }}
                >
                  {settings.label}
                </button>
              ) : null}
            </div>
          )}
        </>
      )}
    </RailPopoverButton>
  );
}


/** Keep Settings reachable even when the list above the account overflows. */
export function RailSettings({ expanded }: { expanded: boolean }) {
  const { gate } = useShellFrame();
  const tab = [...(gate.viewTabs ?? []), ...(gate.shellTabs ?? [])].find((entry) => entry.id === 'settings');
  if (!tab) return null;
  return (
    <button type="button" className="tws-rail-btn tws-rail-settings" title={tab.label}
      data-mode={tab.id} aria-label={tab.label}
      aria-current={gate.activeViewTabId === tab.id ? 'page' : undefined}
      onClick={() => gate.onSelectViewTab(tab.id)}>
      <span className="tws-rail-icon"><VectorIcon paths={VIEW_ART.settings} size={17} /></span>
      {expanded && <span className="tws-rail-label">{tab.label}</span>}
    </button>
  );
}

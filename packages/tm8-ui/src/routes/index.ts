/**
 * `src/routes/` — the FRESH route codec (LLD §6, L8).
 *
 * Everything navigational is a URL; share/reload lands looking right. One
 * codec, built fresh. `buildHash` from the old shell is condemned and never
 * imported.
 */

export type {
  BuildOutcome,
  ChatSlot,
  ContentSurface,
  DropClass,
  NavView,
  Origin,
  PanelState,
  PanelTab,
  ParseOutcome,
  QValue,
  ListPick,
  Route,
  TalkPlace,
} from './types';

export {
  CONTENT_SURFACES,
  DROP_CLASS_COPY,
  MAX_HASH_LENGTH,
  PANEL_TABS,
  UNADDRESSED_HASH,
  dropNoticeText,
  emptyPanels,
} from './types';

export { build, defaultRoute, homeAsTabs, normalize, parse, workRedirectOf } from './codec';
export type { WorkRedirect } from './codec';
export { decodeQ, encodeQ } from './q';
export { redirect } from './redirects';
export type { DeferredFeature, RedirectOutcome } from './redirects';
export { OVERLAY_STATE_KEY, createBrowserTarget, createMemoryTarget, hashOfPathLink, overlayIdOf } from './transport';
export type { MemoryTarget, RouterTarget } from './transport';

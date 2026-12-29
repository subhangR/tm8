/**
 * HOW FAR AN AGENT IS, composed ONCE for every host that mounts an
 * `EntityDetailPanel` — same shape, and same reason, as `debugSurfaceFor`.
 *
 * WHY IT IS A HOST PROP AND NOT A PANEL FETCH. What it says comes from several
 * reads, and the panel layer is presentational by construction: it holds no
 * seam and must not acquire one for a single screen. So the surface is composed
 * here and handed down as a node, exactly like the Debug, Git and Graph surfaces
 * before it. `panel-host-wiring.test.ts` scans every mount for this prop, which
 * is the only thing that stops a sixth host from shipping without it — the
 * failure that has now happened three times on this panel and was silent every
 * time.
 *
 * A HOST WITHOUT A SEAM RETURNS `undefined`, and its page opens on the terminal,
 * as before this surface existed.
 *
 * It was the post-mortem of an ended session, its figures alone. Those are still
 * in it, one press away (`figures`), and are read when somebody opens them.
 */
import type { ReactNode } from 'react';
import type { EntityId } from '@tm8/contract';
import { AgentProgress } from '../agents-board/AgentProgress';
import type { Seam } from '../data/seam';
import { SessionStatsPanel } from '../transcript/SessionStatsPanel';
import { useSessionTranscript } from '../transcript/useSessionTranscript';

export function sessionStatsSurfaceFor(
  seam: Seam | undefined,
  entityId: string | null | undefined,
): ReactNode | undefined {
  if (!seam || !entityId) return undefined;
  return <AgentProgress source={seam} id={entityId} figures={<SessionStatsSurface seam={seam} sessionId={entityId as EntityId} />} />;
}

/**
 * ONE READ, NEVER POLLED, and it asks for the file accounting: a scan of the
 * whole record. The page mounts it when somebody opens the figures.
 */
function SessionStatsSurface({ seam, sessionId }: { seam: Seam; sessionId: EntityId }) {
  const { state } = useSessionTranscript(seam, sessionId, { intervalMs: null, files: true });
  return <SessionStatsPanel state={state} />;
}

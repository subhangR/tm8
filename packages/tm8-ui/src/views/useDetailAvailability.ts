/**
 * WHETHER AN ENTITY CAN BE SHOWN — never an endless spinner (Spec A §13, design log §11). One rule for a Workspace
 * tab, its peek, and an entity another screen hosts: while there is no detail it is asked for, and when none comes the
 * node is asked why. A read that failed is made again by itself.
 */
import { useCallback, useEffect, useState } from 'react';
import type { GateData } from './useGateData';
import { useReadAgain } from './useReadAgain';

export type Availability =
  | { state: 'ready' }
  | { state: 'loading'; visible: boolean; slow: boolean }
  | { state: 'not_found' }
  | { state: 'forbidden' }
  | { state: 'failed'; message: string };

export type PullableData = GateData & { pull?: (id: string) => void };

const SKELETON_DELAY_MS = 200;
/** After this long without a detail, ask the node WHY (one read, nothing ingested by us). */
const PROBE_AFTER_MS = 1_500;
const SLOW_AFTER_MS = 10_000;

function errorCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : null;
}

export function useDetailAvailability(data: PullableData, entityId: string): { availability: Availability; retry(): void } {
  const detail = data.detailOf(entityId);
  const [attempt, setAttempt] = useState(0);
  const [visible, setVisible] = useState(false);
  const [slow, setSlow] = useState(false);
  const [failure, setFailure] = useState<Availability | null>(null);
  const hasDetail = detail !== undefined;

  useEffect(() => {
    if (hasDetail) return;
    setVisible(false);
    setSlow(false);
    setFailure(null);
    /* The data layer reads and stores; this body only asks for it. */
    data.pull?.(entityId);
    let live = true;
    const timers = [
      setTimeout(() => live && setVisible(true), SKELETON_DELAY_MS),
      setTimeout(() => live && setSlow(true), SLOW_AFTER_MS),
      setTimeout(() => {
        if (!live || data.detailOf(entityId)) return;
        data.seam.entity(entityId as never).then(
          () => {
            /* It answers now: hand the store its copy through the layer's own refetch. */
            if (live) data.refetchDetail(entityId);
          },
          (error: unknown) => {
            if (!live) return;
            const code = errorCode(error);
            if (code === 'not_found') setFailure({ state: 'not_found' });
            else if (code === 'forbidden') setFailure({ state: 'forbidden' });
            else
              setFailure({
                state: 'failed',
                message: String((error as { message?: string })?.message ?? 'The node did not answer.'),
              });
          },
        );
      }, PROBE_AFTER_MS),
    ];
    return () => {
      live = false;
      timers.forEach(clearTimeout);
    };
    // `data` churns per GateApp render; the read is keyed on the id and attempt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityId, attempt, hasDetail]);

  /* What it says stays while it tries: only a detail takes it away. */
  useReadAgain(!hasDetail && failure?.state === 'failed', () => data.refetchDetail(entityId));

  const retry = useCallback(() => {
    data.refetchDetail(entityId);
    setAttempt((n) => n + 1);
  }, [data, entityId]);

  if (hasDetail) return { availability: { state: 'ready' }, retry };
  return { availability: failure ?? { state: 'loading', visible, slow }, retry };
}

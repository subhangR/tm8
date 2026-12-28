/**
 * WHAT IS ASKED, in one line on a tile: on an agent or a chat the question it asked, wherever it stands; on another thing
 * that others ask about it as well. Nothing outside the store, and nothing where the chip has said it all.
 */
import type { EntityId } from '@tm8/contract';
import { raisesAttention } from '../domain/attention-kinds';
import { askedLine, othersLine } from './attention-subtitles';
import type { AttentionApi } from './attention-store';
import './attention-surfaces.css';

export function attentionTileLine(
  api: AttentionApi | null,
  row: { id: string; kind: string },
  ended: boolean,
  titleOf?: (id: string) => string | null | undefined,
): string | null {
  if (!api) return null;
  if (raisesAttention(row.kind)) {
    const raised = api.raisedChipFor(row.id as EntityId);
    if (raised) return askedLine(raised.latestReason, ended);
  }
  return othersLine(row.id as EntityId, api.requestsFor(row.id as EntityId), titleOf);
}

/** The line itself. The tile works it out once, because it has to know whether there is one before it makes room. */
export function AttentionTileSubtitle({ line }: { line: string | null }) {
  return line ? <span className="att-tile-sub" data-testid="attention-tile-subtitle" title={line}>{line}</span> : null;
}

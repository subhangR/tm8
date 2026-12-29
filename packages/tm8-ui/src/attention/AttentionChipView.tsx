/**
 * THAT SOMETHING WAITS ON A THING, as a word on its row, its card or its tab: "Asks, 3 h", "2 ask, 3 h", "Tells you". In a
 * narrow place it is the dot, with a number when several wait. The sentence behind it is what was asked last.
 *
 * `EntityAttentionChip` is what a row mounts: it asks the store for the thing itself, and for an agent or a chat for what it
 * asked somewhere else, and is nothing when nothing waits or nobody provides the store.
 */
import { roughly } from '../agents-board/agents';
import type { StateTone } from '../domain/words';
import { StateMark } from '../kit';
import type { AttentionChip } from './attention-selectors';
import type { AttentionEntityRef } from './attention-store';
import { useAttentionOptional } from './attention-store';
import './attention-surfaces.css';

const TONE: Readonly<Record<AttentionChip['tone'], StateTone>> = { fyi: 'quiet', wait: 'wait', block: 'trouble' };
const long = (chip: AttentionChip, now: number) => roughly(now - Date.parse(chip.oldestRequestedAt));

export function chipText(chip: AttentionChip, now: number): string {
  const { level, pendingCount: n } = chip;
  return `${level === 'fyi' ? 'Tells you' : n === 1 ? 'Asks' : `${n} ask`}, ${long(chip, now)}`;
}

export function chipLabel(chip: AttentionChip, now: number): string {
  const { level, pendingCount: n } = chip;
  const what = level === 'fyi' ? 'Something to know' : `${n === 1 ? '1 question waits' : `${n} questions wait`}${level === 'urgent' ? ', urgent' : ''}`;
  const since = long(chip, now);
  return `${what}, ${since === 'just now' ? since : `for ${since}`}. ${chip.latestReason}`;
}

export interface AttentionChipViewProps {
  chip: AttentionChip;
  /** The dot alone: for tabs and for cards that are far away. */
  compact?: boolean;
  className?: string;
  now?: number;
}

export function AttentionChipView({ chip, compact = false, className, now = Date.now() }: AttentionChipViewProps) {
  const label = chipLabel(chip, now);
  return (
    <span className={['att-mark', className].filter(Boolean).join(' ')} data-testid="attention-chip" data-level={chip.level} data-compact={compact || undefined} title={label} aria-label={label} role="img">
      <StateMark tone={compact && chip.tone === 'fyi' ? 'wait' : TONE[chip.tone]}>{compact ? (chip.pendingCount > 1 ? String(chip.pendingCount) : '') : chipText(chip, now)}</StateMark>
    </span>
  );
}

/** The chip for one entity, from the store. Null without a provider or when clear. */
export function useEntityChip(entity: AttentionEntityRef): AttentionChip | null {
  const api = useAttentionOptional();
  if (!api) return null;
  return api.chipFor(entity) ?? api.raisedChipFor(entity.id);
}

export function EntityAttentionChip({ entity, ...rest }: { entity: AttentionEntityRef } & Omit<AttentionChipViewProps, 'chip'>) {
  const chip = useEntityChip(entity);
  return chip ? <AttentionChipView chip={chip} {...rest} /> : null;
}

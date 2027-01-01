/** The bot inside an agent's avatar tile (`kit/Avatar`). */
import type { LaunchModelEffort } from '@tm8/contract';
import { BotDrawing } from './BotDrawing';
import { useTeammateLook } from './directory';
import { botOf, effortLook, pickedJob } from './resolve';

export function BotAvatar({ actorId, label, size, src, model, effort }: {
  actorId: string;
  label: string;
  size: number;
  src?: string | null;
  /** What this RUN uses, when it differs from the teammate's own model. */
  model?: string | null;
  effort?: LaunchModelEffort | null;
}) {
  const known = useTeammateLook(actorId);
  const { job, company, tier } = botOf({ name: known?.name ?? label, model: known?.model, avatar: known?.avatar }, model);
  return (
    <BotDrawing
      className="kit-avatar__bot"
      job={pickedJob(src) ?? job}
      company={company}
      tier={tier}
      effort={effortLook(effort)}
      detail={size >= 48 ? 'full' : 'small'}
    />
  );
}

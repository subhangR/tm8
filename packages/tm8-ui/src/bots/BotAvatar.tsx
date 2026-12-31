/** The bot inside an agent's avatar tile (`kit/Avatar`). */
import { launchModelProvider, type LaunchModelEffort } from '@tm8/contract';
import { BotDrawing } from './BotDrawing';
import { useTeammateLook } from './directory';
import { effortLook, jobForName, modelLook, pickedJob } from './resolve';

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
  /* A model nobody lists still says more than none: keep the teammate's own only when the run named nothing. */
  const runs = model && launchModelProvider(model) ? model : known?.model ?? model;
  const { company, tier } = modelLook(runs);
  return (
    <BotDrawing
      className="kit-avatar__bot"
      job={pickedJob(src) ?? pickedJob(known?.avatar) ?? jobForName(known?.name ?? label)}
      company={company}
      tier={tier}
      effort={effortLook(effort)}
      detail={size >= 48 ? 'full' : 'small'}
    />
  );
}

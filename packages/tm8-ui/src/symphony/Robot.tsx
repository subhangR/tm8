/** THE TEAMMATE AS ITS ROBOT (`src/bots`): its head says the job, its colour and eyes whose model it runs on. A run on another model wears that one. */
import type { BoardSession, LaunchModelEffort } from '@tm8/contract';
import { Avatar, type AvatarSize } from '../kit/Avatar';

export const Robot = ({ id, name, size, model, effort }: { id: string; name: string; size: AvatarSize; model?: string | null | undefined; effort?: LaunchModelEffort | null | undefined }) => (
  <span className="dk-robot" aria-hidden="true"><Avatar actorId={id} provenance="agent" label={name} size={size} model={model ?? null} effort={effort ?? null} /></span>
);
/** Who works in a session. Nobody is recorded for some, and then nobody is drawn. */
export const RobotOf = ({ session, size }: { session: BoardSession | null; size: AvatarSize }) =>
  (session?.teammate ? <Robot id={session.teammate.id} name={session.teammate.title ?? 'A teammate'} size={size} model={session.model} /> : null);

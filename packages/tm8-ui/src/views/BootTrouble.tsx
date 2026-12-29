/**
 * NO SPACE ON THE SCREEN YET, AND THE REASON. The first read ended without one, for one of four reasons with different
 * things to do, so none may wear another's words. A person who is told to wait for a server that has already said no
 * waits for ever.
 *
 *   empty     the server has no space: make the first one
 *   refused   the server answered and does not let this person in: open another space, or ask for this one
 *   silent    the server does not answer: tm8 keeps trying, and there is nothing to do
 *   failed    something else went wrong: tm8 keeps trying, and the words of it are one press away
 */
import type { SpaceId, SpaceSummary } from '@tm8/contract';
import { ListHeading, Row, Rows } from '../kit';
import { NoScreen } from '../shell/NoScreen';

export interface BootTroubleProps {
  /** `useGateData`'s own sentence, and the server's code for it. */
  error: string;
  code: string | null;
  spaces: readonly SpaceSummary[];
  /** The space that did not open. */
  spaceId: string | null | undefined;
  onOpenSpace(id: SpaceId): void;
  /** Absent where this server cannot make one from here. */
  onCreateSpace?: (() => void) | undefined;
}

/** `useGateData` writes this sentence itself: no server says it. */
const NO_SPACES = 'this node has no spaces';

export function BootTrouble({ error, code, spaces, spaceId, onOpenSpace, onCreateSpace }: BootTroubleProps) {
  if (error.startsWith(NO_SPACES)) {
    return (
      <NoScreen
        testId="welcome-no-spaces"
        title={onCreateSpace ? 'Create your first space' : 'This server has no space yet'}
        text={onCreateSpace
          ? 'A space holds your tasks, docs and agents, and the people you share them with. With a project folder connected, agents keep their files there; you can connect one later too.'
          : 'A space holds the tasks, the docs and the agents. Whoever looks after this server can make the first one, and it opens here.'}
        door={onCreateSpace ? { label: 'Create a space', run: onCreateSpace, look: 'primary' } : null}
      />
    );
  }
  if (code === 'forbidden') {
    const others = spaces.filter((space) => space.id !== spaceId);
    return (
      <NoScreen
        testId="boot-refused"
        alert
        title="You cannot open this space"
        text={`This server does not let you in, and waiting does not change that. Ask one of the people in it to invite you${others.length > 0 ? ', or open another space' : ''}.`}
        said={error}
      >
        {others.length > 0 ? (
          <div className="no-screen__more">
            <ListHeading>Your other spaces</ListHeading>
            <Rows label="Your other spaces">
              {others.map((space) => <Row key={space.id} title={space.name} onOpen={() => onOpenSpace(space.id)} />)}
            </Rows>
          </div>
        ) : null}
      </NoScreen>
    );
  }
  const silent = code === 'upstream_unavailable';
  return (
    <NoScreen
      testId={silent ? 'boot-silent' : 'boot-failed'}
      alert
      title={silent ? 'Can’t reach this server' : 'Your space could not be opened'}
      text={silent
        ? 'Nothing can be read from it right now. tm8 keeps trying, and your screen opens as soon as it answers.'
        : 'Something failed while it was being read. tm8 keeps trying, and your screen opens as soon as that is over.'}
      said={error}
    />
  );
}

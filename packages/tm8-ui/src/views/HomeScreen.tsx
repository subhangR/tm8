/**
 * HOME, WIRED UP: what the words in the box become, for both shells. Each of
 * them hands in where things open on it (`HomeLands`); the calls are the same.
 *
 * An agent is started as from New session with nothing chosen: the same defaults
 * (`useLaunchComposerState`), the same checks before anything is made
 * (`canLaunch`), and the same two calls (`launchPrompt`).
 */
import { useMemo, useRef, type ReactNode } from 'react';
import type { EntityId, SpaceId } from '@tm8/contract';
import type { WorkReads } from '../agents-board';
import type { NeedsYouDoors } from '../attention';
import { createdIdOf, newEntityInput } from '../authoring';
import { markFreshDoc, noteFreshDocEmpty } from '../doc-edit';
import { canLaunch, SCRATCH_OPTION } from '../domain/launch';
import { Home, NotStarted, type Becomes, type Begun, type HomePort, type Runner } from '../home';
import { deriveTitle, launchPrompt, promptBody, TITLE_MAX, useLaunchComposerState } from '../new-session';
import type { GateData } from './useGateData';

/** What the app knows whichever shell draws it. */
export interface HomeGate {
  agents: WorkReads | null;
  who: string;
  viewerId: string | null;
  doors: NeedsYouDoors;
  openAgents?: (() => void) | undefined;
}

/** Where things go on this shell. */
export interface HomeLands {
  openEntity(id: EntityId, kind: string): void;
  /** Opens a new chat that sends these words. False: none was opened. */
  talk(words: string): boolean;
  /** Opens the whole form for an agent with these words in it. False: it did not open. Absent: this shell has none. */
  compose?: ((words: string) => boolean) | undefined;
}

export interface HomeScreenProps {
  shape: 'desk' | 'phone';
  data: GateData;
  spaceId: string;
  gate: HomeGate;
  lands: HomeLands;
  /** The box of a new chat with everything in it, where this shell has one. */
  chat?: ReactNode;
  before?: ReactNode;
}

/** What was typed is the name of what is made of it while it fits in a line. Longer than that it is the text, under a short name. */
export function named(words: string): { title: string; text?: string } {
  return words.length <= TITLE_MAX && !words.includes('\n') ? { title: words } : { title: deriveTitle(words), text: promptBody(words) };
}

/** Another Space, or another reader, begins with a page of their own: what is typed and what just started belongs to the first. */
export function HomeScreen(props: HomeScreenProps) {
  return <HomeOf key={props.gate.who} {...props} />;
}

function HomeOf({ shape, data, spaceId, gate, lands, chat, before }: HomeScreenProps) {
  const { launch } = data;
  const { config, projectOptions, bind } = useLaunchComposerState({ teammates: launch.teammates, projects: launch.projects });
  const verdict = canLaunch(config, { projects: projectOptions, capacity: launch.capacity });
  const refusal = verdict.ok ? null : verdict.reason;
  const runner = useMemo<Runner>(() => ({
    name: launch.teammates.find((one) => one.id === config.teamMemberId)?.name ?? null,
    model: bind.models.find((one) => one.id === config.model)?.label ?? config.model,
    place: bind.workdirId === SCRATCH_OPTION.id ? 'an empty folder' : bind.workdirs.find((one) => one.id === bind.workdirId)?.name ?? 'an empty folder',
  }), [launch.teammates, config.teamMemberId, config.model, bind.models, bind.workdirId, bind.workdirs]);

  const latest = useRef({ data, config, lands });
  latest.current = { data, config, lands };
  const begin = useMemo(() => {
    const open = (id: EntityId, kind: string) => () => latest.current.lands.openEntity(id, kind);
    const make = async (kind: 'task' | 'doc', title: string, content?: Record<string, unknown>): Promise<EntityId> => {
      const created = await latest.current.data.seam.commands.createEntity(newEntityInput(spaceId as SpaceId, kind, title, null, content));
      latest.current.data.reconcileCommand(created);
      const id = createdIdOf(created);
      if (id === null) throw new Error(`The ${kind} was made, and tm8 did not say which one it is. It is in the list.`);
      return id;
    };
    const how: Record<Becomes, (words: string) => Promise<Begun>> = {
      agent: async (words) => {
        let task: EntityId | null = null;
        const { seam, spawn, reconcileCommand } = latest.current.data;
        const name = named(words).title;
        try {
          const id = await launchPrompt({
            commands: seam.commands, spawn, spaceId: spaceId as SpaceId, prompt: words, title: name, config: latest.current.config,
            onTask: (made, created) => { task = made; reconcileCommand(created); },
          });
          return { said: 'Launched. The agent is starting.', open: open(id, 'work_session'), agent: { id, name } };
        } catch (error) {
          if (task === null) throw error;
          throw new NotStarted(sentence(error), open(task, 'task'));
        }
      },
      later: async (words) => {
        const { title, text } = named(words);
        const id = await make('task', title, text === undefined ? undefined : { description: text });
        return { said: 'Saved as a task.', open: open(id, 'task') };
      },
      talk: async (words) => {
        if (!latest.current.lands.talk(words)) throw new Error('No chat was opened. Your words are still here.');
        return { said: null };
      },
      page: async (words) => {
        const { title, text } = named(words);
        const id = await make('doc', title, text === undefined ? undefined : { body: text });
        /* It opens in the editor, as New doc does. It has a name, so it is not one that goes when it is left empty. */
        markFreshDoc(id);
        noteFreshDocEmpty(id, false);
        latest.current.lands.openEntity(id, 'doc');
        return { said: null };
      },
    };
    return (as: Becomes, words: string) => how[as](words);
  }, [spaceId]);

  const { agents, who, viewerId, doors, openAgents } = gate;
  const port = useMemo<HomePort>(() => ({
    agents, who, viewerId, runner, refusal, begin,
    doors: {
      ...doors, openAgents,
      openSession: (id) => doors.openEntity(id as EntityId, 'work_session'),
      openPullRequest: (id) => doors.openEntity(id as EntityId, 'pull_request'),
    },
    compose: lands.compose && ((words) => latest.current.lands.compose?.(words) ?? false),
  }), [agents, who, viewerId, runner, refusal, begin, doors, openAgents, lands.compose !== undefined]); // eslint-disable-line react-hooks/exhaustive-deps

  return <Home shape={shape} port={port} chat={chat} before={before} />;
}

/** What went wrong, as a sentence of its own. */
function sentence(error: unknown): string {
  const text = String((error as { message?: string } | null)?.message ?? error).trim();
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

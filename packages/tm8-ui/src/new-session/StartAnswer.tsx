/**
 * WHY AN AGENT CANNOT START, AND WHAT TO DO ABOUT IT. Every way a start can fail has a sentence that says what is the case
 * and a button that helps. What tm8 knows beforehand (no free place, a used-up account, no login) is said before the press;
 * what only the server knows is said after it, with the words still in the box.
 *
 * What stands in the way is told with a red lamp, and never on the plate: the box asks nothing, and a page has one plate for
 * what waits for the person. `note`: it starts all the same.
 *
 * `stops`: nothing would come of a press. Where tm8 is not sure, as with a limit it only heard of from another agent, the
 * press stays possible.
 */
import { useMemo } from 'react';
import type { MakerLogin } from '../chat-home/maker-logins';
import { AGENT_CREDENTIAL_PROVIDER, CREDENTIAL_PROVIDER_LABEL, type LaunchCapacity, type LaunchConfig, type LaunchRefusal } from '../domain/launch';
import { accountNameOf } from '../domain/session-outcome';
import { WORDS } from '../domain/words';
import { Notice } from '../kit';
import { isLaunchTimeout } from '../launch-handoff/failure';
import { modelName } from '../observability/words';
import { navStore } from '../stores/navStore';
import { useUsedUp } from './start-models';

export type StartProblemId = 'no-login' | 'no-place' | 'no-project' | 'used-up' | 'not-allowed' | 'no-answer' | 'refused' | 'choice';
type Help = 'model' | 'login' | 'connect' | 'agents' | 'projects' | 'again';
export interface StartProblem {
  id: StartProblemId;
  tone: 'trouble' | 'note';
  title: string;
  /** Why, and what is safe. */
  text: string;
  /** What helps, the best first. */
  helps: readonly Help[];
  stops: boolean;
  /** What the server said, word for word, for whoever wants to know. */
  said?: string | null;
}

const reasonOf = (error: unknown): string => String((error as { details?: { reason?: unknown }; detail?: { reason?: unknown } } | null)?.details?.reason ?? '');
const wordsOf = (error: unknown): string => String((error as { message?: unknown } | null)?.message ?? error ?? '').trim();
const LOGIN = /credential|sign(ed)? ?in|log ?in|not connected|api key|unauthori[sz]ed/i;
const FULL = /concurrency cap|slots?|places/i;

/** A start that failed. `kept`: the job is written down as a task. `begun` of `of`: so many of several have started. */
export interface StartFailure { error: unknown; kept: boolean; begun: number; of: number }
const left = ({ kept, begun, of }: StartFailure): string => ` ${begun > 0 ? `${begun} of ${of} have started, and the others start when you try again. ` : ''}${kept ? 'The job is written down as a task, and your words are still here.' : 'Your words are still here.'}`;

export function useStartProblem({ canCreate, verdict, config, capacity, hasProjects, failure, gate, login }: {
  canCreate: boolean; verdict: LaunchRefusal; config: LaunchConfig; capacity: LaunchCapacity | undefined; hasProjects: boolean; failure: StartFailure | null; gate: string | null;
  /** What is known of the login for this model. */
  login?: MakerLogin | undefined;
}): StartProblem | null {
  const usedUp = useUsedUp();
  const { model } = config;
  return useMemo(() => {
    const account = accountNameOf(model) ?? (config.agentToolId ? CREDENTIAL_PROVIDER_LABEL[AGENT_CREDENTIAL_PROVIDER[config.agentToolId] as keyof typeof CREDENTIAL_PROVIDER_LABEL] : null) ?? null;
    const full = (): StartProblem => ({
      id: 'no-place', tone: 'trouble', title: capacity && capacity.slotsTotal > 0 ? `All ${capacity.slotsTotal} places for agents are taken` : 'Every place for an agent is taken',
      text: 'This server runs only so many at once. A place is free as soon as one ends, or when you stop one.', helps: ['agents'], stops: true,
    });
    if (failure) {
      const said = wordsOf(failure.error);
      const code = (failure.error as { code?: unknown } | null)?.code;
      if (code === 'limit_exceeded' || (FULL.test(said) && /cap|taken|full/i.test(said))) return { ...full(), text: `${full().text}${left(failure)}`, helps: ['agents', 'again'], stops: false, said };
      if (/credential/.test(reasonOf(failure.error)) || LOGIN.test(said)) {
        return { id: 'no-login', tone: 'trouble', title: account ? `There is no ${account} login to start it with` : 'There is no login to start it with', text: `Connect one, or take a model you have a login for.${left(failure)}`, helps: ['connect', 'model'], stops: false, said };
      }
      if (isLaunchTimeout(failure.error)) {
        return { id: 'no-answer', tone: 'trouble', title: 'The server did not answer in time', text: `The agent may have started all the same. Look among the agents before you start it a second time.${left(failure)}`, helps: ['agents', 'again'], stops: false, said };
      }
      if (code === 'forbidden') return { id: 'not-allowed', tone: 'trouble', title: 'You may not start an agent here', text: `Somebody who runs this space can let you.${left(failure)}`, helps: [], stops: false, said };
      return { id: 'refused', tone: 'trouble', title: 'It did not start', text: `${said ? `${said.replace(/([^.!?])$/, '$1.')}` : 'The server gave no reason.'}${left(failure)}`, helps: ['again'], stops: false };
    }
    if (!canCreate) return { id: 'not-allowed', tone: 'trouble', title: 'This server cannot start an agent from here', text: 'It is older than this app, or this page has no way to it.', helps: [], stops: true };
    if (gate) return { id: 'choice', tone: 'trouble', title: gate, text: '', helps: [], stops: true };
    if (!verdict.ok) {
      if (capacity && capacity.slotsFree <= 0) return full();
      return { id: 'choice', tone: 'trouble', title: 'One choice is missing', text: verdict.reason, helps: ['model'], stops: true };
    }
    if (login === 'none') {
      return { id: 'no-login', tone: 'trouble', title: account ? `There is no ${account} login to start it with` : 'There is no login to start it with', text: 'You have none, this space has none, and the one of this server is not for this space.', helps: ['connect', 'model'], stops: true };
    }
    if (login === 'no tool') return { id: 'no-login', tone: 'trouble', title: `${modelName(model) ?? 'This model'} is not installed on this server`, text: 'The program it runs in is missing here.', helps: ['model'], stops: true };
    /* The account of the chosen model, by what stopped other agents of this person. A new one would stop at once, as they did.
       With another login than theirs nobody knows. */
    const ends = Object.values(config.credentialSources ?? {}).some(Boolean) ? undefined : usedUp.get(accountNameOf(model) ?? '');
    if (ends !== undefined) {
      return {
        id: 'used-up', tone: 'trouble', title: `The ${account ?? 'provider'} account is used up${ends ? ` until ${ends}` : ''}`,
        text: `An agent on ${modelName(model) ?? 'this model'} would stop at its first step.`, helps: ['model', 'login'], stops: false,
      };
    }
    if (!hasProjects) return { id: 'no-project', tone: 'note', title: 'No project is linked to this space', text: 'The agent starts in an empty folder of its own.', helps: ['projects'], stops: false };
    return null;
  }, [failure, canCreate, gate, verdict, capacity, usedUp, login, model, config.agentToolId, config.credentialSources, hasProjects]);
}

export function StartAnswer({ problem, choose, again }: { problem: StartProblem; choose(id: 'model' | 'login'): void; again(): void }) {
  const go = navStore.getState().navigate;
  const help: Readonly<Record<Help, { label: string; run(): void }>> = {
    model: { label: 'Choose another model', run: () => choose('model') },
    login: { label: 'Use another login', run: () => choose('login') },
    connect: { label: 'Connect a login', run: () => go({ view: 'settings', section: 'credentials' }) },
    agents: { label: 'Show the agents', run: () => go({ view: 'agents', page: 'list' }) },
    projects: { label: 'Add a project', run: () => go({ view: 'settings', section: 'projects' }) },
    again: { label: WORDS.tryAgain, run: again },
  };
  return (
    <Notice tone={problem.tone} title={problem.title} actions={problem.helps.map((id) => help[id])} testId={`start-${problem.id}`}>
      {problem.text || problem.said ? <>{problem.text}{problem.said ? <details className="nsx-said"><summary>What the server said</summary>{problem.said}</details> : null}</> : null}
    </Notice>
  );
}

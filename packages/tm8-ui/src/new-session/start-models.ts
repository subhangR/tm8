/**
 * WHAT THE MODEL CONTROL IS TOLD WHEN AN AGENT IS STARTED. The control is the one of the chat (`chat-home/composer`), and so are
 * the rule of its short list and what is known of the logins. What is known here besides: which account an agent of this
 * person found used up, and until when. A model that would stop at its first step says so and cannot be taken.
 *
 * With a login that somebody chose themselves nothing is said of an account: which one it is, is not known here.
 */
import { useEffect, useMemo, useState } from 'react';
import { chatCredentialProviderForModel, type SpaceId } from '@tm8/contract';
import { useNeedsYou } from '../attention/needs-you-store';
import type { ModelChoice } from '../chat-home/composer/composer-model';
import { makerLogins, type MakerLogin, type MakerLogins } from '../chat-home/maker-logins';
import { CHAT_WORDS } from '../chat-home/words';
import type { ChatModelOption } from '../chat-home/types';
import { shortModelList, usedLast, type ShortListRow } from '../domain/model-catalog';
import { accountNameOf, limitEndWords, sessionRecordOf } from '../domain/session-outcome';
import { navStore } from '../stores/navStore';

/** The accounts that are used up, by the agents they stopped, each with its end as words. Null: the provider did not say. */
export function useUsedUp(): ReadonlyMap<string, string | null> {
  const { items, now } = useNeedsYou();
  return useMemo(() => new Map(items.flatMap(({ kind, agents: [agent] }) => {
    const account = kind === 'account' && agent ? accountNameOf(agent.session.model) : null;
    const ends = sessionRecordOf(agent?.record?.state)?.limitEndsAt;
    return account ? [[account, ends ? limitEndWords(ends, now) : null] as const] : [];
  })), [items, now]);
}

/** Which makers this person can run a model of. Empty until it is known, and then nothing is said against any. */
export function useMakerLogins(spaceId: string): MakerLogins {
  const credentials = useNeedsYou().source?.credentials;
  const [logins, setLogins] = useState<MakerLogins>({});
  useEffect(() => {
    if (!credentials) return undefined;
    let over = false;
    const ask = () => {
      void Promise.allSettled([credentials.status(), credentials.space.readiness(spaceId as SpaceId), credentials.space.policy(spaceId as SpaceId)]).then(([mine, space, policy]) => {
        const known = <T>(read: PromiseSettledResult<T>): T | null => (read.status === 'fulfilled' ? read.value : null);
        if (!over) setLogins(makerLogins(known(mine), known(space), known(policy)));
      });
    };
    ask();
    // Somebody who comes back from adding a login finds the maker open.
    window.addEventListener('focus', ask);
    return () => { over = true; window.removeEventListener('focus', ask); };
  }, [credentials, spaceId]);
  return logins;
}
/** What is known of the login for this model. Undefined: nothing is. */
export const loginFor = (logins: MakerLogins, model: string | null): MakerLogin | undefined => {
  const maker = model ? chatCredentialProviderForModel(model) : null;
  return maker ? logins[maker] : undefined;
};

/** "Thu, Dec 31, 13:00" as "Dec 31", "tomorrow, 13:00" as "tomorrow", and "13:00" as it is: beside a name the day is enough, and the rest stands under the box. */
export const dayOf = (ends: string): string => ends.replace(/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),? /, '').replace(/, \d\d:\d\d$/, '');

export interface StartModels { modelChoices: readonly ModelChoice[]; shortModels: readonly ShortListRow[] }

/** `ownLogin`: nobody chose another login for this start. `mate`: the teammate who does it, for the model they usually have. */
export function useStartModels({ models, model, mate, ownLogin, logins }: {
  models: readonly ChatModelOption[]; model: string | null; mate: { name: string; model: string } | null; ownLogin: boolean; logins: MakerLogins;
}): StartModels {
  const usedUp = useUsedUp();
  const { agents } = useNeedsYou();
  const modelChoices = useMemo(() => models.map((entry): ModelChoice => {
    const choice = { id: entry.model, label: entry.label };
    const login = loginFor(logins, entry.model);
    if (login === 'none') return { ...choice, disabledReason: CHAT_WORDS.noLogin, door: { label: CHAT_WORDS.addLogin, run: () => navStore.getState().navigate({ view: 'settings', section: 'credentials' }) } };
    if (login === 'no tool') return { ...choice, disabledReason: CHAT_WORDS.notInstalled };
    const ends = ownLogin ? usedUp.get(accountNameOf(entry.model) ?? '') : undefined;
    return ends === undefined ? choice : { ...choice, disabledReason: `Used up${ends ? ` until ${dayOf(ends)}` : ''}` };
  }), [models, logins, ownLogin, usedUp]);
  const shortModels = useMemo(() => {
    const barred = new Set(modelChoices.filter((choice) => choice.disabledReason).map((choice) => choice.id));
    return shortModelList({
      models, inUse: model, used: usedLast((agents ?? []).flatMap(({ session }) => (session.model ? [{ model: session.model, at: session.startedAt }] : []))),
      defaults: mate?.model ? [{ model: mate.model, of: mate.name }] : [], canRun: (id) => !barred.has(id),
    });
  }, [models, model, agents, mate?.model, mate?.name, modelChoices]);
  return { modelChoices, shortModels };
}

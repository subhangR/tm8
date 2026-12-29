/**
 * CHANGING AN OPEN CHAT: its model, its effort, its login.
 *
 * One place for what used to be spread over the screen. What it promises:
 *
 *  · A PICK SHOWS AT ONCE, and is then corrected to what the server stored.
 *  · NOTHING IS LOST WHILE A CHANGE IS ON ITS WAY. A second pick waits its turn
 *    and is sent when the first has settled; of several waiting ones the last one
 *    counts. It used to be dropped without a word.
 *  · A REFUSAL PUTS THE CONTROL BACK to what is stored and says why, in words
 *    (`answers.ts`), with what the person can do now.
 *  · A LOCK IS A FACT, NOT A FAILURE. Somebody else's chat locks that one chat.
 *    A server without the operation locks every chat in this window, once.
 *
 * `not_found` IS ASKED ABOUT, NOT GUESSED. The code stands for a deleted
 * chat, for somebody else's chat and for a missing operation. Since 10 October 2026
 * the handler's own check answers it without `details.sqlstate`, so that field no
 * longer tells them apart; the chat itself does. A server that says "this person may
 * change it" (`canSetModel: true`) has the operation, so its `not_found` is none of the
 * three: a plain answer for this one chat, and nothing is locked.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatCredentialSelection, EntityId, LaunchModelEffort } from '@tm8/contract';
import { CollabError } from '@tm8/contract';
import { credentialValue } from './ChatCredentialPicker';
import { changeAnswer, chatDeleted, lockAnswer, neverAnswered, type ChangeLock, type ChatAnswer } from './answers';
import type { ChatFacts, ChatHomePort, ChatThreadConfig } from './types';

export type ChatChange =
  | { what: 'model' | 'effort'; model: string; effort: LaunchModelEffort | null }
  | { what: 'login'; login: ChatCredentialSelection };

type Shown = Partial<Pick<ChatThreadConfig, 'model' | 'reasoningEffort' | 'credentialSelection' | 'credentialIntent' | 'configRevision' | 'canSetModel'>>;

type Job = ChatChange & { chatId: EntityId };

const kindOf = (change: ChatChange): 'settings' | 'login' => (change.what === 'login' ? 'login' : 'settings');

export interface UseChatChangesInput {
  port: ChatHomePort;
  /** The open chat; null while none is open or its id is not known yet. */
  chatId: EntityId | null;
  /** The chat's settings as the server's own reads carry them. */
  served: ChatThreadConfig | null;
  /** The name of a model and of the account it runs on, for the answers. */
  describe: (model: string) => { name: string; account: string | null };
  /** The name of the person who started the chat, when tm8 knows it. */
  startedBy?: string | null;
  /** The server stored a change. */
  onStored?: (change: ChatChange) => void;
  /** What tm8 holds of this chat is out of date: read it again. */
  onStale?: (chatId: EntityId) => void;
}

export interface ChatChanges {
  /** What the person should see now: the server's reads, then what it stored since, then what was just asked for. */
  config: ChatThreadConfig | null;
  lock: ChangeLock | null;
  /** What of this chat is on its way: its model and effort, or its login. */
  saving: 'settings' | 'login' | null;
  change: (next: ChatChange) => void;
  /** What went wrong with the last change of this chat, until the next one. */
  answer: ChatAnswer | null;
  /** Puts the answer away. */
  dismiss: () => void;
  /** Sends the change that failed once more. */
  again: () => void;
}

export function useChatChanges({ port, chatId, served, describe, startedBy = null, onStored, onStale }: UseChatChangesInput): ChatChanges {
  /** Asked for, not answered yet. */
  const [asked, setAsked] = useState<Readonly<Record<string, Shown>>>({});
  /** Answered by the server; kept until its own reads say the same. */
  const [stored, setStored] = useState<Readonly<Record<string, Shown>>>({});
  const [failed, setFailed] = useState<Readonly<Record<string, { answer: ChatAnswer; job: Job }>>>({});
  const [sending, setSending] = useState<{ chatId: EntityId; what: 'settings' | 'login' } | null>(null);
  const [tooOld, setTooOld] = useState(() => port.changesMissing?.() ?? false);

  const jobs = useRef<Job[]>([]);
  const running = useRef(false);
  /* The screen's own closures, read when a job settles: a change can outlive the
     render that asked for it, and the viewer can be in another chat by then. */
  const live = useRef({ port, describe, startedBy, onStored, onStale, stored, served, chatId });
  live.current = { port, describe, startedBy, onStored, onStale, stored, served, chatId };

  const keep = useCallback((id: EntityId, facts: Shown) => {
    setStored((current) => ({ ...current, [id]: { ...current[id], ...facts } }));
  }, []);
  const settle = useCallback((job: Job) => {
    // A newer wish of the same sort is waiting: it stays on screen.
    if (jobs.current.some((next) => next.chatId === job.chatId && kindOf(next) === kindOf(job))) return;
    setAsked((current) => {
      const { [job.chatId]: wish, ...rest } = current;
      if (!wish) return current;
      const left: Shown = job.what === 'login'
        ? withoutKeys(wish, ['credentialSelection'])
        : withoutKeys(wish, ['model', 'reasoningEffort']);
      return Object.keys(left).length ? { ...rest, [job.chatId]: left } : rest;
    });
  }, []);

  const send = useCallback(async (job: Job) => {
    const { port: to } = live.current;
    const waiting = () => jobs.current.some((next) => next.chatId === job.chatId && kindOf(next) === kindOf(job));
    const dropWaiting = () => { jobs.current = jobs.current.filter((next) => next.chatId !== job.chatId || kindOf(next) !== kindOf(job)); };
    const fail = (answer: ChatAnswer) => setFailed((current) => ({ ...current, [job.chatId]: { answer, job } }));
    const stays = () => {
      const now = live.current;
      const model = now.stored[job.chatId]?.model ?? (now.chatId === job.chatId ? now.served?.model : undefined);
      return model ? now.describe(model).name : 'the model it had';
    };
    try {
      if (job.what === 'login') {
        const selection = await to.setCredentials!({ chatId: job.chatId, credentialSelection: job.login });
        keep(job.chatId, { credentialSelection: selection });
      } else {
        const result = await to.setModel!({ chatId: job.chatId, model: job.model, reasoningEffort: job.effort });
        keep(job.chatId, {
          model: result.model,
          ...(result.reasoningEffort !== undefined ? { reasoningEffort: result.reasoningEffort }
            : job.what === 'effort' ? { reasoningEffort: job.effort } : {}),
          ...(result.credentialSelection ? { credentialSelection: result.credentialSelection } : {}),
          ...(result.credentialIntent ? { credentialIntent: result.credentialIntent } : {}),
          ...(result.configRevision !== undefined ? { configRevision: result.configRevision } : {}),
        });
      }
      live.current.onStored?.(job);
    } catch (error) {
      const code = error instanceof CollabError ? error.code : null;
      let facts: ChatFacts | null = null;
      if (code === 'not_found' || neverAnswered(error)) {
        facts = to.readChatFacts
          ? await to.readChatFacts(job.chatId).catch(() => null)
          // A port that cannot ask: the chat is on screen, so it is there.
          : { exists: true };
        if (facts?.config) keep(job.chatId, facts.config);
      }
      if (facts && !facts.exists) {
        dropWaiting();
        fail(chatDeleted(error));
      } else if (code === 'not_found' && facts && facts.config?.canSetModel !== true) {
        dropWaiting();
        const reached = error instanceof CollabError && error.details?.sqlstate !== undefined;
        const found: ChangeLock = facts.config?.canSetModel === false || reached ? { kind: 'not-yours' } : { kind: 'server-too-old' };
        if (found.kind === 'not-yours') {
          keep(job.chatId, { canSetModel: false });
        } else {
          to.noteChangesMissing?.();
          setTooOld(true);
        }
        fail(lockAnswer(found, stays(), live.current.startedBy, error));
      } else if (neverAnswered(error) && facts?.config && tookEffect(job, facts.config)) {
        // The answer was lost, the change was not.
        live.current.onStored?.(job);
      } else if (!waiting()) {
        const model = job.what === 'login' ? live.current.served?.model ?? '' : job.model;
        const { name, account } = live.current.describe(model);
        // `facts` is null when tm8 asked about the chat and was not answered either.
        const unsure = facts === null && (code === 'not_found' || neverAnswered(error));
        fail(changeAnswer(error, { what: job.what, stays: stays(), asked: name, account, unsure }));
      }
      if (code === 'version_conflict') live.current.onStale?.(job.chatId);
    }
    settle(job);
  }, [keep, settle]);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      for (let job = jobs.current.shift(); job; job = jobs.current.shift()) {
        setSending({ chatId: job.chatId, what: kindOf(job) });
        await send(job);
      }
    } finally {
      running.current = false;
      setSending(null);
    }
  }, [send]);

  const ask = useCallback((job: Job) => {
    setAsked((current) => ({
      ...current,
      [job.chatId]: {
        ...current[job.chatId],
        ...(job.what === 'login' ? { credentialSelection: job.login } : { model: job.model, reasoningEffort: job.effort }),
      },
    }));
    setFailed(({ [job.chatId]: _gone, ...rest }) => rest);
    // Of several waiting changes of one sort the last one counts.
    jobs.current = [...jobs.current.filter((next) => next.chatId !== job.chatId || kindOf(next) !== kindOf(job)), job];
    void run();
  }, [run]);

  const config = useMemo<ChatThreadConfig | null>(() => {
    if (!served) return null;
    if (!chatId) return served;
    const { [chatId]: confirmed } = stored;
    const { [chatId]: wish } = asked;
    return confirmed || wish ? { ...served, ...confirmed, ...wish } : served;
  }, [served, stored, asked, chatId]);

  /* What the server stored stands in only until its own reads carry it. Held
     longer, it would hide a change somebody made in another window. */
  useEffect(() => {
    if (!chatId || !served) return;
    const held = stored[chatId];
    if (!held) return;
    const caughtUp = held.configRevision !== undefined && served.configRevision !== undefined
      ? served.configRevision >= held.configRevision
      : (Object.keys(held) as (keyof Shown)[]).every((key) => same(key, held, served));
    if (caughtUp) setStored(({ [chatId]: _settled, ...rest }) => rest);
  }, [chatId, served, stored]);

  const lock: ChangeLock | null = served === null ? null
    : port.setModel === undefined || tooOld ? { kind: 'server-too-old' }
    : chatId === null ? { kind: 'still-starting' }
    : config?.canSetModel === false ? { kind: 'not-yours' }
    : null;

  const change = useCallback((next: ChatChange) => {
    if (!chatId || (next.what === 'login' ? !port.setCredentials : lock !== null)) return;
    ask({ ...next, chatId });
  }, [ask, chatId, lock, port]);

  const failure = chatId ? failed[chatId] : undefined;
  const dismiss = useCallback(() => {
    if (chatId) setFailed(({ [chatId]: _gone, ...rest }) => rest);
  }, [chatId]);
  const again = useCallback(() => { if (failure) ask(failure.job); }, [ask, failure]);

  return {
    config,
    lock,
    saving: sending !== null && sending.chatId === chatId ? sending.what : null,
    change,
    answer: failure?.answer ?? null,
    dismiss,
    again,
  };
}

function withoutKeys(facts: Shown, keys: readonly (keyof Shown)[]): Shown {
  return Object.fromEntries(Object.entries(facts).filter(([key]) => !(keys as readonly string[]).includes(key))) as Shown;
}

function same(key: keyof Shown, held: Shown, served: ChatThreadConfig): boolean {
  if (key === 'credentialSelection') {
    return held.credentialSelection !== undefined && served.credentialSelection !== undefined
      && credentialValue(held.credentialSelection) === credentialValue(served.credentialSelection);
  }
  // A server that does not send a field cannot catch up on it.
  if (key === 'canSetModel') return served.canSetModel === held.canSetModel;
  if (key === 'model') return served.model === held.model;
  return served[key] === undefined || served[key] === held[key];
}

function tookEffect(job: Job, config: Partial<ChatThreadConfig>): boolean {
  if (job.what === 'login') {
    return config.credentialSelection !== undefined && credentialValue(config.credentialSelection) === credentialValue(job.login);
  }
  return config.model === job.model && (config.reasoningEffort === undefined || config.reasoningEffort === job.effort);
}

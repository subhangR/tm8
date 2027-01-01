/**
 * TYPE IT, PRESS ENTER, AND A SESSION STARTS ON IT. Who does it, on which model and where is filled in already and stands
 * under the words. The same box makes a sub-task: its session reports to the one that works on the task above.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { EntityId, SpaceId } from '@tm8/contract';
import { createdIdOf, newEntityInput } from '../authoring';
import { Mic } from '../dictation';
import { canLaunch } from '../domain/launch';
import { useLaunchComposerState } from '../new-session';
import { launchPrompt } from '../new-session/launch-prompt';
import { useStore } from 'zustand';
import { Robot } from './Robot';
import { granted, wish } from './wish';
import { isSendKey, useEnterSends } from '../rich-input/enterSends';
import { named } from '../views/HomeScreen';
import type { GateData } from '../views/useGateData';

/** What was typed and not sent, by box: they look something up and come back to it. */
const unsent = new Map<string, string>();

export interface StartBoxProps {
  data: GateData;
  /** The task it becomes a part of, and the session that works on that one. Absent: a task of its own. */
  under?: { id: EntityId; title: string; reportsTo: { id: EntityId; name: string } | null } | undefined;
  /** Where work went last in this Space, by name: where this one goes until the person says otherwise. */
  lastProject?: string | null | undefined;
  /** Chosen on the page of teammates. */
  teammateId?: string | null | undefined;
  autoFocus?: boolean;
  onMade(taskId: EntityId): void;
  /** Talks it through first: a chat with these words, and no task. */
  onChat?(chatId: EntityId): void;
  onCancel?(): void;
}

export function StartBox({ data, under, lastProject, teammateId, autoFocus, onMade, onChat, onCancel }: StartBoxProps) {
  const { launch } = data;
  const { config, projectOptions, bind } = useLaunchComposerState({ teammates: launch.teammates, projects: launch.projects });
  const slot = `${data.nodeKey}.${data.spaceId}.${under?.id ?? ''}`;
  const [words, setWords] = useState(() => unsent.get(slot) ?? '');
  const [busy, setBusy] = useState(false);
  const [told, tell] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const sends = useEnterSends();
  useEffect(() => { if (words) unsent.set(slot, words); else unsent.delete(slot); }, [slot, words]);
  useEffect(() => { if (autoFocus) field.current?.focus(); }, [autoFocus]);
  /* The plus of a Space asked for a chat or an artifact. An agent makes an artifact, so its words begin with that. */
  const asked = useStore(wish, ({ now }) => (now && !under && now.spaceId === data.spaceId && now.what !== 'teammate' ? now.what : null));
  const [talks, setTalks] = useState(false);
  useEffect(() => {
    if (!asked) return;
    granted();
    setTalks(asked === 'chat');
    if (asked === 'artifact') setWords((now) => now || 'Make an artifact (a web page) that shows ');
    const box = field.current;
    setTimeout(() => { box?.focus(); box?.setSelectionRange(box.value.length, box.value.length); }, 0);
  }, [asked]);
  const { onPickTeammate } = bind;
  const picked = useRef<string | null>(null);
  useEffect(() => {
    if (!teammateId || picked.current === teammateId) return;
    picked.current = teammateId;
    onPickTeammate(teammateId);
    field.current?.focus();
  }, [teammateId, onPickTeammate]);
  /* The first project of a Space is only the first one. What the person picks here is theirs, and is not moved again. */
  const placed = useRef(false);
  const { onPickWorkdir, workdirs } = bind;
  useEffect(() => {
    if (placed.current || !lastProject) return;
    const place = workdirs.find(({ name, disabledReason }) => name === lastProject && !disabledReason);
    if (!place) return;
    placed.current = true;
    onPickWorkdir(place.id);
  }, [lastProject, workdirs, onPickWorkdir]);
  useEffect(() => {
    const box = field.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight, 260)}px`;
  }, [words]);

  const verdict = canLaunch(config, { projects: projectOptions, capacity: launch.capacity });
  const spaceId = data.spaceId as SpaceId;
  const parentId = under?.id ?? null;

  const make = async (start: boolean) => {
    const said = words.trim();
    if (busy) return;
    if (!said) return field.current?.focus();
    if (start && !verdict.ok) return tell(verdict.reason);
    setBusy(true);
    tell(null);
    const { title, text } = named(said);
    let taskId: EntityId | null = null;
    const made = (id: EntityId) => { taskId = id; setWords((now) => (now.trim() === said ? '' : now)); onMade(id); };
    try {
      if (start) {
        const { seam, spawn, reconcileCommand } = data;
        await launchPrompt({
          commands: seam.commands, spawn, spaceId, prompt: said, title, config, parentId, reportsTo: under?.reportsTo?.id ?? null,
          onTask: (id, created) => { reconcileCommand(created); made(id); },
        });
        if (taskId) onMade(taskId);
      } else {
        const created = await data.seam.commands.createEntity(newEntityInput(spaceId, 'task', title, parentId, text === undefined ? undefined : { description: text }));
        data.reconcileCommand(created);
        const id = createdIdOf(created);
        if (id) made(id);
      }
    } catch (error) {
      const why = String((error as { message?: string } | null)?.message ?? error);
      tell(taskId ? `The session did not start: ${why} Your words are kept in the task.` : why);
    } finally {
      setBusy(false);
      field.current?.focus();
    }
  };
  const talk = async () => {
    const said = words.trim();
    if (busy) return;
    if (!said) return field.current?.focus();
    if (!config.teamMemberId || !config.model) return tell('Choose a teammate first.');
    setBusy(true);
    tell(null);
    try {
      /* A chat names its project as the entity it is in the Space, the list here as the folder on the server. */
      const place = bind.workdirs.find(({ id }) => id === bind.workdirId)?.name;
      const project = config.target.kind === 'project'
        ? (await data.seam.query({ spaceId, kinds: ['project'], limit: 100 })).page.items.find((e) => e.title === place)?.id ?? null : null;
      const { chat } = await data.seam.commands.startChat({
        clientMutationId: crypto.randomUUID(), spaceId, teammateId: config.teamMemberId, model: config.model, mode: 'build', body: said,
        ...(project ? { workdirMode: 'project', projectId: project } : { workdirMode: 'scratch' }),
      });
      setWords((now) => (now.trim() === said ? '' : now));
      unsent.delete(slot);
      onChat?.(chat.id);
    } catch (error) { tell(String((error as { message?: string } | null)?.message ?? error)); } finally { setBusy(false); }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); void (talks && onChat ? talk() : make(true)); };

  const teammate = bind.teammateId ?? launch.teammates.find((one) => one.id === config.teamMemberId)?.id ?? '';
  const who = launch.teammates.find(({ id }) => id === teammate);
  return (
    <form className="dk-box" onSubmit={submit} data-testid={under ? 'symphony-box-under' : 'symphony-box'}>
      <div className="dt-host dt-line">
        <textarea ref={field} rows={1} data-keeps-draft className="dk-box__words" value={words} enterKeyHint={sends ? 'send' : 'enter'}
          aria-label={under ? `Sub-task of ${under.title}` : 'What do you want done?'} placeholder={under ? 'What is the sub-task?' : 'What do you want done?'}
          onChange={(event) => { setWords(event.target.value); if (told) tell(null); }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && onCancel) { event.preventDefault(); event.stopPropagation(); return onCancel(); }
            if (!isSendKey(event, sends)) return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }} />
        <Mic />
      </div>
      <div className="dk-box__row">
        {who ? <Robot id={who.id} name={who.name} size={32} model={config.model} effort={config.reasoningEffort} /> : null}
        <select aria-label="Teammate" value={teammate} onChange={(event) => bind.onPickTeammate(event.target.value)}>
          {launch.teammates.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="Model" value={config.model ?? ''} onChange={(event) => bind.onPickModel(event.target.value)}>
          {config.model && !bind.models.some(({ id }) => id === config.model) ? <option value={config.model}>{config.model}</option> : null}
          {bind.models.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select aria-label="Project" value={bind.workdirId} onChange={(event) => { placed.current = true; bind.onPickWorkdir(event.target.value); }}>
          {bind.workdirs.map(({ id, name, disabledReason }) => <option key={id} value={id} disabled={Boolean(disabledReason)}>{name}</option>)}
        </select>
        <span className="dk-gap" />
        {onChat && !under ? <button type="button" className={talks ? 'dk-btn dk-btn--main' : 'dk-btn'} disabled={busy} title="Talk it through first, without a task" onClick={() => void talk()} data-testid="symphony-talk">Chat</button> : null}
        <button type="button" className="dk-btn" disabled={busy} title="Keep it as a task, and start nothing" onClick={() => void make(false)}>Later</button>
        <button type={talks ? 'button' : 'submit'} className={talks ? 'dk-btn' : 'dk-btn dk-btn--main'} disabled={busy} onClick={talks ? () => void make(true) : undefined} data-testid="symphony-start">{busy ? 'Starting' : 'Start'}</button>
      </div>
      {told ? <p className="dk-told" role="alert">{told}</p>
        : under ? <p className="dk-note">{under.reportsTo ? `It reports to ${under.reportsTo.name}, who works on the task above.` : 'Nobody works on the task above, so the result comes to you.'}</p> : null}
    </form>
  );
}

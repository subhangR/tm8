/** THE TEAMMATES OF THE SPACE: saved once, given a task any number of times, and copied to make another like it. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useStore } from 'zustand';
import type { EntityId, SpaceId } from '@tm8/contract';
import { createdIdOf, newEntityInput } from '../authoring';
import { Mic } from '../dictation';
import { Robot } from './Robot';
import { LAUNCH_MODES, launchModelLabel } from './teammate-words';
import type { GateData } from '../views/useGateData';
import { granted, wish } from './wish';

const ROLES = LAUNCH_MODES.filter(({ id }) => id === 'worker' || id === 'coordinator' || id === 'dispatcher');

export function Teammates({ data, busyWith, onGive, onOpen }: {
  data: GateData; busyWith: ReadonlyMap<string, number>; onGive(id: string): void; onOpen(id: EntityId): void;
}) {
  const [making, setMaking] = useState(false);
  const asked = useStore(wish, ({ now }) => now?.what === 'teammate' && now.spaceId === data.spaceId);
  useEffect(() => { if (asked) { granted(); setMaking(true); } }, [asked]);
  const [busy, setBusy] = useState<string | null>(null);
  const [told, tell] = useState<{ words: string; bad?: boolean } | null>(null);
  const name = useRef<HTMLInputElement>(null);
  const job = useRef<HTMLTextAreaElement>(null);
  const role = useRef<HTMLSelectElement>(null);
  const { seam, launch } = data;
  const spaceId = data.spaceId as SpaceId;

  const run = async (what: string, act: () => Promise<string>) => {
    if (busy) return;
    setBusy(what);
    tell(null);
    try { tell({ words: await act() }); } catch (error) { tell({ words: String((error as { message?: string } | null)?.message ?? error), bad: true }); } finally { setBusy(null); }
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    const called = name.current!.value.trim();
    const does = job.current!.value.trim();
    if (!called) return name.current!.focus();
    if (!does) return job.current!.focus();
    void run('new', async () => {
      data.reconcileCommand(await seam.commands.createEntity(newEntityInput(spaceId, 'team_member', called, null, { role: '', identity: does, mode: role.current!.value })));
      setMaking(false);
      return `${called} is saved.`;
    });
  };
  /* The job, the role, the model and the skills. Its memories are what it lived through, and stay with it. */
  const copy = (id: string, called: string) => run(id, async () => {
    const from = await seam.entity(id as EntityId);
    if (from.content.kind !== 'team_member' || from.state.kind !== 'team_member') throw new Error('This teammate could not be read.');
    const taken = new Set(launch.teammates.map((one) => one.name));
    let n = 2;
    while (taken.has(`${called} ${n}`)) n += 1;
    const title = `${called} ${n}`;
    const { model, agentTool, mode, permissionMode } = from.state;
    const made = await seam.commands.createEntity(newEntityInput(spaceId, 'team_member', title, null, {
      role: '', identity: from.content.identity, capabilities: from.content.capabilities, commandPermissions: from.content.commandPermissions,
      ...(model ? { model } : {}), ...(agentTool ? { agentTool } : {}), ...(mode ? { mode } : {}), ...(permissionMode ? { permissionMode } : {}),
    }));
    data.reconcileCommand(made);
    const copyId = createdIdOf(made);
    if (!copyId) return `${title} is saved.`;
    let missed = 0;
    for (const skill of from.content.equipped) {
      try { data.reconcileCommand(await seam.commands.createEdge({ clientMutationId: crypto.randomUUID(), srcId: copyId, dstId: skill.id, type: 'equips' })); } catch { missed += 1; }
    }
    return missed ? `${title} is saved, but ${missed} of its skills could not be copied.` : `${title} is saved, with the same job, role, model and skills.`;
  });

  return (
    <div className="dk-mates" data-testid="symphony-teammates">
      {making ? (
        <form className="dk-box" onSubmit={save}>
          <input ref={name} className="dk-box__name" aria-label="Name" placeholder="Name" autoFocus maxLength={80} />
          <div className="dt-host dt-line">
            <textarea ref={job} className="dk-box__words" rows={3} aria-label="What they do" placeholder="What do they do? For example: plans a job, hands it out and brings the results together." />
            <Mic />
          </div>
          <div className="dk-box__row">
            <select ref={role} aria-label="Role">{ROLES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</select>
            <span className="dk-gap" />
            <button type="button" className="dk-btn" onClick={() => setMaking(false)}>Cancel</button>
            <button type="submit" className="dk-btn dk-btn--main" disabled={busy !== null}>Save</button>
          </div>
        </form>
      ) : <button type="button" className="dk-btn dk-btn--main" onClick={() => setMaking(true)}>New teammate</button>}
      {told ? <p className={told.bad ? 'dk-told' : 'dk-note'} role={told.bad ? 'alert' : 'status'}>{told.words}</p> : null}
      <ul className="dk-mates__list">
        {launch.teammates.map((one) => {
          const at = busyWith.get(one.id) ?? 0;
          return (
            <li key={one.id} data-testid="symphony-teammate">
              <button type="button" className="dk-mate__face" aria-label={`Open ${one.name}`} onClick={() => onOpen(one.id as EntityId)}><Robot id={one.id} name={one.name} size={64} model={one.model} /></button>
              <button type="button" className="dk-mate__name" onClick={() => onOpen(one.id as EntityId)}>{one.name}</button>
              <p className="dk-quiet">{[LAUNCH_MODES.find(({ id }) => id === one.mode)?.label, launchModelLabel(one.model), at ? `${at} running` : ''].filter(Boolean).join(' · ')}</p>
              <p className="dk-mate__acts">
                <button type="button" className="dk-btn" onClick={() => onGive(one.id)}>Give a task</button>
                <button type="button" className="dk-btn" disabled={busy !== null} onClick={() => void copy(one.id, one.name)}>{busy === one.id ? 'Copying' : 'Duplicate'}</button>
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

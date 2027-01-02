/** WHO ANSWERS IN THE ROOM: the running session behind it, and when the talk is handed to it. It holds for everybody in the room. */
import { useEffect, useState } from 'react';
import type { EntityId, EntitySummary, SpaceId, VoiceDecider, VoiceTalkSettings } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { MODEL as DECIDES } from './Happening';
import { setAloud, tellRoom, useRoomTalk } from './room-talk';

/** `hidden`: it runs, and is not this person's to open. */
const LIVE = new Set(['spawning', 'running', 'idle', 'hidden']);
/** One that answers many, and does little itself. */
const LIKES = ['Coordinator', 'Dispatcher'];
const MODEL = 'claude-sonnet-5-6';

const brief = (room: string) => `You are the session behind the voice room "${room}". People talk there, and what they say reaches you as messages, each with how to answer. Nothing has been said yet: do nothing now, and end your turn. This task stays open for as long as the room is used, so do not complete it.`;

export function Behind({ seam, spaceId, name }: { seam: Seam; spaceId: SpaceId; name: string }) {
  const { now, aloud } = useRoomTalk();
  const [sessions, setSessions] = useState<readonly EntitySummary[] | null>(null);
  const [mates, setMates] = useState<readonly EntitySummary[]>([]);
  const [mate, setMate] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const connected = now?.session?.id ?? null;
  useEffect(() => {
    let gone = false;
    void Promise.all([seam.query({ spaceId, kinds: ['work_session'], sort: 'activityAt_desc', limit: 50 }), seam.query({ spaceId, kinds: ['team_member'], limit: 100 })]).then(([some, who]) => {
      if (gone) return;
      setSessions(some.page.items.filter((one) => LIVE.has(String((one.state as { status?: string }).status))));
      setMates(who.page.items);
      setMate((was) => was || (LIKES.map((title) => who.page.items.find((one) => one.title === title)).find(Boolean) ?? who.page.items[0])?.id || '');
    }, () => { if (!gone) setSessions([]); });
    return () => { gone = true; };
  }, [seam, spaceId, connected]);
  if (!now) return null;
  const set = (settings: Partial<VoiceTalkSettings>) => void tellRoom({ do: 'set', settings });
  const { settings, session } = now;
  const start = async () => {
    if (!mate || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const made = await seam.commands.spawn({ clientMutationId: crypto.randomUUID(), spaceId, teamMemberId: mate as EntityId, newTask: { title: `Voice room ${name}` }, title: `Voice room ${name}`, model: MODEL, agentTool: 'claude-code', reasoningEffort: 'low', promptExtra: brief(name) });
      const id = made.patches.find((one) => one.kind === 'work_session')?.id;
      if (!id) throw new Error('The session started, but the server did not say which one it is. Choose it in the list.');
      await tellRoom({ do: 'set', settings: { sessionId: id } });
    } catch (error) { setProblem(String((error as { message?: string } | null)?.message ?? error)); } finally { setBusy(false); }
  };
  const over = session && !LIVE.has(session.status);
  return (
    <section className="vc-behind" aria-label="Who answers, and when" data-testid="voice-behind">
      <h2>Who answers</h2>
      {session && !over ? (
        <p className="vc-row"><span>{session.title || 'A session'} <small>{session.status}</small></span><button type="button" className="vc-btn" onClick={() => set({ sessionId: null })}>Disconnect</button></p>
      ) : (
        <>
          <p className="vc-quiet">{over ? 'Its session has ended. ' : ''}A running Claude session answers when somebody says tm8. Without one, nothing that is said goes further than this room.</p>
          <p className="vc-row">
            <select aria-label="Teammate" value={mate} onChange={(event) => setMate(event.target.value)}>{mates.map((one) => <option key={one.id} value={one.id}>{one.title}</option>)}</select>
            <button type="button" className="vc-btn vc-btn--main" disabled={busy || !mate} onClick={() => void start()} data-testid="voice-start-session">{busy ? 'Starting' : 'Start a session'}</button>
          </p>
          {sessions && sessions.length > 0 ? <p className="vc-row"><select aria-label="Or one that runs" value="" onChange={(event) => set({ sessionId: event.target.value as EntityId })}><option value="" disabled>Or take one that runs</option>{sessions.map((one) => <option key={one.id} value={one.id}>{one.title}</option>)}</select></p> : null}
        </>
      )}
      {problem ? <p className="vc-says" role="alert">{problem}</p> : null}
      <h2>When it gets what was said</h2>
      <ul className="vc-when">
        <li><label><input type="checkbox" checked disabled /> When somebody says tm8, at once</label><WakeWords words={settings.wakeWords} onKeep={(wakeWords) => set({ wakeWords })} /></li>
        <li><label><input type="checkbox" checked={settings.onWork} onChange={(event) => set({ onWork: event.target.checked })} /> When work, a question or a decision was said, after a short silence</label>{now.judges === false && settings.onWork ? <small> needs the decision model</small> : null}</li>
        <li><label><input type="checkbox" checked={settings.onSubject} onChange={(event) => set({ onSubject: event.target.checked })} /> When the subject changes</label>{now.judges === false && settings.onSubject ? <small> needs the decision model</small> : null}</li>
        <li><label><input type="checkbox" checked={settings.afterPauseSec !== null} onChange={(event) => set({ afterPauseSec: event.target.checked ? 20 : null })} /> After a pause</label>{settings.afterPauseSec !== null ? <Amount value={settings.afterPauseSec} of={[5, 10, 20, 30, 60, 120]} unit="seconds" onPick={(n) => set({ afterPauseSec: n })} /> : null}</li>
        <li><label><input type="checkbox" checked={settings.everyMin !== null} onChange={(event) => set({ everyMin: event.target.checked ? 5 : null })} /> Regularly</label>{settings.everyMin !== null ? <Amount value={settings.everyMin} of={[1, 2, 5, 10, 15, 30]} unit="minutes" onPick={(n) => set({ everyMin: n })} /> : null}</li>
        <li><label><input type="checkbox" checked={settings.atEnd} onChange={(event) => set({ atEnd: event.target.checked })} /> When everybody has left</label></li>
      </ul>
      <h2>What sorts each sentence</h2>
      <p className="vc-row">
        <select aria-label="Decision model" value={settings.decides ?? ''} onChange={(event) => set({ decides: (event.target.value || null) as VoiceDecider | null })} data-testid="voice-decides">
          <option value="">Whichever has a key</option>
          {(Object.keys(DECIDES) as VoiceDecider[]).map((one) => <option key={one} value={one}>{DECIDES[one]}</option>)}
        </select>
      </p>
      <p className="vc-quiet">{now.judges === false ? 'The Space has no key for it. Add one in Settings, under the Space’s credentials.' : 'Each sentence goes to it as text, with a few before it and the names of open tasks and teammates. Never the sound.'}</p>
      <p><label><input type="checkbox" checked={aloud} onChange={(event) => setAloud(event.target.checked)} data-testid="voice-aloud" /> Read its answers aloud to me</label></p>
    </section>
  );
}

/** Between commas. Kept when the field is left, or with Enter. */
function WakeWords({ words, onKeep }: { words: readonly string[]; onKeep(words: string[]): void }) {
  const kept = words.join(', ');
  const [text, setText] = useState(kept);
  useEffect(() => setText(kept), [kept]);
  const keep = () => {
    const next = [...new Set(text.split(',').map((one) => one.trim()).filter((one) => one.length > 1))].slice(0, 12);
    setText(next.join(', '));
    if (next.join(', ') !== kept) onKeep(next);
  };
  return (
    <label className="vc-wake">or one of these
      <input value={text} maxLength={300} placeholder="Jarvis, hey computer" title="More words that call it, for everybody in this room. Put commas between them." onChange={(event) => setText(event.target.value)} onBlur={keep} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) keep(); }} data-testid="voice-wake-words" />
    </label>
  );
}

const Amount = ({ value, of, unit, onPick }: { value: number; of: readonly number[]; unit: string; onPick(n: number): void }) => (
  <select aria-label={unit} value={value} onChange={(event) => onPick(Number(event.target.value))}>{[...new Set([...of, value])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} {unit}</option>)}</select>
);

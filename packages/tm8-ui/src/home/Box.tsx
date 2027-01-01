/**
 * WHAT DO YOU WANT DONE? One box for the four things that people start here, with
 * one press between the words and the work. What comes of them is said under it,
 * and opens from there.
 *
 * Whom Launch starts, and in which project, stands beside it before it is
 * pressed: an agent changes files. Whoever wants something else opens the whole
 * form with the same words.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Mic } from '../dictation';
import { isSendKey, useEnterSends } from '../rich-input/enterSends';
import { useDismissable } from '../panels/useDismissable';
import { NotStarted, type Becomes, type Begun, type HomePort } from './port';

interface Mode { id: Becomes; name: string; does: string; verb: string; busy: string; hint: string }
const MODES: readonly Mode[] = [
  { id: 'agent', name: 'Agent', does: 'An agent starts on it now', verb: 'Launch', busy: 'Launching', hint: 'What do you want done?' },
  { id: 'later', name: 'Task', does: 'Kept on the list for later', verb: 'Save', busy: 'Saving', hint: 'What has to be done later?' },
  { id: 'talk', name: 'Chat', does: 'Talk it through first', verb: 'Send', busy: 'Sending', hint: 'What do you want to talk through?' },
  { id: 'page', name: 'Doc', does: 'Opens an empty page with this title', verb: 'Create', busy: 'Creating', hint: 'What is the doc called?' },
];

/** What was typed and not sent, by reader: they look something up in a tab, and come back to it. */
const unsent = new Map<string, { as: Becomes; words: string }>();

type Told = { words: string; open?: (() => void) | undefined; bad?: boolean };

export function Box({ port, shape, onBegun }: { port: Pick<HomePort, 'who' | 'begin' | 'compose' | 'runner' | 'refusal'>; shape: 'desk' | 'phone'; onBegun(begun: Begun): void }) {
  const { who } = port;
  const [as, setAs] = useState<Becomes>(() => unsent.get(who)?.as ?? 'agent');
  const [words, setWords] = useState(() => unsent.get(who)?.words ?? '');
  useEffect(() => { if (words) unsent.set(who, { as, words }); else unsent.delete(who); }, [who, as, words]);
  const [busy, setBusy] = useState(false);
  const [told, tell] = useState<Told | null>(null);
  const mode = MODES.find(({ id }) => id === as)!;
  const refused = as === 'agent' ? port.refusal : null;
  const field = useRef<HTMLTextAreaElement>(null);
  const sends = useEnterSends();
  /* What is made can lead away from this page before it answers. */
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  const pick = (id: Becomes) => { setAs(id); field.current?.focus(); };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const said = words.trim();
    if (busy || refused) return;
    if (!said) return field.current?.focus();
    setBusy(true);
    tell(null);
    try {
      const begun = await port.begin(as, said);
      /* The words that were sent go, also when what was made has led away from here. What was typed meanwhile stays. */
      if (unsent.get(who)?.words.trim() === said) unsent.delete(who);
      if (!here.current) return;
      setWords((now) => (now.trim() === said ? '' : now));
      if (begun.said) tell({ words: begun.said, open: begun.open });
      onBegun(begun);
    } catch (error) {
      if (!here.current) return;
      const why = String((error as { message?: string } | null)?.message ?? error);
      if (error instanceof NotStarted) {
        /* A task holds them now, so a second press does not make a second one. */
        setWords((now) => (now.trim() === said ? '' : now));
        tell({ words: `The agent did not start: ${why} Your words are kept in a task.`, open: error.openTask, bad: true });
      } else tell({ words: why, bad: true });
    } finally {
      if (here.current) setBusy(false);
    }
  };

  const { runner } = port;
  const whom = runner?.name ?? 'An agent';
  /* The phone has room for the two that matter most: who, and where. */
  const runs = as !== 'agent' ? null : refused ?? (!runner ? null
    : shape === 'phone' ? `${whom}, in ${runner.place}` : `${whom} starts on it${runner.model ? `, on ${runner.model}` : ''}, in ${runner.place}.`);
  const compose = as === 'agent' ? port.compose : undefined;
  const caption = runs || compose ? (
    <p className="hm-box__runs" data-tone={refused ? 'bad' : undefined} data-testid="home-runner">
      {runs ? <span>{runs}</span> : null}
      {compose ? <button type="button" className="hm-link" onClick={() => { if (compose(words.trim())) setWords(''); }}>{refused ? 'Open the form' : 'Change'}</button> : null}
    </p>
  ) : null;

  return (
    <div className="hm-box" data-testid="home-box">
      {told ? (
        <p className="hm-told" role={told.bad ? 'alert' : 'status'} data-bad={told.bad ? '' : undefined}>
          <span>{told.words}</span>
          {told.open ? <button type="button" className="hm-link" onClick={told.open}>Open it</button> : null}
        </p>
      ) : null}
      <form className="hm-box__form" onSubmit={(event) => void submit(event)}>
        {shape === 'desk' ? (
          <div className="hm-box__modes" role="group" aria-label="What it becomes">
            {MODES.map(({ id, name, does }) => <button key={id} type="button" className="hm-box__mode" aria-pressed={id === as} title={does} onClick={() => pick(id)}>{name}</button>)}
          </div>
        ) : null}
        <div className="dt-host dt-line">
          <textarea ref={field} className="hm-box__words" data-keeps-draft rows={1} aria-label={mode.hint} placeholder={mode.hint} enterKeyHint={sends ? 'send' : 'enter'}
            value={words} onChange={(event) => { setWords(event.target.value); if (told) tell(null); }}
            onKeyDown={(event) => {
              if (!isSendKey(event, sends)) return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }} />
          <Mic />
        </div>
        {shape === 'phone' ? <><ModeMenu as={as} onPick={pick} />{caption}</> : null}
        <button type="submit" className="hm-btn hm-btn--main" disabled={busy || refused !== null} data-testid="home-begin">{busy ? mode.busy : mode.verb}</button>
      </form>
      {shape === 'desk' ? caption : null}
    </div>
  );
}

/** The phone has no room for four words beside the box. */
function ModeMenu({ as, onPick }: { as: Becomes; onPick(id: Becomes): void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismissable(open, box, () => setOpen(false));
  return (
    <div className="hm-menu" ref={box}>
      <button type="button" className="hm-menu__open" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="home-modes">
        {MODES.find(({ id }) => id === as)!.name}
        <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4.4 9.6 8 6l3.6 3.6" /></svg>
      </button>
      {open ? (
        <div className="hm-menu__list" role="group" aria-label="What it becomes">
          {MODES.map(({ id, name, does }) => (
            <button key={id} type="button" aria-pressed={id === as} onClick={() => { setOpen(false); onPick(id); }}><strong>{name}</strong><span>{does}</span></button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

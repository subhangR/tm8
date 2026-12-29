/**
 * AN APPROVAL, WHERE IT STANDS on a product craft's path. The same place holds
 * the question while it waits for a person, the record once it is answered, and
 * one quiet line while it cannot be answered yet.
 *
 * The answer is about the versions on this screen: they go with it, and the
 * node refuses it if a page moved in between. The box keeps the versions it
 * first showed. When a page moves on from them, or stood on this screen in an
 * older version, it names the page, and Approve is back once the person says
 * that they looked at it. Asking for changes needs a note, written here and not
 * in a dialog. What is under way is not the box's own (`approval-drafts.ts`).
 */
import { useEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { useStore } from 'zustand';
import { craftPageRoleName, type CraftApproval, type CraftApprovalNumber, type CraftPageVersion, type CraftRolePage, type EntityId } from '@tm8/contract';
import { WORDS } from '../domain';
import { Timestamp } from '../kit';
import { olderPages, pageStoodHere } from '../views/PageAge';
import { changeDraft, createCraftDrafts, draftOf, showBox, type ApprovalDraft, type CraftDrafts } from './approval-drafts';
import type { CraftAnswer } from './craft-source';
import type { PathTone } from './product-path';

/** After "I looked at it" no button takes a press for this long: the next one may stand where the finger still is. */
const HOLD_MS = 500;

export interface CraftApprovalBoxProps {
  /** What the person has under way, kept while they look at a page elsewhere. */
  drafts?: CraftDrafts | undefined;
  approval: CraftApproval;
  /** The craft's pages with a role, as they are now. */
  pages: readonly CraftRolePage[];
  /** Whose answers read "You". */
  viewerId?: string | undefined;
  /** Resolves why the answer was not recorded, or null when it was. */
  onAnswer(answer: CraftAnswer): Promise<string | null>;
  onOpenPage(id: EntityId): void;
  onAsk(text: string): void;
  ref?: Ref<HTMLElement> | undefined;
}

/** What a yes and a no to each approval did, and what comes after a yes. */
const SAYS: Record<CraftApprovalNumber, { yes: string; no: string; next: string }> = {
  1: {
    yes: 'approved the prototype',
    no: 'asked for changes to the prototype',
    next: 'The full design comes next: solution design, architecture, infrastructure and cost. You are asked again when all three are written.',
  },
  2: {
    yes: 'approved the full design',
    no: 'asked for changes to the full design',
    next: 'The build plan and the test and release plan come next. You are asked again when both are written.',
  },
  3: {
    yes: 'approved the start of the build',
    no: 'asked for changes before the build starts',
    next: `Nothing starts by itself: the build begins when you press ${WORDS.startAgent}.`,
  },
};

/** A state in a word, with a dot. The word carries it; the colour only repeats it. `run`: an agent runs. */
export function StateWord({ tone, word }: { tone: PathTone | 'run'; word: string }) {
  return (
    <span className="cpo-state" data-tone={tone}>
      <span className="cpo-state__dot" aria-hidden />
      {word}
    </span>
  );
}

export function CraftApprovalBox({ drafts, approval, pages, viewerId, onAnswer, onOpenPage, onAsk, ref }: CraftApprovalBoxProps) {
  const { n, title, state, last } = approval;
  const says = SAYS[n];
  const canAnswer = approval.waitsFor === null;
  const covered = pages.filter((page): page is CraftPageVersion => approval.covers.includes(page.role) && page.version !== null);
  const who = last?.by.id === viewerId ? 'You' : last?.by.displayName || 'Someone';

  const [own] = useState(createCraftDrafts);
  const underWay = drafts ?? own;
  const draft = useStore(underWay, (all) => draftOf(all, n));
  const older = useStore(olderPages, (all) => all.ids);
  const { writing, note, sending, problem } = draft;
  const change = (to: Partial<ApprovalDraft>) => changeDraft(underWay, n, to);
  useEffect(() => showBox(underWay, n), [underWay, n]);
  const boxRef = useRef<HTMLElement | null>(null);

  /* The versions this box first showed when it waited. Only an answer ends that, because what comes after it the
     approval tells by itself. A page that is emptied and written again does not: the box remembers what was there. */
  const answered = state.key === 'approved' || state.key === 'changes-asked';
  const shown = answered ? null : draft.shown ?? (state.needsYou ? covered : null);
  useEffect(() => {
    if (shown !== draft.shown) change({ shown });
  });
  const was = (page: CraftPageVersion) => shown?.find((one) => one.role === page.role);
  const moved = state.needsYou && shown
    ? covered.filter((page) => was(page)?.entityId !== page.entityId || was(page)?.version !== page.version || older.includes(page.entityId))
    : [];
  const asksToLook = moved.length === 0 ? null : [
    moved.length === 1 ? 'A page changed while you were reading.' : 'Pages changed while you were reading.',
    `${moved.map((page) => `${craftPageRoleName(page.role)} is now ${was(page)?.entityId === page.entityId ? `version ${page.version}` : 'another page'}`).join(', ')}.`,
    `Look at ${moved.length === 1 ? 'it' : 'them'} again, then answer.`,
  ].join(' ');

  const [looked, setLooked] = useState<{ asked: string; at: string } | null>(null);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!held) return;
    const timer = setTimeout(() => setHeld(false), HOLD_MS);
    return () => clearTimeout(timer);
  }, [held]);
  const look = (asked: string) => {
    setLooked({ asked, at: moved.map((page) => `${craftPageRoleName(page.role)}, version ${page.version}`).join(', and ') });
    setHeld(true);
    change({ shown: covered, problem: null });
    for (const page of moved) pageStoodHere(page.entityId, false);
  };

  const write = (what: 'note' | 'changes' | null) => change({ writing: what, problem: null, ...(what === null ? { note: '' } : {}) });
  const answer = async (decision: CraftAnswer['decision']) => {
    const said = writing ? note.trim() : '';
    if (decision === 'changes_asked' && !said) {
      change({ problem: 'Say what should change.' });
      return;
    }
    const isSending = () => draftOf(underWay.getState(), n).sending;
    if (isSending()) return;
    change({ sending: true, problem: null });
    const refused = await onAnswer({ approval: n, decision, pages: covered, ...(said ? { note: said } : {}) });
    /* A read can be faster than the reply: then the craft shows the answer, and nothing of it is left here. */
    if (isSending()) change(refused ? { sending: false, problem: refused } : { sending: false, writing: null, note: '' });
    /* The button pressed is gone, or was off and has lost the keyboard: whoever used it lands on the result. */
    boxRef.current?.focus();
  };

  const button = (label: string, onClick: () => void, look?: 'primary' | 'quiet') => (
    <button
      type="button"
      className={look ? `dsn-btn cpo-btn--${look}` : 'dsn-btn'}
      disabled={sending}
      aria-disabled={held || undefined}
      onClick={held ? undefined : onClick}
    >
      {label}
    </button>
  );
  /** The button that sends the answer says so while it is on its way. */
  const send = (label: string, decision: CraftAnswer['decision'], look: 'primary' | 'quiet') =>
    button(sending ? 'Sending…' : label, () => void answer(decision), look);

  let body;
  let actions = null;
  if (state.needsYou) {
    body = (
      <>
        <StateWord tone={state.tone} word={state.word} />
        <h3 className="cpo-ask__title">{title}</h3>
        {state.key === 'changed' ? <p className="cpo-ask__line">{state.why}</p> : null}
        {last?.decision === 'changes_asked' ? <p className="cpo-ask__line">{who} asked for a change: “{last.note}”</p> : null}
        <div className="cpo-ask__facts">
          <div>
            <h4>What you decide on</h4>
            <ul>
              {covered.map((page) => (
                <li key={page.role} data-testid="cpo-decides-on">
                  <button type="button" className="cpo-link" onClick={() => onOpenPage(page.entityId as EntityId)}>{craftPageRoleName(page.role)}</button>
                  <span>Version {page.version}{last?.moved.includes(page.role) ? ', new since then' : ''}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h4>What happens next</h4>
            <p>{says.next}</p>
          </div>
        </div>
      </>
    );
    actions = (
      <>
        {asksToLook && !sending
          ? button(moved.length === 1 ? 'I looked at it' : 'I looked at them', () => look(asksToLook), 'primary')
          : send('Approve', 'approved', 'primary')}
        {button('Ask for changes', () => write('changes'))}
        {writing === 'note' ? button('Remove the note', () => write(null), 'quiet') : button('Add a note', () => write('note'), 'quiet')}
      </>
    );
  } else if (!last || state.key === 'not-ready') {
    body = (
      <p className="cpo-ask__line">
        <StateWord tone={state.tone} word={state.word} /> {title}. {state.why}
      </p>
    );
  } else {
    body = (
      <>
        <p className="cpo-ask__said">{who} {last.decision === 'approved' ? says.yes : says.no}.</p>
        <p className="cpo-ask__meta">
          <Timestamp at={last.at} />
          {last.pages.map((page) => <span key={page.role}>{craftPageRoleName(page.role)}, version {page.version}</span>)}
        </p>
        {last.note ? <p className="cpo-ask__line">“{last.note}”</p> : null}
        {state.key === 'changed' ? <p className="cpo-ask__line"><StateWord tone={state.tone} word={state.word} /> {state.why}</p> : null}
        {/* A label or a new layout moves a page's version and keeps the yes. */}
        {state.key === 'approved' && last.pages.some((was) => covered.some((page) => page.role === was.role && page.version !== was.version))
          ? <p className="cpo-ask__line">{state.why}</p> : null}
        {state.key === 'changes-asked' ? <p className="cpo-ask__line">{state.why} tm8 does not tell an agent by itself.</p> : null}
      </>
    );
    if (canAnswer && state.key === 'approved') actions = button('Ask for changes', () => write('changes'), 'quiet');
    else if (canAnswer && state.key === 'changes-asked') {
      actions = (
        <>
          {button('Put it in the chat', () => onAsk(`I ${says.no}: ${last.note}`))}
          {send('Approve as it is', 'approved', 'quiet')}
        </>
      );
    }
  }

  return (
    <section
      className="cpo-ask"
      data-state={state.needsYou ? 'open' : state.key}
      data-testid={`cpo-approval-${n}`}
      aria-label={title}
      tabIndex={-1}
      ref={(el) => {
        boxRef.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) ref.current = el;
      }}
    >
      {body}
      {writing ? (
        <label className="cpo-ask__note">
          {writing === 'changes' ? 'What should change?' : 'Note'}
          <textarea
            autoFocus
            rows={3}
            maxLength={4000}
            value={note}
            readOnly={sending}
            onChange={(event) => change({ note: event.target.value })}
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key !== 'Escape' || sending) return;
              event.preventDefault();
              event.stopPropagation();
              write(null);
              boxRef.current?.focus();
            }}
          />
        </label>
      ) : null}
      {asksToLook ? <p className="cpo-ask__problem" role="alert">{asksToLook}</p> : null}
      {looked && state.needsYou && !asksToLook ? (
        /* As high as the line that asked for it, so that nothing under it moves while the finger is still there. */
        <p className="cpo-ask__looked">
          <span aria-hidden="true">{looked.asked}</span>
          <span>You looked at {looked.at}.</span>
        </p>
      ) : null}
      {problem && !asksToLook ? <p className="cpo-ask__problem" role="alert">{problem}</p> : null}
      {writing === 'changes' ? (
        <div className="cpo-ask__actions">
          {send('Ask for changes', 'changes_asked', 'primary')}
          {button('Cancel', () => write(null), 'quiet')}
        </div>
      ) : actions ? <div className="cpo-ask__actions">{actions}</div> : null}
    </section>
  );
}

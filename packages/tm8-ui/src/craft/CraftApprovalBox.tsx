/**
 * AN APPROVAL, WHERE IT STANDS on a product craft's path. The same place holds
 * the question while it waits for a person, the record once it is answered, and
 * one quiet line while it cannot be answered yet.
 *
 * The answer is about the versions on this screen: they go with it, and the
 * node refuses it if a page moved in between. The box keeps the versions it
 * first showed. When a page moves on from them it names the page, and Approve
 * is back once the person says that they looked at it. Asking for changes needs
 * a note, written here and not in a dialog.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { craftPageRoleName, type CraftApproval, type CraftApprovalNumber, type CraftPageVersion, type CraftRolePage, type EntityId } from '@tm8/contract';
import { Timestamp } from '../kit';
import type { CraftAnswer, CraftDrafts } from './craft-source';
import type { PathTone } from './product-path';

export interface CraftApprovalBoxProps {
  /** What this box showed and what is being written in it, kept while the person looks at a page elsewhere. */
  drafts?: CraftDrafts | undefined;
  approval: CraftApproval;
  /** The craft's pages with a role, as they are now. */
  pages: readonly CraftRolePage[];
  /** Whose answers read "You". */
  viewerId?: string | undefined;
  /** Resolves why the answer was not recorded, or null when it was. */
  onAnswer(answer: CraftAnswer): Promise<string | null>;
  onOpenPage(id: EntityId): void;
  /** Present ⇒ there is a chat to put the note in. */
  onAsk?: ((text: string) => void) | undefined;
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
    next: 'Nothing starts by itself: the build begins when you press Run.',
  },
};

/** A state in a word, with a dot. The word carries it; the colour only repeats it. */
export function StateWord({ tone, word }: { tone: PathTone; word: string }) {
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

  const draft = drafts?.get(n);
  /* The versions this box first showed when it waited. Only an answer ends that, because what comes after it the
     approval tells by itself. A page that is emptied and written again does not: the box remembers what was there. */
  const [shown, setShown] = useState<readonly CraftPageVersion[] | null>(draft?.shown ?? null);
  const answered = state.key === 'approved' || state.key === 'changes-asked';
  if (answered ? shown !== null : state.needsYou && shown === null) setShown(answered ? null : covered);
  const was = (page: CraftPageVersion) => shown?.find((one) => one.role === page.role);
  const moved = state.needsYou && shown ? covered.filter((page) => was(page)?.entityId !== page.entityId || was(page)?.version !== page.version) : [];

  const [writing, setWriting] = useState<'note' | 'changes' | null>(draft?.writing ?? null);
  const [note, setNote] = useState(draft?.note ?? '');
  useEffect(() => {
    drafts?.set(n, { shown, writing, note });
  }, [drafts, n, shown, writing, note]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLElement | null>(null);
  const looked = () => {
    setShown(covered);
    setProblem(null);
  };

  const put = (what: 'note' | 'changes' | null) => {
    setWriting(what);
    setProblem(null);
    if (what === null) setNote('');
  };
  const answer = async (decision: CraftAnswer['decision']) => {
    const said = writing ? note.trim() : '';
    if (decision === 'changes_asked' && !said) {
      setProblem('Say what should change.');
      return;
    }
    setBusy(true);
    setProblem(null);
    const refused = await onAnswer({ approval: n, decision, pages: covered, ...(said ? { note: said } : {}) });
    setBusy(false);
    if (refused) {
      setProblem(refused);
      /* A button that was off has lost the keyboard. */
      boxRef.current?.focus();
    } else {
      put(null);
      /* The button pressed is gone: whoever used the keyboard lands on the result. */
      boxRef.current?.focus();
    }
  };

  const button = (label: string, onClick: () => void, look?: 'primary' | 'quiet') => (
    <button type="button" className={look ? `dsn-btn cpo-btn--${look}` : 'dsn-btn'} disabled={busy} onClick={onClick}>
      {label}
    </button>
  );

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
        {moved.length > 0
          ? button(moved.length === 1 ? 'I looked at it' : 'I looked at them', looked, 'primary')
          : button('Approve', () => void answer('approved'), 'primary')}
        {button('Ask for changes', () => put('changes'))}
        {writing === 'note' ? button('Remove the note', () => put(null), 'quiet') : button('Add a note', () => put('note'), 'quiet')}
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
    if (canAnswer && state.key === 'approved') actions = button('Ask for changes', () => put('changes'), 'quiet');
    else if (canAnswer && state.key === 'changes-asked') {
      actions = (
        <>
          {onAsk ? button('Put it in the chat', () => onAsk(`I ${says.no}: ${last.note}`)) : null}
          {button('Approve as it is', () => void answer('approved'), 'quiet')}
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
            onChange={(event) => setNote(event.target.value)}
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key !== 'Escape') return;
              event.preventDefault();
              event.stopPropagation();
              put(null);
              boxRef.current?.focus();
            }}
          />
        </label>
      ) : null}
      {moved.length > 0 ? (
        <p className="cpo-ask__problem" role="alert">
          {moved.length === 1 ? 'A page changed while you were reading.' : 'Pages changed while you were reading.'}{' '}
          {moved.map((page) => `${craftPageRoleName(page.role)} is now ${was(page)?.entityId === page.entityId ? `version ${page.version}` : 'another page'}`).join(', ')}.{' '}
          Look at {moved.length === 1 ? 'it' : 'them'} again, then answer.
        </p>
      ) : null}
      {problem && moved.length === 0 ? <p className="cpo-ask__problem" role="alert">{problem}</p> : null}
      {writing === 'changes' ? (
        <div className="cpo-ask__actions">
          {button('Ask for changes', () => void answer('changes_asked'), 'primary')}
          {button('Cancel', () => put(null), 'quiet')}
        </div>
      ) : actions ? <div className="cpo-ask__actions">{actions}</div> : null}
    </section>
  );
}

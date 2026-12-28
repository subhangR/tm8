/**
 * ANSWERING ONE REQUEST: the rules that hold wherever a person does it, on the
 * page Needs you, in a session's banner and on Home. How it looks is the
 * surface's own.
 *
 * The answer is for the words that stood here when it was begun (`useRead`).
 * When they change meanwhile the surface shows both (`changed`), keeps the note,
 * and sends once the person says that they read them. When the request is settled
 * elsewhere (`gone`) the note stays on the screen: the words are the person's.
 * What is written is kept by request, so it is there again on any other surface.
 */
import { useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { getKind } from '../domain';
import { connectorAsks, tm8Asks } from '../domain/attention-kinds';
import { isActionable, shortHandle } from './attention-selectors';
import { useAttention } from './attention-store';
import { noteGoesTo } from './attention-subtitles';
import { useRead } from './use-read';

export interface AnswerOptions {
  request: AttentionRequest;
  /** What stands above it on the page. When that goes, this moves up under the finger that was on it. */
  above: string;
  /** It was settled elsewhere while the person was writing. The words stay until they put them away. */
  gone: boolean;
  onAnswered(): void;
}

/** tm8's own words can end with a command for the command line. The way there is a button here. */
const COMMAND = /:? tm8 (?:bridge|loop) [^"]*$/;

export function useAnswer({ request, above, gone, onAnswered }: AnswerOptions) {
  const api = useAttention();
  /* Kept while the person looks at something else, with the words it is for. And beyond the answer: Undo brings both back. */
  const [draft] = useState(() => api.drafts.get(request.id));
  /* The card may stand where one was just answered: a second press meant for that one is not for this. */
  const { begin, read, stands, send, end, changed: [changed] } = useRead(useMemo(() => [request], [request]),
    { cameByItself: true, begun: draft ? [draft.read] : null, place: `${above} ${gone}` });

  const nameOf = (id: EntityId) => {
    const name = api.nameOf(id);
    return { id, title: name?.title ?? shortHandle(id), kind: name?.kind, label: name ? getKind(name.kind).label : null };
  };
  const session = request.sourceWorkSessionId ? nameOf(request.sourceWorkSessionId) : null;
  const pinned = nameOf(request.entityId);
  const asks = tm8Asks(request.signal) ?? (session ? null : connectorAsks(pinned.kind, request.actionType));
  const acts = isActionable(request);
  const question = !asks && acts;
  const [note, setNote] = useState(draft?.note ?? '');
  const [opened, setOpened] = useState(note !== '');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  const write = (text: string) => {
    begin(true);
    setNote(text);
    setProblem(null);
    if (text) api.drafts.set(request.id, { note: text, read: read()[0] ?? request });
    else api.drafts.delete(request.id);
  };
  const cancel = () => {
    write('');
    setOpened(false);
    end();
  };
  const readAgain = () => {
    if (!stands()) return;
    end();
    if (note) api.drafts.set(request.id, { note, read: request });
    (field.current ?? box.current)?.focus();
  };
  const putAway = () => {
    if (!stands()) return;
    api.drafts.delete(request.id);
    onAnswered();
  };
  /* A note that is opened takes the keyboard. Two questions on one page do not fight for it. */
  const wasOpened = useRef(opened);
  useLayoutEffect(() => {
    if (opened !== wasOpened.current) (field.current ?? box.current)?.focus();
    wasOpened.current = opened;
  }, [opened]);

  const settle = async (said?: string) => {
    const [answered] = send();
    if (busy || !answered) return;
    setBusy(true);
    setProblem(null);
    const refused = await api.answer(answered, said, () => box.current !== null);
    setBusy(false);
    if (!refused) return onAnswered();
    setProblem(refused);
    /* A button that was off has lost the keyboard. */
    box.current?.focus();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (changed || gone || !stands()) return;
    if (note.trim()) return void settle(note.trim());
    setProblem(question ? 'Write an answer first, or resolve it without a note.' : 'Write the note first.');
    field.current?.focus();
  };

  return {
    api, nameOf, session, pinned,
    /** What tm8 asks by itself, and where that is answered. Null: a person or an agent asks. */
    asks, acts, question,
    /** The words of the request, without what belongs to the command line. */
    words: asks ? request.reason.replace(COMMAND, '.') : request.reason,
    box, field, note, write, cancel, busy, problem, changed,
    /** A note that is not asked for is written once the person wants to. */
    writing: question || opened || note !== '',
    openNote: () => setOpened(true),
    readAgain, putAway,
    /** Without a note, or with the one given. */
    settle: () => void settle(),
    /** Spread on the form: the first touch begins the answer, and submitting sends it. */
    form: {
      onSubmit: submit,
      onFocus: () => begin(),
      onPointerDown: () => begin(),
      onBlur: (event: { currentTarget: HTMLElement; relatedTarget: EventTarget | null }) => {
        // Touched and left without a word: the next touch begins anew.
        if (note === '' && !event.currentTarget.contains(event.relatedTarget as Node | null)) end();
      },
    },
  };
}

/** Where what is written here goes, said before it is written. */
export function goes(request: AttentionRequest, session: string, noun: string): string {
  if (noteGoesTo([request]).sessions.length > 0) return `goes to the ${session} that asked`;
  return `is posted on this ${noun}${request.sourceWorkSessionId ? `, because the ${session} that asked has ended` : ''}`;
}

/** WHAT WAS SAID, AND THE FIELD TO SAY SOMETHING: the same on the page of a task and beside a thing that was made. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { EntityId, MessageView } from '@tm8/contract';
import { past } from '../agents-board/agents';
import { Mic } from '../dictation';
import { Markdown } from '../kit';
import { absTime } from '../kit/time';
import { isSendKey, useEnterSends } from '../rich-input/enterSends';
import { Robot } from './Robot';
import { Long } from './parts';

export const Ago = ({ at, now }: { at: string; now: number }) => <time className="dk-quiet" dateTime={at} title={absTime(Date.parse(at))}>{past(Date.parse(at), now)}</time>;

export function Said({ message, mine, now, runsOn, flat, onOpen }: { message: MessageView; mine: boolean; now: number; /** The model of the session, when the one that works here wrote it: then it is the same robot as above. */ runsOn: string | null; /** Its answers stand below it, so they are not counted. */ flat?: boolean; onOpen(id: EntityId, kind?: string): void }) {
  const { body, attachments } = message.content;
  const author = message.createdBy;
  return (
    <li className="dk-said" data-mine={mine || undefined} data-testid="symphony-message">
      <p className="dk-said__who">{author.isAgent || author.kind === 'team_member' ? <Robot id={author.id} name={author.displayName} size={22} model={runsOn} /> : null}<strong>{mine ? 'You' : message.createdBy.displayName}</strong><Ago at={message.createdAt} now={now} />{message.replyCount > 0 && !flat ? <span className="dk-quiet">{message.replyCount === 1 ? '1 reply' : `${message.replyCount} replies`}</span> : null}</p>
      <Long text={body}><Markdown source={body} onOpenEntity={(id) => onOpen(id as EntityId)} /></Long>
      {attachments.length > 0 ? <p>{attachments.map((file) => <button key={file.fileEntityId} type="button" className="dk-link" onClick={() => onOpen(file.fileEntityId, 'file')}>{file.name}</button>)}</p> : null}
    </li>
  );
}

const unsent = new Map<string, string>();
/** `draft`: what the words belong to. They are kept under it until they are sent. */
export function Reply({ draft, placeholder, note, onSend }: { draft: string; placeholder: string; /** Above the field. */ note?: ReactNode; onSend(body: string): Promise<unknown> }) {
  const [words, setWords] = useState(() => unsent.get(draft) ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const sends = useEnterSends();
  useEffect(() => { if (words) unsent.set(draft, words); else unsent.delete(draft); }, [draft, words]);
  useEffect(() => { const box = field.current; if (box) { box.style.height = 'auto'; box.style.height = `${Math.min(box.scrollHeight, 200)}px`; } }, [words]);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    const body = words.trim();
    if (!body || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await onSend(body);
      setWords((now) => (now.trim() === body ? '' : now));
    } catch (error) { setProblem(String((error as { message?: string } | null)?.message ?? error)); } finally { setBusy(false); field.current?.focus(); }
  };
  return (
    <form className="dk-reply" onSubmit={(event) => void send(event)}>
      {problem ? <p className="dk-told" role="alert">{problem}</p> : null}
      {note ? <p className="dk-note">{note}</p> : null}
      <div className="dk-reply__row">
        <div className="dt-host dt-line">
          <textarea ref={field} rows={1} data-keeps-draft value={words} aria-label="Reply" placeholder={placeholder} enterKeyHint={sends ? 'send' : 'enter'}
            onChange={(event) => setWords(event.target.value)}
            onKeyDown={(event) => { if (isSendKey(event, sends)) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} data-testid="symphony-reply" />
          <Mic />
        </div>
        <button type="submit" className="dk-btn dk-btn--main" disabled={busy || !words.trim()}>Send</button>
      </div>
    </form>
  );
}

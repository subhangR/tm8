/** THE TEXT OF A MESSAGE, as it was written, under the line it is known by. A long one shows its beginning, and one press opens all of it in its place. */
import { useState } from 'react';
import type { TalkMessage } from '@tm8/contract';
import { Markdown } from '../../kit';
import { num } from '../number';
import { lineOf, textUnder } from './words';

/** How much of a long text stands before the button: up to an end of line near this many characters. */
const TASTE = 2_400;
const LONG = TASTE + 800;
function taste(text: string): string {
  const at = text.lastIndexOf('\n', TASTE);
  return text.slice(0, at > TASTE / 2 ? at : text.lastIndexOf(' ', TASTE)).trimEnd();
}

export function Text({ message }: { message: Pick<TalkMessage, 'summary' | 'text' | 'chars' | 'cut' | 'hidden'> }) {
  const { text, chars, cut, hidden } = message;
  const long = text.length > LONG; const words = textUnder(lineOf(message), text);
  const [open, setOpen] = useState(false);
  return (
    <div className="tk-text">
      {words && <Markdown source={long && !open ? taste(words) : words} className="tk-text__words" />}
      {long && <button type="button" className="pn-btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show only the beginning' : `Read all ${num(text.length)} characters`}</button>}
      {cut && (open || !long) && <p className="tk-note">tm8 kept the first {num(text.length)} of {num(chars)} characters.</p>}
      {hidden > 0 && <p className="tk-note">{hidden === 1 ? 'A login was' : `${num(hidden)} logins were`} taken out of this text.</p>}
    </div>
  );
}

/**
 * WHERE THE WORDS GO. They stand where the cursor was, and while the person speaks the last of them may still change. So the
 * place they take up is known, and only that place is written. Whatever else is in the field is the person's.
 */
export type Wrote = 'ok' | /** The person changed our words, so they are theirs now. What comes next stands behind them. */ 'theirs' | /** It was sent, or it is closed. */ 'gone' | 'full';

export interface Place {
  /** Takes the place of what this wrote before. */
  write(text: string): Wrote;
  close(): void;
}

/** A space before and after, where words would touch. */
export function spaced(before: string, text: string, after: string): string {
  if (!text) return '';
  const lead = before && !/[\s([{"'“‘«/@#-]$/.test(before) && !/^[\s.,!?;:…।)]/.test(text) ? ' ' : '';
  const trail = after && !/^[\s.,!?;:…।)\]}"'”’»]/.test(after) ? ' ' : '';
  return lead + text + trail;
}

const setValue = (area: HTMLTextAreaElement, value: string) => {
  /* React keeps its own note of the value on the element, and hears of a change only when it is written past that. */
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
  area.dispatchEvent(new Event('input', { bubbles: true }));
};

export function placeIn(area: HTMLTextAreaElement): Place {
  const focused = area.ownerDocument.activeElement === area;
  let seen = area.value;
  /* Words that are selected stay: the new ones come after them. A field nobody was in has its cursor nowhere. */
  let from = focused || area.selectionEnd > 0 ? area.selectionEnd : seen.length;
  let to = from;

  /** What the person did since the last time, seen from where the two texts begin and end to differ. */
  const follow = (): 'ok' | 'theirs' | 'gone' => {
    const now = area.value;
    if (now === seen) return 'ok';
    if (!now && seen) return 'gone';
    let head = 0;
    const least = Math.min(now.length, seen.length);
    while (head < least && now[head] === seen[head]) head += 1;
    let tail = 0;
    while (tail < least - head && now[now.length - 1 - tail] === seen[seen.length - 1 - tail]) tail += 1;
    const grew = now.length - seen.length;
    /* "a b" that became "a x b" may have got "x " or " x". The cursor stands behind what was typed, so it knows. */
    const typedAt = area.selectionEnd - grew;
    if (grew > 0 && typedAt >= 0 && now.slice(0, typedAt) === seen.slice(0, typedAt) && now.slice(typedAt + grew) === seen.slice(typedAt)) {
      head = typedAt;
      tail = seen.length - typedAt;
    }
    const changedTo = seen.length - tail;
    seen = now;
    if (head > to) return 'ok';
    if (changedTo <= from && (to > from || head <= from)) { from += grew; to += grew; return 'ok'; }
    from = to = Math.max(0, Math.min(now.length, Math.max(to + grew, now.length - tail)));
    return 'theirs';
  };

  return {
    write(text) {
      if (!area.isConnected || area.disabled || area.readOnly) return 'gone';
      const did = follow();
      if (did !== 'ok') return did;
      const before = seen.slice(0, from);
      const after = seen.slice(to);
      const put = spaced(before, text, after);
      if (put === seen.slice(from, to)) return 'ok';
      const next = before + put + after;
      if (area.maxLength >= 0 && next.length > area.maxLength) return 'full';
      const inIt = area.ownerDocument.activeElement === area;
      const end = from + put.length;
      /* Right in front of our words is the person's place, once there are words. */
      const moved = (at: number) => (at < from || (at === from && to > from) ? at : at > to ? at + next.length - seen.length : end);
      const [start, stop, atEnd] = [moved(area.selectionStart), moved(area.selectionEnd), area.scrollHeight - area.scrollTop - area.clientHeight < 4];
      to = end;
      seen = next;
      setValue(area, next);
      /* In Safari this also moves the focus, and on a phone that opens the keyboard. */
      if (inIt) area.setSelectionRange(start, stop);
      if (atEnd) area.scrollTop = area.scrollHeight;
      return 'ok';
    },
    close() { /* Nothing was attached. */ },
  };
}

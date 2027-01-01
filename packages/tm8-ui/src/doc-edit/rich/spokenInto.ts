import type { Editor } from '@tiptap/react';
import type { Transaction } from '@tiptap/pm/state';
import { spaced, type Place } from '../../dictation';

/** Where spoken words go in a document: the same rules as in a plain field, with positions that the editor moves along. */
export function spokenInto(editor: Editor): Place {
  const { selection, doc } = editor.state;
  let from = editor.isFocused || selection.to > 1 ? selection.to : Math.max(1, doc.content.size - 1);
  let to = from;
  let put = '';
  let ours = false;
  let theirs = false;
  const follow = ({ transaction }: { transaction: Transaction }) => {
    if (!transaction.docChanged || ours) return;
    const behind = transaction.mapping.map(to, 1);
    const end = transaction.mapping.map(to, -1);
    from = Math.min(transaction.mapping.map(from, put ? 1 : -1), end);
    to = end;
    /* Written right behind our words, or in them: what comes next stands after that. */
    if (behind !== end || editor.state.doc.textBetween(from, to, '\n') !== put) { theirs ||= put !== ''; from = to = behind; put = ''; }
  };
  editor.on('transaction', follow);
  return {
    write(text) {
      if (editor.isDestroyed || !editor.isEditable) return 'gone';
      if (theirs) { theirs = false; return 'theirs'; }
      const { doc: now } = editor.state;
      const at = now.resolve(from);
      const end = now.resolve(to);
      const next = spaced(at.parent.textBetween(0, at.parentOffset, undefined, ' '), text, end.parent.textBetween(end.parentOffset, end.parent.content.size, undefined, ' '));
      if (next === put) return 'ok';
      const change = next ? editor.state.tr.insertText(next, from, to) : editor.state.tr.delete(from, to);
      ours = true;
      try { editor.view.dispatch(editor.isFocused ? change.scrollIntoView() : change); } finally { ours = false; }
      to = from + next.length;
      put = next;
      return 'ok';
    },
    close() { editor.off('transaction', follow); },
  };
}

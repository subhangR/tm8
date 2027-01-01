/** One thing, whole, over the page: a doc, an artifact, a form, the task's own details, or the session with its terminal. */
import { useEffect, useRef, useState } from 'react';
import { labelOf } from './parts';
import { Sheet, type SheetProps } from './Sheet';

export function EntityDialog({ onTab, ...sheet }: SheetProps & { onTab: NonNullable<SheetProps['onTab']> }) {
  const { opened, onClose } = sheet;
  const box = useRef<HTMLDivElement>(null);
  const [talk, setTalk] = useState(false);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => before?.focus?.();
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A terminal and a field keep their Escape, and so does whatever stands open over the dialog.
      if (event.key !== 'Escape' || event.defaultPrevented || (event.target as Element | null)?.closest?.('.xterm, textarea, input, [contenteditable="true"]')) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="dk-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={box} className="dk-dialog" role="dialog" aria-modal="true" aria-label={labelOf(opened.kind)} tabIndex={-1} data-testid="symphony-dialog" data-kind={opened.kind} data-talk={talk || undefined}>
        <Sheet key={opened.id} {...sheet} onTab={onTab} onTalk={setTalk} />
      </div>
    </div>
  );
}

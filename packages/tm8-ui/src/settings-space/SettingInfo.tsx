import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './setting-info.css';

/** Additional context for a setting. A click pins the explanation on touch devices. */
export function SettingInfo({ label, children, id, testId }: {
  label: string; children: ReactNode; id?: string; testId?: string;
}) {
  const uid = useId();
  const tipId = id ?? uid;
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  function dismiss() { pinned.current = false; setOpen(false); }

  useLayoutEffect(() => {
    const box = tip.current;
    const anchor = trigger.current;
    if (!open || !box || !anchor) return;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const { width, height } = box.getBoundingClientRect();
      const x = Math.min(window.innerWidth - width - 12, Math.max(12, rect.left + rect.width / 2 - width / 2));
      const y = rect.bottom + height + 16 < window.innerHeight ? rect.bottom + 6 : Math.max(8, rect.top - height - 6);
      box.style.left = x + 'px';
      box.style.top = y + 'px';
    };
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', dismiss, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!trigger.current?.contains(event.target as Node)) dismiss();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') { event.stopPropagation(); dismiss(); }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  const explanation = (
    <span ref={tip} id={tipId} role="tooltip" className="setting-info-tip" hidden={!open} data-testid={testId}>
      {children}
    </span>
  );
  return (
    <>
      <button type="button" className="setting-info" ref={trigger} aria-label={label}
        aria-describedby={tipId} aria-expanded={open}
        onPointerEnter={e => { if (e.pointerType !== 'touch') setOpen(true); }}
        onPointerLeave={() => { if (!pinned.current) dismiss(); }}
        onFocus={() => setOpen(true)} onBlur={dismiss}
        onClick={() => { if (pinned.current) dismiss(); else { pinned.current = true; setOpen(true); } }}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
          <circle cx="10" cy="10" r="8" /><path strokeLinecap="round" d="M10 9v5M10 5.9v.2" />
        </svg>
      </button>
      {open ? createPortal(explanation, document.body) : explanation}
    </>
  );
}

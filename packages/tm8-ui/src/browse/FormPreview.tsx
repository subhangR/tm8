import { useEffect, useRef, useState } from 'react';

/** Redacted wire view only. Exact bindings and browser handles never enter this component. */
export interface FormPreviewData {
  previewId: string; merchantOrigin: string; actionSummary: string; expiresAt: string;
  fields: { fieldRef: string; label: string; displayValue: string; redacted: boolean }[];
  total: { minorUnits: string; currency: string; exponent: number } | null;
  mismatches: { code: string; fieldRef: string | null; expected: string; actual: string }[];
}
export function formatExactTotal(total: NonNullable<FormPreviewData['total']>): string {
  if (!/^(0|[1-9][0-9]{0,23})$/.test(total.minorUnits) || !/^[A-Z]{3}$/.test(total.currency)
    || !Number.isInteger(total.exponent) || total.exponent < 0 || total.exponent > 4) return 'Unavailable';
  const digits = total.minorUnits.padStart(total.exponent + 1, '0');
  return `${total.currency} ${total.exponent ? `${digits.slice(0, -total.exponent)}.${digits.slice(-total.exponent)}` : digits}`;
}
/** This button requests B2 review; the component neither approves nor submits a form. */
export function FormPreview({ preview, onRequestApproval, onCancel, now = Date.now }: {
  preview: FormPreviewData; onRequestApproval: (previewId: string) => Promise<void>;
  onCancel: () => void; now?: () => number;
}) {
  const [clock, setClock] = useState(now);
  const [pending, setPending] = useState(false);
  const [requested, setRequested] = useState(false);
  const [failed, setFailed] = useState(false);
  const activePreview = useRef(preview.previewId);
  activePreview.current = preview.previewId;
  const requestFor = useRef<string | null>(null);
  useEffect(() => {
    requestFor.current = null;
    setPending(false); setRequested(false); setFailed(false); setClock(now());
    const timer = setInterval(() => setClock(now()), 1000);
    return () => clearInterval(timer);
  }, [preview.previewId, now]);
  const split = preview.actionSummary.indexOf(' ');
  const method = preview.actionSummary.slice(0, split);
  const action = preview.actionSummary.slice(split + 1);
  const expired = !Number.isFinite(Date.parse(preview.expiresAt)) || clock >= Date.parse(preview.expiresAt);
  const blocked = expired || preview.mismatches.length > 0 || pending || requested;
  return <section aria-label="Review details">
    <h2>Review details</h2>
    <dl>
      <dt>Destination</dt><dd>{preview.merchantOrigin}</dd>
      <dt>Action</dt><dd>{action}</dd>
      <dt>Method</dt><dd>{method}</dd>
      {preview.fields.map(field => <div key={field.fieldRef}>
        <dt>{field.label}{field.redacted ? ' (Masked)' : ''}</dt>
        <dd>{field.redacted ? '[masked]' : field.displayValue}</dd>
      </div>)}
      <dt>Exact total</dt><dd>{preview.total ? formatExactTotal(preview.total) : 'Unavailable'}</dd>
    </dl>
    {expired && <p role="status">This preview has expired.</p>}
    {!!preview.mismatches.length && <p role="alert">Details changed. Review a fresh preview.</p>}
    {failed && <p role="alert">Approval review could not be requested.</p>}
    {requested && <p role="status">Approval review requested.</p>}
    <button type="button" disabled={blocked} onClick={async () => {
      // Check the clock again: timer rendering is not an authorization boundary.
      if (now() >= Date.parse(preview.expiresAt) || blocked || requestFor.current === preview.previewId) return;
      const previewId = preview.previewId;
      requestFor.current = previewId;
      setPending(true); setFailed(false);
      try { await onRequestApproval(previewId); if (activePreview.current === previewId) setRequested(true); }
      catch { if (activePreview.current === previewId) { setFailed(true); requestFor.current = null; } }
      finally { if (activePreview.current === previewId) setPending(false); }
    }}>Approve these details</button>
    <button type="button" onClick={onCancel}>Cancel</button>
  </section>;
}

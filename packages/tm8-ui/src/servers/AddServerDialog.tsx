import { useEffect, useState, type FormEvent, type MouseEvent } from 'react';
import { Button, Notice } from '../kit';
import type { AddServerInput } from './server-registry';

export interface AddServerDialogProps {
  open: boolean;
  onDismiss(): void;
  onAdd(input: AddServerInput): Promise<unknown>;
}

interface Refusal {
  title: string;
  why: string;
}

/** Why the server did not take it, in its own words where it gave some. */
function saidBy(cause: unknown): string {
  if (cause instanceof TypeError) return 'It did not answer. Try again in a moment.';
  const words = cause instanceof Error ? cause.message : String(cause);
  const code = /^tm8 returned HTTP (\d+)$/.exec(words)?.[1];
  return code ? `The server gave no reason. It answered with the number ${code}.` : words;
}

/**
 * ADD A SERVER, the one window behind the menu of the space and behind Search. It keeps an address and a name; nobody is
 * signed in by it.
 */
export function AddServerDialog({ open, onDismiss, onAdd }: AddServerDialogProps) {
  const [baseUrl, setBaseUrl] = useState('http://127.0.0.1:4730');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) onDismiss();
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open, onDismiss, submitting]);

  if (!open) return null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setRefusal(null);
    if (!/^[a-z][a-z0-9-]{0,62}$/.test(name.trim().toLowerCase())) {
      setRefusal({ title: 'This name does not work', why: 'It starts with a letter and has only letters, numbers and hyphens, at most 63 of them.' });
      return;
    }
    let normalizedUrl: string;
    try {
      const parsed = new URL(baseUrl.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error();
      if (parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password) throw new Error();
      normalizedUrl = parsed.origin;
    } catch {
      setRefusal({ title: 'This address does not work', why: 'It is only the start of a link, such as https://tm8.example.com, with nothing after it.' });
      return;
    }
    setSubmitting(true);
    try {
      await onAdd({ name: name.trim().toLowerCase(), baseUrl: normalizedUrl, username: username.trim() || undefined });
      onDismiss();
    } catch (cause) {
      setRefusal({ title: 'The server was not added', why: saidBy(cause) });
    } finally {
      setSubmitting(false);
    }
  };

  const busy = submitting ? 'It is being added' : null;
  const stop = (event: MouseEvent) => event.stopPropagation();
  return (
    <div className="server-dialog__backdrop" role="presentation" onMouseDown={() => !submitting && onDismiss()}>
      <form className="server-dialog" role="dialog" aria-modal="true" aria-labelledby="add-server-title" onSubmit={submit} onMouseDown={stop}>
        <div>
          <h2 id="add-server-title">Add a server</h2>
          <p className="server-dialog__says">Another tm8 server. It opens as soon as it is added, and stands in the menu of the space from then on.</p>
        </div>
        <label className="server-dialog__field">
          <span>Address</span>
          <input autoFocus inputMode="url" value={baseUrl} onFocus={(event) => event.target.select()} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://tm8.example.com" />
        </label>
        <label className="server-dialog__field">
          <span>Name</span>
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="my-server" />
        </label>
        <label className="server-dialog__field">
          <span>User name, if you like</span>
          <input value={username} onChange={(event) => setUsername(event.target.value)} aria-describedby="add-server-note" />
        </label>
        <p className="server-dialog__says" id="add-server-note">It is only shown beside the server’s name. You sign in on that server itself.</p>
        {refusal ? <Notice title={refusal.title}>{refusal.why}</Notice> : null}
        <div className="server-dialog__actions">
          <Button look="quiet" refused={busy} onClick={onDismiss}>Cancel</Button>
          <Button look="primary" type="submit" refused={busy}>{submitting ? 'Adding' : 'Add'}</Button>
        </div>
      </form>
    </div>
  );
}

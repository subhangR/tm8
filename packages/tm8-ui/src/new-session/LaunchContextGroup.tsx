/**
 * WHAT THE AGENT GETS TO READ, as one list inside a group: the rows of this
 * launch with a tick, each with where it came from, and a field that finds
 * more. A default that is unticked stays in the list, one tick away. Skills
 * and "Memories and files" are the same list over different kinds.
 */
import { useEffect, useRef, useState } from 'react';

import type { LaunchContextRow } from '../domain/launch-selection';
import { STRIP_KIND, type StripGroup, type StripKind, type StripRow } from './launch-strip';

/** Something the field may offer. */
export interface LaunchCandidate {
  row: LaunchContextRow;
  kind: StripKind;
  inLaunch: boolean;
}

export interface LaunchUploadChip {
  key: string;
  name: string;
  status: 'uploading' | 'failed';
  error?: string;
}

const SHOWN = 30;

export interface LaunchContextGroupProps {
  id: string;
  kinds: readonly StripKind[];
  strip: readonly StripGroup[];
  /** Undefined: nothing was read into this client, which is not the same as nothing there. */
  candidates: readonly LaunchCandidate[] | undefined;
  /** Why nothing can be changed; null when it can. */
  refusal: string | null;
  loading: boolean;
  placeholder: string;
  empty: string;
  onTick(row: StripRow): void;
  onAdd(rows: readonly LaunchContextRow[]): string | null;
  /** The list is on screen: a host may read its pool in now. */
  onOpen?: (() => void) | undefined;
  uploads?: {
    items: readonly LaunchUploadChip[];
    onFiles?: ((files: readonly File[]) => void) | undefined;
    onRetry(key: string): void;
    onRemove(key: string): void;
  };
}

export function LaunchContextGroup(props: LaunchContextGroupProps) {
  const { id, kinds, strip, candidates, refusal, loading, placeholder, empty, onTick, onAdd, onOpen, uploads } = props;
  const [query, setQuery] = useState('');
  const [finding, setFinding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const files = useRef<HTMLInputElement | null>(null);
  const opened = useRef(onOpen);
  useEffect(() => { opened.current?.(); }, []);

  const groups = strip.filter((g) => kinds.includes(g.def.kind));
  const rows = groups.flatMap((g) => g.rows.map((row) => ({ row, kind: g.def.kind })));
  const here = new Set<string>(rows.map(({ row }) => row.id));
  const needle = query.trim().toLowerCase();
  const found = (candidates ?? []).filter((c) => kinds.includes(c.kind) && !c.inLaunch && !here.has(c.row.id) && (!needle || c.row.title.toLowerCase().includes(needle)));

  return (
    <div data-testid={`lcd-context-${id}`}>
      {refusal ? <p className="lcd-p lcd-p--warn" role="status" data-testid={`lcd-context-${id}-refusal`}>{refusal}</p> : null}
      {rows.map(({ row, kind }) => (
        <label key={row.id} className="lcd-r" data-testid={`lcd3-row-${row.id}`} title={row.jevWhy ? `Jev: ${row.jevWhy}` : undefined}>
          <input type="checkbox" checked={row.ticked} disabled={Boolean(refusal)} onChange={() => onTick(row)} />
          <span className="lcd-r__n">{row.title}</span>
          <span className="lcd-r__s">{kinds.length > 1 ? `${STRIP_KIND[kind].one}, ` : ''}<Source row={row} /></span>
        </label>
      ))}
      {(uploads?.items ?? []).map((u) => (
        <div key={u.key} className="lcd-r" data-status={u.status} data-testid={`lcd3-upload-${u.key}`}>
          <span className="lcd-r__n">{u.name}{u.error ? <small className="lcd-p--warn">{u.error}</small> : null}</span>
          <span className="lcd-r__s">{u.status === 'uploading' ? 'Uploading…' : 'Failed'}</span>
          {u.status === 'failed' ? <button type="button" className="lcd-link" data-testid={`lcd3-upload-retry-${u.key}`} onClick={() => uploads!.onRetry(u.key)}>Try again</button> : null}
          <button type="button" className="lcd-link" data-testid={`lcd3-upload-remove-${u.key}`} onClick={() => uploads!.onRemove(u.key)}>Remove</button>
        </div>
      ))}
      {rows.length === 0 && !uploads?.items.length ? <p className="lcd-p">{loading ? 'Reading…' : empty}</p> : null}
      <div className="lcd-find" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFinding(false); }}>
        <input type="text" className="lcd-in" placeholder={placeholder} aria-label={placeholder} value={query} disabled={Boolean(refusal)}
          data-testid={`lcd-context-${id}-find`} onFocus={() => setFinding(true)} onChange={(event) => { setQuery(event.target.value); setFinding(true); }} />
        {finding || needle ? (
          <div className="lcd-found" data-testid={`lcd-context-${id}-found`}>
            {candidates === undefined ? <p className="lcd-p" role="status">Nothing has been read here yet, so nothing can be offered.</p>
              : found.length === 0 ? <p className="lcd-p">{needle ? `Nothing matches “${query.trim()}”.` : 'Nothing else in this space.'}</p>
                : found.slice(0, SHOWN).map((c) => (
                  <button key={c.row.id} type="button" className="lcd-add" data-testid={`lcd-context-${id}-add-${c.row.id}`}
                    onClick={() => { const said = onAdd([c.row]); setNotice(said); if (!said) setQuery(''); }}>
                    <span className="lcd-r__n">{c.row.title}</span>
                    {kinds.length > 1 ? <span className="lcd-r__s">{STRIP_KIND[c.kind].one}</span> : null}
                  </button>
                ))}
            {found.length > SHOWN ? <p className="lcd-p">{found.length - SHOWN} more. Type to narrow it down.</p> : null}
          </div>
        ) : null}
      </div>
      {notice ? <p className="lcd-p lcd-p--warn" role="status">{notice}</p> : null}
      {uploads ? (
        <p className="lcd-p">
          {uploads.onFiles ? (
            <>
              <button type="button" className="lcd-link" data-testid="lcd3-attach-files" onClick={() => files.current?.click()}>Upload from this computer</button>, or drop files anywhere on this dialog.
              <input ref={files} type="file" multiple hidden data-testid="lcd3-file-input" onChange={(event) => {
                const list = event.target.files;
                if (list?.length) uploads.onFiles!([...list]);
                event.target.value = '';
              }} />
            </>
          ) : <span data-testid="lcd3-no-upload">Files cannot be uploaded from here.</span>}
        </p>
      ) : null}
    </div>
  );
}

function Source({ row }: { row: StripRow }) {
  if (row.jev === 'picked') return <span className="lcd-jev">suggested by Jev</span>;
  if (row.jev === 'left-out') return <span className="lcd-jev">left out by Jev</span>;
  return <>{row.source === 'added' ? 'added by you' : row.via ?? 'by default'}</>;
}

/** "2 files, 1 memory" of what is ticked. */
export function contextWords(strip: readonly StripGroup[], kinds: readonly StripKind[], uploading = 0): string {
  const parts = strip.filter((g) => kinds.includes(g.def.kind) && g.yours + g.jev > 0)
    .map((g) => `${String(g.yours + g.jev)} ${g.yours + g.jev === 1 ? g.def.one : g.def.many}`);
  if (uploading > 0) parts.push(`${String(uploading)} uploading`);
  return parts.length ? parts.join(', ') : 'None';
}

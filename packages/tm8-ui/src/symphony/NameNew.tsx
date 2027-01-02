/** The title of something new, typed in the place where it will stand. Enter makes it. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { EntityId, SpaceId } from '@tm8/contract';
import { createdIdOf, newEntityInput } from '../authoring';
import { getKind } from '../domain';
import { titleNormalizerFor } from '../domain/title-grammar';
import type { GateData } from '../views/useGateData';

export interface NameNewProps {
  data: Pick<GateData, 'seam' | 'spaceId' | 'reconcileCommand'>;
  spaceId: SpaceId;
  under: EntityId | null;
  kind: Parameters<typeof newEntityInput>[1];
  /** How deep it stands in the tree of the bar. */
  depth?: number | undefined;
  /** It is always there, and the cursor goes in with each new number. Zero: nobody asked for it yet. */
  stays?: number | undefined;
  /** Null: the server did not say which one it is. */
  onMade(id: EntityId | null, title: string): void;
  /** It was left empty. */
  onLeft?: (() => void) | undefined;
}

export function NameNew({ data, spaceId, under, kind, depth, stays, onMade, onLeft }: NameNewProps) {
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  /* The name of a room is a short word, as that of a channel is. */
  const spelled = titleNormalizerFor(getKind(kind));
  useEffect(() => { if (stays === 0) return; field.current?.focus(); field.current?.scrollIntoView?.({ block: 'nearest' }); }, [stays]);
  const make = async (event: FormEvent) => {
    event.preventDefault();
    const called = title.trim();
    if (!called || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const made = await data.seam.commands.createEntity(newEntityInput(spaceId, kind, called, under));
      if (spaceId === data.spaceId) data.reconcileCommand(made);
      setTitle('');
      onLeft?.();
      onMade(createdIdOf(made) as EntityId | null, called);
    } catch (error) { setProblem(String((error as { message?: string } | null)?.message ?? error)); } finally { setBusy(false); }
  };
  const thing = `${under ? 'sub-' : ''}${kind === 'task' ? 'task' : getKind(kind).label.toLowerCase()}`;
  const what = stays === undefined ? `Title of the ${thing}` : `New ${thing}`;
  return (
    <form className="dk-name" data-stays={stays === undefined ? undefined : ''} style={depth === undefined ? undefined : { paddingInlineStart: `calc(${Math.min(depth, 8)} * var(--dk-step) + 22px)` }} onSubmit={(event) => void make(event)} data-testid={stays === undefined ? 'symphony-name' : 'symphony-new-here'}>
      <input ref={field} value={title} readOnly={busy} maxLength={240} enterKeyHint="go" aria-label={what} placeholder={what}
        onChange={(event) => setTitle(spelled(event.target.value))}
        onBlur={() => { if (!title.trim() && !busy) onLeft?.(); }}
        onKeyDown={(event) => { if (event.key !== 'Escape') return; event.preventDefault(); event.stopPropagation(); setTitle(''); setProblem(null); if (stays !== undefined) field.current?.blur(); onLeft?.(); }} />
      {problem ? <p className="dk-told" role="alert">{problem}</p> : null}
    </form>
  );
}

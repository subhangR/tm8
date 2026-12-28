/**
 * A LIST STANDS OPEN, AND NOTHING FROM IT DOES: Chats, Tasks or Docs has just been pressed on the bar. Whoever comes here
 * wants to begin something or to go on with what was touched last, so that is what stands here: for the chats the box of a
 * new one, for every other type the press that makes one, and under it the last ones touched, whichever group of the list
 * beside it they are in.
 */
import { useId } from 'react';
import { CHATS_ROOT_LIST_KIND, getKind, typeWords, WORDS } from '../../domain';
import { NewChat, Touched, useTouched } from '../../home';
import { Button, EmptyState, ListHeading } from '../../kit';
import { getKindAdapter } from '../adapters/registry';
import type { KindId } from '../runtime/types';
import { useShellFrame } from './context';

const LAST = 5;

export function NothingOpen() {
  const { currentKind } = useShellFrame();
  return (
    <div className="fr-nothing" data-testid="nothing-open">
      {currentKind ? <Begin key={currentKind} type={currentKind} /> : <EmptyState>Nothing is open.</EmptyState>}
    </div>
  );
}

function Begin({ type }: { type: string }) {
  const { gate, openEntity, createKind } = useShellFrame();
  const id = useId();
  const words = typeWords(getKind(type));
  const { rows, loading } = useTouched(gate.data, type, LAST);
  const open = (entry: string) => openEntity(type, entry);
  return (
    <div className="fr-nothing__col">
      {type === CHATS_ROOT_LIST_KIND ? <NewChat data={gate.data} onStarted={open} />
        : getKindAdapter(type as KindId).creatable === true
          ? <Button look="primary" className="fr-nothing__new" onClick={() => createKind(type)}>{`${WORDS.new} ${words.one.toLowerCase()}`}</Button> : null}
      {rows.length > 0 ? (
        <section aria-labelledby={id}>
          <ListHeading id={id}>Touched last</ListHeading>
          <Touched rows={rows} name={words.many} data={gate.data} onOpen={open} testId="touched-last" />
        </section>
      ) : loading ? null : <EmptyState>{`There is no ${words.one.toLowerCase()} yet.`}</EmptyState>}
    </div>
  );
}

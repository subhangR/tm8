/**
 * THE LOGIN A CHAT RUNS ON: a row of the "This chat" menu, or the list on its own
 * when an answer above the box leads straight to it ("Use another login").
 */
import { useEffect, useRef, useState } from 'react';
import type { ChatCredentialSelection, EntityId, SpaceId } from '@tm8/contract';
import { WORDS } from '../domain/words';
import { Button } from '../kit';
import type { ChatHomePort } from './types';
import { ChoiceList, PickRow, type MenuChoice } from './composer/MenuRows';
import { CHAT_WORDS, LOGIN_WORDS } from './words';

export function credentialValue(selection: ChatCredentialSelection): string {
  return selection.credentialId ? `space:${selection.credentialId}` : selection.source;
}
export function credentialSelection(value: string): ChatCredentialSelection {
  return value.startsWith('space:')
    ? { source: 'space', credentialId: value.slice(6) as EntityId }
    : { source: value as ChatCredentialSelection['source'] };
}

export function ChatCredentialPicker({
  port, spaceId, model, value, onChange, disabledReason = null, backendKeyOnly, look = 'row', onAddLogin, onPicked,
}: {
  port: ChatHomePort;
  spaceId: SpaceId | string;
  model?: string;
  value: ChatCredentialSelection;
  onChange: (selection: ChatCredentialSelection) => void;
  /** The login cannot be changed now, and why. */
  disabledReason?: string | null;
  /** This model runs on a person's own login only. */
  backendKeyOnly: boolean;
  look?: 'row' | 'list';
  onAddLogin?: (() => void) | undefined;
  /** After a pick from the list on its own: the menu has done its work. */
  onPicked?: () => void;
}) {
  const portRef = useRef(port); portRef.current = port;
  const [credentials, setCredentials] = useState<readonly { id: string; label: string }[]>([]);
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    let live = true;
    setCredentials([]);
    setUnread(false);
    if (backendKeyOnly) return;
    const load = () => {
      void portRef.current.credentialOptions?.(spaceId, model).then(
        rows => { if (live) { setCredentials(rows); setUnread(false); } },
        () => { if (live) setUnread(true); },
      );
    };
    load();
    // Somebody who came back from adding a login finds it here.
    window.addEventListener('focus', load);
    return () => { live = false; window.removeEventListener('focus', load); };
  }, [spaceId, model, backendKeyOnly]);

  const choices: MenuChoice[] = [];
  const offer = (id: string, words: { word: string; means: string }) => choices.push({ id, label: words.word, hint: words.means });
  offer('auto', backendKeyOnly ? LOGIN_WORDS.onlyYours : LOGIN_WORDS.auto);
  offer('member', LOGIN_WORDS.member);
  if (!backendKeyOnly) {
    offer('space', LOGIN_WORDS.space);
    offer('node', LOGIN_WORDS.node);
    for (const row of credentials) choices.push({ id: `space:${row.id}`, label: row.label });
  }
  // What the chat runs on stays in the list, also when it is no longer offered.
  const now = credentialValue(value);
  if (!choices.some(choice => choice.id === now)) {
    choices.push({ id: now, label: LOGIN_WORDS.gone.word, disabledReason: LOGIN_WORDS.gone.means });
  }

  const pick = (next: string) => { onChange(credentialSelection(next)); onPicked?.(); };
  if (look === 'row') {
    return <PickRow label={WORDS.login} testId="tch-credentials" choices={choices} value={now} onPick={pick} disabledReason={disabledReason} />;
  }
  return (
    <>
      {disabledReason ? <p className="tch-menu__note">{disabledReason}</p>
        : <ChoiceList label={WORDS.login} testId="tch-credentials" choices={choices} value={now} onPick={pick} focus />}
      {unread ? <p className="tch-menu__note" role="status">{LOGIN_WORDS.unread}</p> : null}
      {onAddLogin ? <div className="tch-menu__foot"><Button onClick={onAddLogin}>{CHAT_WORDS.addLogin}</Button></div> : null}
    </>
  );
}

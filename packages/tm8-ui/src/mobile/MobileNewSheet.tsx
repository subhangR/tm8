import { useState } from 'react';
import type { EntityKind } from '@tm8/contract';
import { AGENT_TYPE, CHATS_ROOT_LIST_KIND, getKind, KindIcon, PHONE_NEW_TYPES, typeWords, WORDS } from '../domain';
import { Notice, Row, Rows } from '../kit';
import { MobileSheet } from './MobileSheet';

export interface MobileNewSheetProps {
  /** Absent where the shell has no way to the page that starts one. */
  onStartAgent?: (() => void) | undefined;
  onNewChat(): void;
  /** Makes an entry of this type under a name to write over, and opens it. Fails with what the server said. */
  onMake(type: EntityKind): Promise<void>;
  onDismiss(): void;
}

const named = (type: EntityKind) => typeWords(getKind(type)).one.toLowerCase();

/** NEW on the phone: what is made every day. An entry of any other type is made in its list, by the button there. */
export function MobileNewSheet({ onStartAgent, onNewChat, onMake, onDismiss }: MobileNewSheetProps) {
  const [making, setMaking] = useState<EntityKind | null>(null);
  const [failed, setFailed] = useState<{ type: EntityKind; said: string } | null>(null);
  const make = (type: EntityKind) => {
    /* One press, one entry: a second one while the first is on its way would leave one that nobody asked for. */
    if (making) return;
    setMaking(type);
    setFailed(null);
    onMake(type).catch((error: unknown) => {
      setMaking(null);
      setFailed({ type, said: (error as { message?: string } | null)?.message ?? String(error) });
    });
  };
  return (
    <MobileSheet title={WORDS.new} size="content" onDismiss={onDismiss}>
      <div className="mobile-new-rows">
        {failed ? (
          <Notice title={`The ${named(failed.type)} was not made`} actions={[{ label: WORDS.tryAgain, run: () => make(failed.type) }]}>
            {`The server said: ${failed.said}`}
          </Notice>
        ) : null}
        <Rows label={WORDS.new}>
          {onStartAgent ? <Row lead={<KindIcon kind={AGENT_TYPE} size={20} />} title={WORDS.startAgent} onOpen={onStartAgent} testId="mobile-new-agent" /> : null}
          <Row lead={<KindIcon kind={CHATS_ROOT_LIST_KIND} size={20} />} title="New chat" onOpen={onNewChat} testId="mobile-new-chat" />
          {PHONE_NEW_TYPES.map((type) => (
            <Row
              key={type}
              lead={<KindIcon kind={type} size={20} />}
              title={`New ${named(type)}`}
              {...(making === type ? { aside: 'Making it' } : {})}
              onOpen={() => make(type)}
              testId={`mobile-new-${type}`}
            />
          ))}
        </Rows>
      </div>
    </MobileSheet>
  );
}

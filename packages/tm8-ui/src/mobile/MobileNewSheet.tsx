import { AGENT_TYPE, CHATS_ROOT_LIST_KIND, KindIcon, WORDS } from '../domain';
import { Row, Rows } from '../kit';
import { MobileSheet } from './MobileSheet';

export interface MobileNewSheetProps {
  /** Absent where the shell has no way to the page that starts one. */
  onStartAgent?: (() => void) | undefined;
  onNewChat(): void;
  onDismiss(): void;
}

/** NEW on the phone: an agent or a chat. An entry of a type is made in its list, by the button there. */
export function MobileNewSheet({ onStartAgent, onNewChat, onDismiss }: MobileNewSheetProps) {
  return (
    <MobileSheet title={WORDS.new} size="content" onDismiss={onDismiss}>
      <div className="mobile-new-rows">
        <Rows label={WORDS.new}>
          {onStartAgent ? <Row lead={<KindIcon kind={AGENT_TYPE} size={20} />} title={WORDS.startAgent} onOpen={onStartAgent} testId="mobile-new-agent" /> : null}
          <Row lead={<KindIcon kind={CHATS_ROOT_LIST_KIND} size={20} />} title="New chat" onOpen={onNewChat} testId="mobile-new-chat" />
        </Rows>
      </div>
    </MobileSheet>
  );
}

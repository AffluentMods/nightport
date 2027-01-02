import { isBroadcastActive, type BroadcastSnapshot } from '../../../electron/shared/broadcast';
import { Button, Icon } from '../../ui';
import { toldWords } from './told';
import './tell.css';

/** One line on the other pages: how far a message told to several chats is, and the way to its page. */
export function TellStrip({
  snapshot,
  onOpen,
  onDismiss,
}: {
  snapshot: BroadcastSnapshot;
  onOpen(): void;
  onDismiss(): void;
}) {
  return (
    <aside className="tell-strip" aria-label="Your message to several chats" data-testid="broadcast-strip">
      <Icon name="send" size={15} />
      <span>Your message to several chats: {toldWords(snapshot)}</span>
      <Button size="sm" onClick={onOpen} testId="broadcast-open">
        Open
      </Button>
      {!isBroadcastActive(snapshot) && (
        <Button kind="quiet" size="sm" onClick={onDismiss} testId="broadcast-strip-dismiss">
          Dismiss
        </Button>
      )}
    </aside>
  );
}

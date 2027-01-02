// "The phone does not connect": what Nightport can see by itself, and the two things only I can.
import type { LinkStatus } from '../../../electron/shared/types';
import { useRedactor } from '../../recording';
import { Button, Card, Dialog, StateMark } from '../../ui';
import { Setting } from '../parts';

export function PairHelpDialog({
  status,
  onAgain,
  onClose,
}: {
  status: LinkStatus;
  /** A new code. */
  onAgain(): void;
  onClose(): void;
}) {
  const r = useRedactor();
  const windows = /win/i.test(navigator.platform);
  const ready = status.enabled && status.listening;
  return (
    <Dialog
      title="The phone does not connect"
      subtitle="Nightport checked this computer. The rest is for you to look at."
      onClose={onClose}
      testId="pair-help"
      footer={
        <>
          <Button kind="quiet" onClick={onClose}>
            Close
          </Button>
          <Button kind="main" onClick={onAgain} testId="pair-help-again">
            Try again
          </Button>
        </>
      }
    >
      <Card>
        <Setting
          leading={<StateMark state={ready ? 'finished' : 'failed'} glyphOnly />}
          title={ready ? 'This computer is ready' : 'This computer is not listening'}
          subtitle={
            ready
              ? 'It is listening for your phone'
              : status.problem
                ? r.text(status.problem)
                : status.enabled
                  ? 'It is starting. Look again in a moment'
                  : 'Phones may not connect yet. Try again turns it on'
          }
        />
        <Setting
          icon="phone"
          title="Same Wi-Fi?"
          subtitle="The phone and the computer have to be on the same one. Turn off mobile data, and a guest network does not work"
        />
        {windows && (
          <Setting
            icon="shield"
            title="Did Windows ask about the network?"
            subtitle={`Press Allow there. If it asked before and you said no: in Windows, search for "Allow an app through firewall" and tick Nightport for private networks. It uses port ${status.port}`}
          />
        )}
      </Card>
    </Dialog>
  );
}

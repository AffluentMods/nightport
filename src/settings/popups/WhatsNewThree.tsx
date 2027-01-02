// What is new in 2.0, in three lines.
import { Button, Card, Dialog, Row } from '../../ui';

export function WhatsNewThree({ onTour, onAll, onClose }: { onTour?(): void; onAll(): void; onClose(): void }) {
  return (
    <Dialog
      title="New in 2.0"
      onClose={onClose}
      testId="whats-new-three"
      footer={
        <>
          {onTour && (
            <Button
              onClick={() => {
                onClose();
                onTour();
              }}
              testId="whats-new-tour"
            >
              Show me around
            </Button>
          )}
          <Button kind="main" onClick={onClose} testId="whats-new-got-it">
            Got it
          </Button>
        </>
      }
    >
      <Card>
        <Row
          icon="sparkle"
          title="A simpler Nightport"
          subtitle="Four places at the side. Teams, schedules and media are under More"
        />
        <Row icon="play" title="Practice first" subtitle="Make one change on made-up files and undo it" />
        <Row
          icon="users"
          title="Team up"
          subtitle="Talk it over, split the work, or tell several chats. Was: Huddle, Team and Broadcast"
        />
      </Card>
      <p className="sp-note">
        You can read this again in Settings, About.{' '}
        <button type="button" className="link-button" onClick={onAll}>
          See all changes
        </button>
      </p>
    </Dialog>
  );
}

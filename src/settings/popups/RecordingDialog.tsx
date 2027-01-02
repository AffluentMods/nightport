// Hiding names while I share my screen (recording mode): on as this opens, with the switch to end it.
import { useRecording } from '../../recording';
import { Button, Card, Dialog, Select, Switch } from '../../ui';
import { Setting, wordsOf } from '../parts';

export function RecordingDialog({ onError, onClose }: { onError(message: string): void; onClose(): void }) {
  const { state, set } = useRecording();
  const change = (c: Parameters<typeof set>[0]) => void set(c).catch((e: unknown) => onError(wordsOf(e)));
  return (
    <Dialog
      title={state.on ? 'Names are hidden' : 'Names are shown'}
      subtitle="While you share your screen, Nightport shows made-up names for projects, people and folders."
      onClose={onClose}
      testId="recording-settings"
      footer={
        <Button kind="main" onClick={onClose} testId="recording-done">
          Done
        </Button>
      }
    >
      <Card>
        <Setting
          title="Hide names"
          subtitle="Chats can still contain private words, and so can what a command prints"
          trailing={
            <Switch
              id="recording-on"
              checked={state.on}
              onChange={(on) => change({ on })}
              label="Hide names"
              testId="recording-on"
            />
          }
        />
        <Setting
          title="How names are hidden"
          subtitle={
            state.level === 'strict'
              ? 'Words that have nothing to do with it, like "willow basalt". Right for anything public'
              : 'The first two letters, three zeros, the last two. Keeps the shape, for a report'
          }
          trailing={
            <Select
              id="recording-level"
              aria-label="How names are hidden"
              value={state.level}
              onChange={(e) => change({ level: e.target.value === 'layout' ? 'layout' : 'strict' })}
              data-testid="recording-level"
            >
              <option value="strict">Made-up words</option>
              <option value="layout">Shape of the name</option>
            </Select>
          }
        />
      </Card>
      <p className="sp-note">
        {state.on
          ? 'A mark at the top of the window says so the whole time. It does not end by itself when you stop sharing.'
          : 'Everything shows its own name again.'}
      </p>
    </Dialog>
  );
}

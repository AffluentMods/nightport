// What the computer tells me about when I am in another app.
import type { Notices } from '../../../electron/shared/types';
import { Button, Card, Dialog, Switch } from '../../ui';
import { Setting } from '../parts';

export function NoticesDialog({
  notices,
  onChange,
  onClose,
}: {
  notices: Notices;
  onChange(next: Notices): void;
  onClose(): void;
}) {
  const row = (key: keyof Notices, title: string, sub: string) => (
    <Setting
      title={title}
      subtitle={sub}
      trailing={
        <Switch
          checked={notices[key]}
          onChange={(on) => onChange({ ...notices, [key]: on })}
          label={title}
          testId={`notices-${key}`}
        />
      }
    />
  );
  return (
    <Dialog
      title="Tell me when"
      subtitle="A message from your computer, when you are in another app. Nightport itself always shows both."
      onClose={onClose}
      testId="notices-dialog"
      footer={
        <Button kind="main" onClick={onClose} testId="notices-done">
          Done
        </Button>
      }
    >
      <Card>
        {row('needsMe', 'An AI needs me', 'It asks something, or can not go on')}
        {row('finished', 'An AI is finished', 'Its answer is there, or it stopped')}
      </Card>
    </Dialog>
  );
}

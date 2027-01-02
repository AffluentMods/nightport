import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Dialog, TextArea } from '../../ui';
import './say-no.css';

const REASONS = ['Not that folder', 'Too risky', 'Explain it first'] as const;

/**
 * No, with a reason to press or to write. The reason goes back to the AI with the no. It lies over the page and not in
 * the card, so a card above that goes away never takes the box from under my hands.
 */
export function SayNo({
  name,
  onNo,
  onClose,
}: {
  /** Who asks. */
  name: string;
  onNo(why: string | undefined): void;
  onClose(): void;
}) {
  const [why, setWhy] = useState('');
  const say = () => onNo(why.trim() || undefined);
  return createPortal(
    <Dialog
      title="Say no"
      subtitle={`${name} will look for another way. Tell it why, if you like.`}
      onClose={onClose}
      dirty={Boolean(why.trim()) && !REASONS.some((r) => r === why)}
      className="say-no"
      testId="permission-deny-panel"
      footer={
        <>
          <Button onClick={onClose} testId="permission-deny-back">
            Go back
          </Button>
          <Button kind="main" onClick={say} testId="permission-deny-confirm">
            Say no
          </Button>
        </>
      }
    >
      <div className="say-no-reasons" role="group" aria-label="Reasons">
        {REASONS.map((r) => (
          <Button key={r} size="sm" aria-pressed={why === r} onClick={() => setWhy(why === r ? '' : r)}>
            {r}
          </Button>
        ))}
      </div>
      <TextArea
        rows={3}
        autoFocus
        value={why}
        maxLength={2000}
        placeholder="For example: keep the build, I still need it"
        aria-label={`Tell ${name} why, if you like`}
        onChange={(e) => setWhy(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (!e.repeat) say();
        }}
        data-testid="permission-message"
      />
    </Dialog>,
    document.body,
  );
}

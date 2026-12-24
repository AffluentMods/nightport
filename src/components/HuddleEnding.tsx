// When a huddle's rounds are over it waits for me: this bar ends it and has the final handoff written,
// or I ignore it and keep talking. Above the message box in its room, and in the chat that leads it.
import { useState } from 'react';
import type { HuddleMode, HuddleState } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { Icon } from './Icon';

/** What ending it does: a plan they all agreed on goes out to work, anything else is written up. */
export const endingLabel = (mode: HuddleMode | undefined, status: HuddleState['status']) =>
  mode !== 'plan'
    ? 'End huddle and create final handoff'
    : status === 'agreed'
      ? 'End huddle and start the plan'
      : 'End huddle and create final plan';

export function HuddleEnding({
  id,
  mode,
  status,
  words,
  hint,
  onOpen,
  onEnded,
  onError,
}: {
  id: number;
  mode?: HuddleMode;
  status: HuddleState['status'];
  words: string;
  hint: string;
  /** Only where the huddle isn't on screen already. */
  onOpen?(): void;
  onEnded?(state: HuddleState): void;
  onError(e: unknown): void;
}) {
  const [ending, setEnding] = useState(false);
  const end = () => {
    if (ending) return;
    setEnding(true);
    void unwrap(api.huddle.finish({ id }))
      .then((s) => onEnded?.(s))
      .catch(onError)
      .finally(() => setEnding(false));
  };
  return (
    <div className="huddle-ending" role="status" data-testid="huddle-ending">
      <div className="huddle-ending-words">
        <strong>{words}</strong>
        <span className="muted">{hint}</span>
      </div>
      {onOpen && (
        <button type="button" className="ghost small" onClick={onOpen} data-testid="huddle-ending-open">
          Open huddle
        </button>
      )}
      <button type="button" className="primary small" disabled={ending} onClick={end} data-testid="huddle-finish">
        <Icon name="check" size={13} />
        {endingLabel(mode, status)}
      </button>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Button } from '../../ui';
import { ModelDot } from '../Icon';
import type { ProviderId } from '../../../electron/shared/types';

function formatElapsed(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

/**
 * Long-wait indicator inside an open chat (rules.md):
 * - Counts elapsed time from the real turn start timestamp (`startedAt`), never resetting across
 *   step changes or reopening the chat.
 * - Announces only step changes to screen readers (`role="status"` on the step label only, never
 *   around the per-second timer).
 */
export function WorkingBanner({
  provider,
  providerName,
  claudeAccount,
  profileColor,
  startedAt,
  stepText,
  onStop,
}: {
  provider: ProviderId;
  providerName: string;
  claudeAccount?: string | null;
  profileColor?: string | null;
  /** Epoch milliseconds when this turn began (from TaskBoard / turn data). */
  startedAt: number;
  stepText?: string | null;
  onStop(): void;
}) {
  const computeElapsed = (origin: number) => Math.max(0, Math.floor((Date.now() - origin) / 1000));
  const [elapsed, setElapsed] = useState(() => computeElapsed(startedAt));

  useEffect(() => {
    setElapsed(computeElapsed(startedAt));
    const id = window.setInterval(() => {
      setElapsed(computeElapsed(startedAt));
    }, 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  return (
    <div className="chat20-working-bar" data-testid="working">
      {profileColor ? (
        <span className="model-dot pulse" style={{ background: profileColor }} aria-hidden="true" />
      ) : (
        <ModelDot provider={provider} account={claudeAccount} pulse />
      )}
      <div className="chat20-working-text">
        <strong role="status" aria-live="polite" aria-atomic="true" data-testid="working-step">
          {stepText || `${providerName} is working`}
        </strong>
        <span className="chat20-working-meta" data-testid="working-elapsed">
          {elapsed > 0 ? `${formatElapsed(elapsed)} so far. ` : ''}
          {provider === 'ollama' ? 'This one is slower than the others. ' : ''}You can start something else meanwhile.
          It tells you when it needs you.
        </span>
      </div>
      <Button kind="plain" size="sm" icon="stop" onClick={onStop} testId="working-stop">
        Stop
      </Button>
    </div>
  );
}

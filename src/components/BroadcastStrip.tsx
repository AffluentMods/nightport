import { isBroadcastActive, type BroadcastPhase, type BroadcastSnapshot } from '../../electron/shared/broadcast';
import { Icon, ModelDot } from './Icon';
import { useRedactor } from '../recording';
import './broadcast.css';

const PHASE_LABELS: Record<BroadcastPhase, string> = {
  queued: 'Queued',
  streaming: 'Streaming',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Stopped',
};

/** Pure revision gate: renderer always ignores snapshots older than or equal to the latest applied revision. */
export function applyBroadcastRevision(
  current: BroadcastSnapshot | null,
  incoming: BroadcastSnapshot,
): BroadcastSnapshot {
  if (!current || current.dispatchId !== incoming.dispatchId) {
    if (current && incoming.revision < current.revision) return current;
    return incoming;
  }
  return incoming.revision > current.revision ? incoming : current;
}

export function BroadcastStrip({
  snapshot,
  onJump,
  onStopAll,
  onRetry,
  onDismiss,
}: {
  snapshot: BroadcastSnapshot;
  onJump(projectId: number, chatId: number): void;
  onStopAll(dispatchId: string): void;
  onRetry(dispatchId: string, chatId: number, attempt: number): void;
  onDismiss(): void;
}) {
  const rec = useRedactor();
  const active = isBroadcastActive(snapshot);
  const doneCount = snapshot.rows.filter((r) => r.phase === 'done').length;
  const total = snapshot.rows.length;

  return (
    <aside className="bc-strip" aria-label="Broadcast delivery status" data-testid="broadcast-strip">
      <div className="bc-strip-head">
        <span className="bc-strip-title">
          <Icon name="send" size={14} />
          Broadcast
        </span>
        <span className="bc-strip-stats" data-testid="broadcast-stats">
          {doneCount}/{total} done
        </span>
        <span className="bc-strip-prompt" title={snapshot.text}>
          {snapshot.text}
        </span>
        <div className="bc-strip-controls">
          {active ? (
            <button
              type="button"
              className="danger small"
              onClick={() => onStopAll(snapshot.dispatchId)}
              data-testid="broadcast-stop-all"
            >
              <Icon name="stop" size={13} />
              Stop All
            </button>
          ) : (
            <button type="button" className="ghost small" onClick={onDismiss} data-testid="broadcast-dismiss">
              Dismiss
            </button>
          )}
        </div>
      </div>

      <div className="bc-strip-rows">
        {snapshot.rows.map((row) => (
          <div
            key={row.chatId}
            className={`bc-row-chip ${row.phase}`}
            data-testid={`broadcast-row-${row.chatId}`}
            data-phase={row.phase}
          >
            <ModelDot provider={row.provider} />
            <span className="bc-row-name" title={rec.name(row.title)}>
              {rec.name(row.title)}
            </span>
            {row.folderName && (
              <span
                className="bc-row-folder"
                title={rec.name(row.folderName)}
                data-testid={`broadcast-folder-${row.chatId}`}
              >
                {rec.name(row.folderName)}
              </span>
            )}
            <span className="bc-phase-pill">
              {PHASE_LABELS[row.phase]}
              {row.attempt > 1 ? ` · Try ${row.attempt}` : ''}
            </span>
            {row.reason && (
              <span className="bc-row-reason" title={row.reason}>
                {row.reason}
              </span>
            )}
            {row.projectId > 0 && (
              <button
                type="button"
                className="ghost small"
                onClick={() => onJump(row.projectId, row.chatId)}
                data-testid={`broadcast-jump-${row.chatId}`}
              >
                Jump
              </button>
            )}
            {(row.phase === 'failed' || row.phase === 'cancelled') && (
              <button
                type="button"
                className="secondary small"
                onClick={() => onRetry(snapshot.dispatchId, row.chatId, row.attempt)}
                data-testid={`broadcast-retry-${row.chatId}`}
              >
                Retry
              </button>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}

import { useState } from 'react';
import type { QueuedMessage } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { AttachmentChip } from './FilesPane';
import { Icon } from './Icon';

/**
 * Messages I queued while the model worked. Each goes as its own turn when the one before it ends;
 * until then I can edit it, remove it, or send it now (which stops the running turn).
 */
export function QueueList({
  chatId,
  queue,
  busy,
  providerName,
  onOpenFile,
  onError,
}: {
  chatId: number;
  queue: QueuedMessage[];
  busy: boolean;
  providerName: string;
  /** Shows one of its files in the Files panel. */
  onOpenFile?(path: string): void;
  onError(message: string): void;
}) {
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  if (!queue.length) return null;

  const save = () => {
    if (!editing) return;
    void unwrap(api.chats.queueEdit({ id: editing.id, text: editing.text }))
      .then(() => setEditing(null))
      .catch(report);
  };

  return (
    <section className="queue" aria-label="Queued messages" data-testid="queue">
      <div className="queue-head">
        <Icon name="list" size={13} />
        <span>
          {queue.length === 1 ? '1 message waiting' : `${queue.length} messages waiting`}
          {busy
            ? `, sent one at a time as ${providerName} finishes`
            : '. The last turn was stopped or failed, so the queue waits for you.'}
        </span>
        {!busy && (
          <button
            type="button"
            className="small"
            onClick={() => void unwrap(api.chats.queueSendNext({ chatId })).catch(report)}
            data-testid="queue-send-next"
          >
            Send next
          </button>
        )}
      </div>
      <ol className="queue-items">
        {queue.map((q, i) => (
          <li key={q.id} className="queue-item" data-testid={`queued-${q.id}`}>
            {editing?.id === q.id ? (
              <div className="queue-edit">
                <textarea
                  className="text-input"
                  value={editing.text}
                  rows={Math.min(8, Math.max(2, editing.text.split('\n').length))}
                  aria-label={`Edit queued message ${i + 1}`}
                  onChange={(e) => setEditing({ id: q.id, text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      save();
                    } else if (e.key === 'Escape') setEditing(null);
                  }}
                  autoFocus
                  data-testid="queue-edit-text"
                />
                <div className="queue-actions">
                  <button type="button" className="small" disabled={!editing.text.trim()} onClick={save}>
                    Save
                  </button>
                  <button type="button" className="ghost small" onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                <span className="queue-n" aria-hidden="true">
                  {i + 1}
                </span>
                <span className="queue-body">
                  <span className="queue-text" title={q.text}>
                    {q.text}
                  </span>
                  {q.attachments && q.attachments.length > 0 ? (
                    <span className="queue-files" data-testid="queued-files">
                      {q.attachments.map((a) => (
                        <AttachmentChip
                          key={a.id}
                          chatId={a.chatId}
                          attachment={a}
                          onOpen={(path) => onOpenFile?.(path)}
                        />
                      ))}
                    </span>
                  ) : (
                    q.attachmentIds.length > 0 && (
                      <span className="muted small-label">
                        {q.attachmentIds.length} file{q.attachmentIds.length === 1 ? '' : 's'}
                      </span>
                    )
                  )}
                </span>
                <div className="queue-actions">
                  <button
                    type="button"
                    className="ghost small icon-only"
                    aria-label={`Edit queued message ${i + 1}`}
                    title="Edit"
                    onClick={() => setEditing({ id: q.id, text: q.text })}
                    data-testid="queue-edit"
                  >
                    <Icon name="pencil" size={13} />
                  </button>
                  <button
                    type="button"
                    className="ghost small icon-only"
                    aria-label={`Send queued message ${i + 1} now`}
                    title={busy ? `Stop ${providerName} and send this now` : 'Send this now'}
                    onClick={() => void unwrap(api.chats.queueSendNow({ id: q.id })).catch(report)}
                    data-testid="queue-send-now"
                  >
                    <Icon name="bolt" size={13} />
                  </button>
                  <button
                    type="button"
                    className="ghost small icon-only"
                    aria-label={`Remove queued message ${i + 1}`}
                    title="Remove"
                    onClick={() => void unwrap(api.chats.queueRemove({ id: q.id })).catch(report)}
                    data-testid="queue-remove"
                  >
                    <Icon name="x" size={13} />
                  </button>
                </div>
              </>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

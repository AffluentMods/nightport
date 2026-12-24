import { useEffect, useRef, useState } from 'react';
import type { Chat, QueuedMessage } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { answerParts } from '../relayed';
import { confirmDiscard } from './ConfirmDialog';
import { useContextMenu } from './ContextMenu';
import { AttachmentChip } from './FilesPane';
import { Icon, MODEL_NAMES, ModelIcon } from './Icon';
import { agoWords } from '../brain/ago';

/** How many chats "Send to another chat" offers, latest first. */
const MOVE_CHOICES = 15;

/** A queue longer than this shows only what goes next, and the rest behind a button. */
const LONG_QUEUE = 3;
const NEXT_SHOWN = 2;

/** The database's times are UTC without saying so. */
const stamp = (t: string) => Date.parse(/[TZ]/.test(t) ? t : `${t.replace(' ', 'T')}Z`);

/** What waits, and when it goes: mine one at a time, then the other chats' in one read. */
function waitingWords(queue: QueuedMessage[], busy: boolean, providerName: string): string {
  const n = queue.length;
  const count = n === 1 ? '1 message waiting' : `${n} messages waiting`;
  const theirs = queue.filter((q) => q.fromChat !== null);
  if (busy) {
    if (!theirs.length) return `${count}, sent one at a time as ${providerName} finishes`;
    if (theirs.length === n)
      return `${count} from other chats, read ${n === 1 ? '' : 'together '}when ${providerName} finishes`;
    return `${count}. Yours go first, one at a time; other chats' are read together after`;
  }
  if (theirs.length === n && theirs.every((q) => q.priority === 'later'))
    return `${count} to read later: ${n === 1 ? 'it goes' : 'they go'} along with whatever comes next`;
  return `${count}. The last turn was stopped or failed, so the queue waits for you.`;
}

/** A queued message's own words: an answer without the wrapper its model gets. */
const wordsOf = (q: QueuedMessage) => (q.answer ? answerParts(q.text).text : q.text);

/** Over another chat's message: which chat, how soon to read it, what it's about, how old it is. */
function QueueSender({ q, now }: { q: QueuedMessage; now: number }) {
  const r = useRedactor();
  const at = stamp(q.editedAt ?? q.createdAt);
  return (
    <span className="queue-from" data-testid="queue-from">
      {q.from && <ModelIcon provider={q.from.provider} account={q.from.claudeAccount} size={12} />}
      <span className="queue-from-name">{q.from ? r.name(q.from.title) : 'A closed chat'}</span>
      {q.priority !== 'normal' && (
        <span className={`queue-priority ${q.priority}`}>{q.priority === 'now' ? 'Read now' : 'Read later'}</span>
      )}
      {q.answer && <span className="queue-topic">Answer</span>}
      {q.topic && (
        <span className="queue-topic" title={q.topic}>
          {q.topic}
        </span>
      )}
      <span className="queue-age" title={new Date(at).toLocaleString()}>
        {q.editedAt ? `changed ${agoWords(at, now)}` : agoWords(at, now)}
      </span>
      {q.readAt && (
        <span
          className="queue-age"
          title="This chat has read it, and asked for it once more: what you told the other chat only counts in a message."
        >
          read, coming back with your go-ahead
        </span>
      )}
    </span>
  );
}

/**
 * Messages waiting for the model's turn to end: the ones I queued, each its own turn, then the ones
 * other chats left, all in one read. Until then I can edit one, remove it, or send it now (which stops
 * the running turn).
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
  const [editing, setEditingState] = useState<{ id: number; text: string } | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const long = queue.length > LONG_QUEUE;
  // Once it is short again it starts over folded the next time it grows.
  if (showAll && !long) setShowAll(false);
  const r = useRedactor();
  const menu = useContextMenu();
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  // While one is open for editing the queue holds it (the main process won't send it), and lets go
  // when I save, cancel, or leave the chat.
  const held = useRef<number | null>(null);
  const hold = (id: number | null) => {
    if (held.current !== null && held.current !== id)
      void unwrap(api.chats.queueHold({ id: held.current, held: false })).catch(() => undefined);
    if (id !== null && held.current !== id) void unwrap(api.chats.queueHold({ id, held: true })).catch(report);
    held.current = id;
  };
  const setEditing = (next: { id: number; text: string } | null) => {
    hold(next?.id ?? null);
    setEditingState(next);
  };
  useEffect(
    () => () => {
      if (held.current !== null)
        void unwrap(api.chats.queueHold({ id: held.current, held: false })).catch(() => undefined);
    },
    [],
  );
  useEffect(() => {
    if (!moved) return;
    const t = setTimeout(() => setMoved(null), 6000);
    return () => clearTimeout(t);
  }, [moved]);
  // Ages move on while other chats' messages wait.
  const [now, setNow] = useState(() => Date.now());
  const aged = queue.some((q) => q.fromChat !== null);
  useEffect(() => {
    if (!aged) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [aged, queue]);
  if (!queue.length)
    return moved ? (
      <p className="queue-moved" data-testid="queue-moved">
        {moved}
      </p>
    ) : null;

  const save = () => {
    if (!editing) return;
    void unwrap(api.chats.queueEdit({ id: editing.id, text: editing.text }))
      .then(() => setEditing(null))
      .catch(report);
  };

  /** Send to another chat: the chats I used last, in any project, to pick from. */
  const moveMenu = async (q: QueuedMessage, button: HTMLElement) => {
    try {
      const projects = await unwrap(api.projects.list());
      const lists = await Promise.all(projects.map((p) => unwrap(api.chats.list({ projectId: p.id }))));
      const name = new Map(projects.map((p) => [p.id, p.name]));
      const others = lists
        .flat()
        .filter((c: Chat) => c.id !== chatId && c.helperOf === null)
        .sort((a, b) => (b.activeAt ?? b.createdAt).localeCompare(a.activeAt ?? a.createdAt) || b.id - a.id)
        .slice(0, MOVE_CHOICES);
      const at = button.getBoundingClientRect();
      menu.openAt(
        at.left,
        at.bottom + 4,
        'Send to another chat',
        others.length
          ? others.map((c) => ({
              id: `move-${c.id}`,
              label: r.name(c.title),
              hint: `${r.name(name.get(c.projectId) ?? '')}, ${MODEL_NAMES[c.provider]}`,
              testId: `queue-move-to-${c.id}`,
              run: () =>
                void unwrap(api.chats.queueMove({ id: q.id, toChatId: c.id }))
                  .then((out) => setMoved(`${out.queued ? 'Queued in' : 'Sent to'} ${r.name(c.title)}.`))
                  .catch(report),
            }))
          : [{ id: 'none', label: 'No other chats yet', disabled: true, run: () => undefined }],
        button,
      );
    } catch (e) {
      report(e);
    }
  };

  // The one open for editing stays in view: folded away it would hold the queue with nothing to see.
  const shown = queue
    .map((q, i) => ({ q, i }))
    .filter(({ q, i }) => !long || showAll || i < NEXT_SHOWN || q.id === editing?.id);
  const hidden = queue.length - shown.length;

  return (
    <section className="queue" aria-label="Queued messages" data-testid="queue">
      <div className="queue-head">
        <Icon name="list" size={13} />
        <span>
          {editing
            ? `${queue.length === 1 ? '1 message waiting' : `${queue.length} messages waiting`}. The one you're editing isn't sent until you save or cancel.`
            : waitingWords(queue, busy, providerName)}
        </span>
        {moved && (
          <span className="queue-moved" data-testid="queue-moved">
            {moved}
          </span>
        )}
        {!busy && !editing && (
          <button
            type="button"
            className="small"
            onClick={() => void unwrap(api.chats.queueSendNext({ chatId })).catch(report)}
            data-testid="queue-send-next"
          >
            {queue[0]!.fromChat === null ? 'Send next' : queue.length === 1 ? 'Send' : 'Send all'}
          </button>
        )}
      </div>
      <ol className={`queue-items${showAll ? ' all' : ''}`} id={`queue-items-${chatId}`}>
        {shown.map(({ q, i }) => (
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
                    } else if (e.key === 'Escape') {
                      if (editing.text.trim() === q.text.trim()) setEditing(null);
                      else void confirmDiscard('your changes').then((ok) => ok && setEditing(null));
                    }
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
                  {q.fromChat !== null && <QueueSender q={q} now={now} />}
                  <span className="queue-text" title={wordsOf(q)}>
                    {wordsOf(q)}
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
                  {/* An answer is what the other chat said: nothing in it is mine to change. */}
                  {!q.answer && (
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
                  )}
                  <button
                    type="button"
                    className="ghost small icon-only"
                    aria-label={`Send queued message ${i + 1} to another chat`}
                    title="Send to another chat instead"
                    onClick={(e) => void moveMenu(q, e.currentTarget)}
                    data-testid="queue-move"
                  >
                    <Icon name="forward" size={13} />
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
      {long && (showAll || hidden > 0) && (
        <button
          type="button"
          className="queue-more"
          aria-expanded={showAll}
          aria-controls={`queue-items-${chatId}`}
          onClick={() => setShowAll(!showAll)}
          data-testid="queue-more"
        >
          {showAll ? 'Show less' : `Show ${hidden} more`}
          <Icon name="chevronDown" size={12} />
        </button>
      )}
      {menu.menu}
    </section>
  );
}

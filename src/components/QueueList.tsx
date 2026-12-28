import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatCandidate } from '../../electron/shared/chat-resolver';
import type { QueuedMessage } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { answerParts } from '../relayed';
import { ChatPicker } from './ChatPicker';
import { confirmDiscard } from './ConfirmDialog';
import { AttachmentChip } from './FilesPane';
import { Icon, ModelIcon } from './Icon';
import { agoWords } from '../brain/ago';

/** Where a message went is said this long, with a way to go there. */
const MOVED_MS = 12_000;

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
 * While a queued message is open (to edit it, or to pick another chat for it) the main process won't send it; it
 * lets go when I'm done with it, or leave the chat.
 */
function useHold(onError: (e: unknown) => void): (id: number | null) => void {
  const held = useRef<number | null>(null);
  const letGo = () => {
    if (held.current !== null)
      void unwrap(api.chats.queueHold({ id: held.current, held: false })).catch(() => undefined);
    held.current = null;
  };
  useEffect(() => letGo, []);
  return (id) => {
    if (held.current === id) return;
    letGo();
    held.current = id;
    if (id !== null) void unwrap(api.chats.queueHold({ id, held: true })).catch(onError);
  };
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
  chats,
  folderId,
  projectId,
  hereName,
  onOpenFile,
  onOpenChat,
  onPicking,
  onError,
}: {
  chatId: number;
  queue: QueuedMessage[];
  busy: boolean;
  providerName: string;
  /** Every chat one of these could go to, and where this one is among them. */
  chats: readonly ChatCandidate[];
  folderId: number | null;
  projectId: number;
  /** This chat's folder, or its project. */
  hereName: string;
  /** Shows one of its files in the Files panel. */
  onOpenFile?(path: string): void;
  onOpenChat(projectId: number, chatId: number): void;
  /** The picker opened: the lists of chats are read again, for ones made meanwhile. */
  onPicking?(): void;
  onError(message: string): void;
}) {
  const [editing, setEditingState] = useState<{ id: number; text: string } | null>(null);
  /** The one I'm picking another chat for. */
  const [choosing, setChoosing] = useState<QueuedMessage | null>(null);
  const [moving, setMoving] = useState(false);
  /** Why it didn't get there: said in the picker, which stays open. */
  const [notMoved, setNotMoved] = useState<string | null>(null);
  /** Where the last one went. */
  const [moved, setMoved] = useState<{ words: string; to: ChatCandidate | null } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const long = queue.length > LONG_QUEUE;
  // Once it is short again it starts over folded the next time it grows.
  if (showAll && !long) setShowAll(false);
  const r = useRedactor();
  const wordsOfError = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const report = (e: unknown) => onError(wordsOfError(e));
  const holdEdited = useHold(report);
  const setEditing = (next: { id: number; text: string } | null) => {
    holdEdited(next?.id ?? null);
    setEditingState(next);
  };
  // It went out just before I opened it: nothing to say about a hold that came too late.
  const holdChosen = useHold(() => undefined);
  const choose = (q: QueuedMessage | null) => {
    holdChosen(q?.id ?? null);
    setChoosing(q);
    setNotMoved(null);
  };
  const from = useMemo(() => ({ chatId, folderId, projectId }), [chatId, folderId, projectId]);
  // Gone from the queue under the picker: it was sent here after all (or taken out on the phone).
  const gone = choosing !== null && !moving && !queue.some((q) => q.id === choosing.id);
  useEffect(() => {
    if (!gone) return;
    choose(null);
    setMoved({ words: 'That message left the queue before you picked a chat.', to: null });
  }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps
  const sendTo = (to: ChatCandidate) => {
    if (!choosing || moving) return;
    setMoving(true);
    setNotMoved(null);
    void unwrap(api.chats.queueMove({ id: choosing.id, toChatId: to.chatId }))
      .then(({ queued }) => {
        choose(null);
        setMoved({
          words: `${to.paused ? 'Kept in' : queued ? 'Queued in' : 'Sent to'} ${r.name(to.title)}.`,
          to,
        });
      })
      // Still held and still open, to pick another one: letting go here would send it to this chat.
      .catch((e: unknown) => setNotMoved(wordsOfError(e)))
      .finally(() => setMoving(false));
  };
  useEffect(() => {
    if (!moved) return;
    const t = setTimeout(() => setMoved(null), MOVED_MS);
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
  const movedNote = moved && (
    <div className="queue-moved" role="status">
      <span data-testid="queue-moved">{moved.words}</span>
      {moved.to && (
        <button
          type="button"
          className="ghost small"
          onClick={() => onOpenChat(moved.to!.projectId, moved.to!.chatId)}
          data-testid="queue-moved-open"
        >
          Open that chat
        </button>
      )}
    </div>
  );
  const picker = choosing && !gone && (
    <ChatPicker
      words={wordsOf(choosing)}
      files={choosing.attachmentIds.length}
      from={from}
      hereName={hereName}
      chats={chats}
      sending={moving}
      error={notMoved}
      onPick={sendTo}
      onClose={() => !moving && choose(null)}
    />
  );
  if (!queue.length)
    return (
      <>
        {movedNote}
        {picker}
      </>
    );

  const save = () => {
    if (!editing) return;
    void unwrap(api.chats.queueEdit({ id: editing.id, text: editing.text }))
      .then(() => setEditing(null))
      .catch(report);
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
        {movedNote}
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
                    aria-haspopup="dialog"
                    onClick={() => {
                      choose(q);
                      onPicking?.();
                    }}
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
      {picker}
    </section>
  );
}

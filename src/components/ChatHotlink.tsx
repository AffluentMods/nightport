import { useContext, useEffect, useState } from 'react';
import { splitHotlinkText, type ChatCandidate } from '../../electron/shared/chat-resolver';
import type { ChatSnapshot } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { Icon, MODEL_NAMES, ModelDot } from './Icon';
import { ChatHotlinkContext } from './snippetContext';
import './chat-hotlinks.css';
import { useLoadingPhase } from './loadingPhase';

/**
 * Blue clickable chat hotlink bound to a numeric chatId.
 * - Click switches straight to that chat.
 * - Shift+Click or Ctrl/Cmd+Click opens a read-only Peek drawer without leaving the current chat.
 * - Missing/deleted/archived chat IDs render as a muted unavailable chip and never dispatch.
 */
export function ChatHotlinkChip({ chatId, fallbackLabel }: { chatId: number; fallbackLabel: string }) {
  const ctx = useContext(ChatHotlinkContext);
  const r = useRedactor();
  const target = ctx?.lookup(chatId) ?? null;

  if (!ctx || !target) {
    const label = fallbackLabel.replace(/^@/, '');
    const clean = label ? r.name(label) : `Chat ${chatId}`;
    return (
      <span
        className="chat-hotlink missing"
        title="Chat unavailable (deleted or archived)"
        aria-disabled="true"
        data-testid={`chat-hotlink-missing-${chatId}`}
      >
        @{clean}
      </span>
    );
  }

  return (
    <button
      type="button"
      className="chat-hotlink"
      title={`${r.name(target.title)} (${r.name(target.folderLabel)}) - Click to switch, Shift+Click or Ctrl+Click to peek`}
      data-testid={`chat-hotlink-${target.chatId}`}
      data-chat-id={target.chatId}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          ctx.peek(target);
        } else {
          ctx.open(target);
        }
      }}
    >
      <ModelDot provider={target.provider} />
      <span>@{r.name(target.title)}</span>
    </button>
  );
}

/** Renders plain user-message text with any `[@Title](chat:<id>)` tokens turned into clickable hotlinks. */
export function InlineHotlinkText({ text }: { text: string }) {
  const parts = splitHotlinkText(text);
  if (parts.length === 1 && parts[0]!.kind === 'text') return <>{text}</>;
  return (
    <>
      {parts.map((seg, i) =>
        seg.kind === 'text' ? (
          <span key={i}>{seg.text}</span>
        ) : (
          <ChatHotlinkChip key={i} chatId={seg.chatId} fallbackLabel={seg.label} />
        ),
      )}
    </>
  );
}

/** Read-only floating Peek drawer opened via Shift+Click or Ctrl+Click on a chat hotlink. */
export function ChatPeekDrawer({
  chat,
  onOpen,
  onClose,
}: {
  chat: ChatCandidate;
  onOpen(chat: ChatCandidate): void;
  onClose(): void;
}) {
  const [snap, setSnap] = useState<ChatSnapshot | null>(null);
  const snapPhase = useLoadingPhase(snap === null);
  const [error, setError] = useState<string | null>(null);
  const r = useRedactor();

  useEffect(() => {
    let alive = true;
    setSnap(null);
    setError(null);
    void unwrap(api.chats.snapshot({ chatId: chat.chatId, tail: 30 }))
      .then((s) => {
        if (alive) setSnap(s);
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : 'Could not load chat.');
      });
    return () => {
      alive = false;
    };
  }, [chat.chatId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const messages = snap?.items.flatMap((i) => (i.type === 'message' ? [i] : [])).slice(-6) ?? [];

  return (
    <div
      className="chat-peek"
      role="dialog"
      aria-label={`Peek at ${r.name(chat.title)}`}
      data-testid="chat-peek-popover"
    >
      <div className="chat-peek-head">
        <ModelDot provider={chat.provider} />
        <div className="chat-peek-title">
          <strong>{r.name(chat.title)}</strong>
          <span>
            {r.name(chat.folderLabel)} · {chat.profileName ?? MODEL_NAMES[chat.provider]}
          </span>
        </div>
        <button type="button" className="secondary small" onClick={() => onOpen(chat)} data-testid="chat-peek-open">
          Open chat
        </button>
        <button
          type="button"
          className="ghost icon-only"
          aria-label="Close peek (Esc)"
          onClick={onClose}
          data-testid="chat-peek-close"
        >
          <Icon name="x" size={14} />
        </button>
      </div>
      <div className="chat-peek-body">
        {error ? (
          <p className="muted">{error}</p>
        ) : !snap || snapPhase !== 'ready' ? (
          snapPhase === 'loader' ? (
            <p className="muted">Loading recent messages…</p>
          ) : null
        ) : messages.length === 0 ? (
          <p className="muted">No messages yet.</p>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`chat-peek-msg${m.author === 'affluent' ? ' mine' : ''}`}>
              <span className="chat-peek-author">
                {m.author === 'affluent' ? 'You' : (chat.profileName ?? MODEL_NAMES[chat.provider])}
              </span>
              <span>{m.text.length > 360 ? `${m.text.slice(0, 357)}...` : m.text}</span>
            </div>
          ))
        )}
      </div>
      <div className="chat-peek-foot">
        <span>Read-only preview</span>
        <span>Esc to close</span>
      </div>
    </div>
  );
}

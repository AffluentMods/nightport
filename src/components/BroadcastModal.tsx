import { useEffect, useMemo, useRef, useState } from 'react';
import { resolveChatCandidates, type ChatCandidate } from '../../electron/shared/chat-resolver';
import type { BroadcastSnapshot } from '../../electron/shared/broadcast';
import { api, unwrap } from '../api';
import { confirmDiscard } from './ConfirmDialog';
import { useRedactor } from '../recording';
import { Icon, MODEL_NAMES, ModelDot } from './Icon';
import './broadcast.css';

/** "Idle · 4m ago", from when the chat last did something. */
function idleWords(at: number | null | undefined): string {
  if (!at) return 'Idle';
  const mins = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (mins < 1) return 'Idle · just now';
  if (mins < 60) return `Idle · ${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `Idle · ${hours}h ago`;
  return `Idle · ${Math.round(hours / 24)}d ago`;
}

export function BroadcastModal({
  candidates,
  currentFolderId,
  currentFolderName,
  currentProjectId,
  currentProjectName,
  onStarted,
  onClose,
  onError,
}: {
  candidates: readonly ChatCandidate[];
  currentFolderId: number | null;
  currentFolderName: string | null;
  currentProjectId: number;
  currentProjectName: string | null;
  onStarted(snapshot: BroadcastSnapshot): void;
  onClose(): void;
  onError(message: string): void;
}) {
  // Rows show stand-ins while recording mode is on; the filter still reads the real names.
  const r = useRedactor();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  /** Escape or a click outside: asks first when a message is written. */
  const leave = () => {
    if (sending) return;
    if (!text.trim()) onClose();
    else void confirmDiscard('this message').then((ok) => ok && onClose());
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[data-testid="confirm-dialog"]')) return;
      e.preventDefault();
      leave();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const tiers = useMemo(
    () =>
      resolveChatCandidates(
        query,
        {
          currentFolderId,
          currentFolderName,
          currentProjectId,
          currentProjectName,
        },
        candidates,
      ),
    [query, currentFolderId, currentFolderName, currentProjectId, currentProjectName, candidates],
  );

  const toggle = (chatId: number) => {
    setSelected((cur) => (cur.includes(chatId) ? cur.filter((id) => id !== chatId) : [...cur, chatId]));
  };

  const submit = async () => {
    const trimmed = text.trim();
    if (!trimmed || selected.length === 0 || sending) return;
    setSending(true);
    try {
      const dispatchId = crypto.randomUUID();
      const snap = await unwrap(api.broadcast.start({ dispatchId, chatIds: selected, text: trimmed }));
      onStarted(snap);
      onClose();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  const renderRow = (c: ChatCandidate, showFolder: boolean) => {
    const checked = selected.includes(c.chatId);
    return (
      <label
        key={c.chatId}
        className={`bc-pick-row${checked ? ' selected' : ''}`}
        data-testid={`broadcast-pick-${c.chatId}`}
      >
        <input type="checkbox" checked={checked} onChange={() => toggle(c.chatId)} />
        <ModelDot provider={c.provider} />
        <span className="bc-pick-main">
          <span className="bc-pick-line">
            <span className="bc-pick-title">{r.name(c.title)}</span>
            {showFolder && <span className="bc-pick-badge">{r.name(c.folderLabel)}</span>}
          </span>
          {/* What tells two chats of the same name apart: their branch and what they are doing. */}
          <span className="bc-pick-sub">
            {c.branch && <span className="mono">{r.name(c.branch)}</span>}
            <span className={c.busy ? 'bc-busy' : undefined}>{c.busy ? 'Working' : idleWords(c.lastAt)}</span>
          </span>
        </span>
        <span className="bc-pick-model">
          {MODEL_NAMES[c.provider]}
          {c.account ? ` · ${r.name(c.account)}` : ''}
        </span>
      </label>
    );
  };

  return (
    <div
      className="bc-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) leave();
      }}
    >
      <div
        className="bc-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Broadcast to chats"
        data-testid="broadcast-modal"
      >
        <div className="bc-head">
          <div className="bc-head-title">
            <strong>Broadcast to multiple chats</strong>
            <span>Pick exact recipient chats. Chats sharing a folder run one at a time; others run in parallel.</span>
          </div>
          <button
            type="button"
            className="ghost icon-only"
            aria-label="Close"
            disabled={sending}
            onClick={onClose}
            data-testid="broadcast-close"
          >
            <Icon name="x" size={15} />
          </button>
        </div>

        <div className="bc-body">
          <input
            type="search"
            className="text-input bc-filter"
            placeholder="Filter chats by name, folder, or model..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="broadcast-filter"
          />

          {tiers.current.length > 1 && (
            <label className="bc-all">
              <input
                type="checkbox"
                checked={tiers.current.every((c) => selected.includes(c.chatId))}
                onChange={(e) => {
                  // Only this folder's chats change; ones picked in other folders stay picked.
                  const ids = tiers.current.map((c) => c.chatId);
                  setSelected((cur) =>
                    e.target.checked ? [...new Set([...cur, ...ids])] : cur.filter((id) => !ids.includes(id)),
                  );
                }}
                data-testid="broadcast-select-folder"
              />
              Select all in {r.name(tiers.currentTierName)}
            </label>
          )}
          <div className="bc-list" role="group" aria-label="Recipient chats">
            {tiers.current.length === 0 && tiers.other.length === 0 ? (
              <p className="muted">No matching chats.</p>
            ) : (
              <>
                {tiers.current.length > 0 && (
                  <>
                    <div className="bc-tier-head">{r.text(tiers.currentTierLabel)}</div>
                    {tiers.current.map((c) => renderRow(c, false))}
                  </>
                )}
                {tiers.other.length > 0 && (
                  <>
                    <div className="bc-tier-head">Other folders</div>
                    {tiers.other.map((c) => renderRow(c, true))}
                  </>
                )}
              </>
            )}
          </div>

          <label className="bc-prompt-label" htmlFor="bc-prompt">
            <span>Message to send</span>
            <textarea
              id="bc-prompt"
              ref={promptRef}
              className="text-input"
              rows={3}
              placeholder="Write one prompt for the selected chats..."
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void submit();
                }
              }}
              data-testid="broadcast-input"
            />
          </label>
        </div>

        <div className="bc-foot">
          <span className="bc-count" data-testid="broadcast-selected-count">
            {selected.length} {selected.length === 1 ? 'chat' : 'chats'} selected
          </span>
          <div className="bc-foot-acts">
            <button type="button" className="ghost" disabled={sending} onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="bc-submit"
              disabled={sending || selected.length === 0 || !text.trim()}
              onClick={() => void submit()}
              data-testid="broadcast-submit"
            >
              {sending ? 'Starting...' : `Send to ${selected.length || ''} ${selected.length === 1 ? 'chat' : 'chats'}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

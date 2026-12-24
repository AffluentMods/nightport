import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProviderId, QuickAskMode, QuickAskScreenshot, QuickAskTargets } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { useProfilesStore } from '../public-ui/profilesStore';
import { BrandMark, Icon, MODEL_NAMES } from './Icon';
import { FileLinks } from './FileLinks';
import { GrowingMarkdown, Markdown } from './Markdown';
import { LinkChatContext } from './snippetContext';

const NEW_CHAT_VALUE = '__new__';

/**
 * Floating global Quick-Ask overlay window (?window=quick-ask).
 * Opened via the global shortcut (default Ctrl+Alt+Space). Sends a typed prompt and optional
 * screen-region screenshot to an existing chat (last used by default) or a new chat, either
 * streaming the reply directly inside the overlay or opening the chat in the main window.
 */
export function QuickAskOverlay() {
  const profilesStore = useProfilesStore();
  const rec = useRedactor();
  const [targets, setTargets] = useState<QuickAskTargets | null>(null);
  const [selectedChat, setSelectedChat] = useState<string>(NEW_CHAT_VALUE);
  const [projectId, setProjectId] = useState<number | null>(null);
  const [newTargetKey, setNewTargetKey] = useState<string>('');
  const [mode, setMode] = useState<QuickAskMode>('overlay');
  const [text, setText] = useState('');
  const [screenshot, setScreenshot] = useState<QuickAskScreenshot | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Live streaming answer state when submitted in 'overlay' mode.
  const [replyChatId, setReplyChatId] = useState<number | null>(null);
  const [replyTitle, setReplyTitle] = useState<string>('');
  const [replyText, setReplyText] = useState<string>('');
  const [replyBusy, setReplyBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const initializedRef = useRef(false);

  const loadTargets = useCallback(async (preserveSelection: boolean) => {
    try {
      const t = await unwrap(api.quickAsk.targets());
      setTargets(t);
      if (!preserveSelection || !initializedRef.current) {
        initializedRef.current = true;
        setMode(t.defaultMode);
        setSelectedChat(t.lastChatId !== null ? String(t.lastChatId) : NEW_CHAT_VALUE);
        setProjectId(t.defaultProjectId);
        setNewTargetKey(t.defaultProfileId ? `profile:${t.defaultProfileId}` : `provider:${t.defaultProvider}`);
      } else {
        setSelectedChat((cur) => {
          if (cur === NEW_CHAT_VALUE) return cur;
          const id = Number(cur);
          if (t.chats.some((c) => c.id === id)) return cur;
          return t.lastChatId !== null ? String(t.lastChatId) : NEW_CHAT_VALUE;
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void loadTargets(false);
    const off = api.quickAsk.onShown(() => {
      setError(null);
      void loadTargets(true);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    });
    window.setTimeout(() => inputRef.current?.focus(), 40);
    return off;
  }, [loadTargets]);

  // Global Escape closes the overlay cleanly.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        void api.quickAsk.hide();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Follow live streaming events for the active overlay reply chat.
  useEffect(() => {
    if (replyChatId === null) return;
    return api.chats.onEvent(({ chatId, event }) => {
      if (chatId !== replyChatId) return;
      if (event.kind === 'draft') {
        setReplyText((prev) => prev + event.text);
      } else if (event.kind === 'draft-clear') {
        setReplyText('');
      } else if (event.kind === 'item') {
        if (event.item.type === 'message' && event.item.author !== 'affluent' && event.item.author !== 'app') {
          setReplyText(event.item.text);
        }
      } else if (event.kind === 'chat') {
        setReplyTitle(event.chat.title);
      } else if (event.kind === 'notice') {
        setError(event.text);
      } else if (event.kind === 'busy') {
        setReplyBusy(event.busy);
        if (!event.busy) {
          // Pull final stored reply text in case deltas were coalesced or skipped.
          void unwrap(api.chats.snapshot({ chatId, tail: 30 }))
            .then((snap) => {
              const last = [...snap.items]
                .reverse()
                .find((i) => i.type === 'message' && i.author !== 'affluent' && i.author !== 'app');
              if (last && last.type === 'message') setReplyText(last.text);
              setReplyTitle(snap.chat.title);
            })
            .catch(() => undefined);
        }
      }
    });
  }, [replyChatId]);

  const captureRegion = async () => {
    if (capturing) return;
    setCapturing(true);
    setError(null);
    try {
      const shot = await unwrap(api.quickAsk.startCapture());
      if (shot) setScreenshot(shot);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setCapturing(false);
      window.setTimeout(() => inputRef.current?.focus(), 30);
    }
  };

  const submit = async () => {
    if (submitting) return;
    const trimmed = text.trim();
    if (!trimmed && !screenshot) return;
    setSubmitting(true);
    setError(null);

    const isNew = selectedChat === NEW_CHAT_VALUE;
    let provider: ProviderId | undefined;
    let profileId: string | null | undefined;
    if (isNew) {
      if (newTargetKey.startsWith('profile:')) {
        profileId = newTargetKey.slice('profile:'.length);
        provider = 'api';
      } else if (newTargetKey.startsWith('provider:')) {
        provider = newTargetKey.slice('provider:'.length) as ProviderId;
        profileId = null;
      }
    }

    try {
      if (mode === 'overlay') {
        setReplyText('');
        setReplyBusy(true);
        if (!isNew) setReplyChatId(Number(selectedChat));
      }
      const res = await unwrap(
        api.quickAsk.submit({
          text: trimmed,
          chatId: isNew ? null : Number(selectedChat),
          projectId: isNew && projectId !== null ? projectId : undefined,
          provider,
          profileId,
          mode,
          screenshotId: screenshot?.id ?? null,
        }),
      );
      setText('');
      setScreenshot(null);
      setSelectedChat(String(res.chatId));
      void loadTargets(true);
      if (res.mode === 'overlay') {
        setReplyChatId(res.chatId);
        setReplyTitle(res.title);
        // Hydrate snapshot in case fast replies emitted before the listener bound to a new chatId.
        void unwrap(api.chats.snapshot({ chatId: res.chatId, tail: 30 }))
          .then((snap) => {
            setReplyBusy(snap.busy);
            if (snap.draft) {
              setReplyText(snap.draft);
            } else if (!snap.busy) {
              const last = [...snap.items]
                .reverse()
                .find((i) => i.type === 'message' && i.author !== 'affluent' && i.author !== 'app');
              if (last && last.type === 'message') setReplyText(last.text);
            }
          })
          .catch(() => undefined);
      } else {
        setReplyChatId(null);
        setReplyText('');
        setReplyBusy(false);
      }
    } catch (e) {
      setReplyBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  const openReplyInMain = () => {
    const id = replyChatId ?? (selectedChat !== NEW_CHAT_VALUE ? Number(selectedChat) : null);
    if (id === null) return;
    void api.quickAsk.openChat({ chatId: id });
  };

  const stopReply = () => {
    if (replyChatId === null) return;
    void api.chats.interrupt({ chatId: replyChatId });
  };

  const copyReply = () => {
    if (!replyText) return;
    void navigator.clipboard.writeText(replyText).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  const isNew = selectedChat === NEW_CHAT_VALUE;

  return (
    <div className="qa-root" data-testid="quick-ask-overlay">
      <header className="qa-header">
        <div className="qa-brand">
          <BrandMark size={16} />
          <span className="qa-title">Quick Ask</span>
        </div>
        <div className="qa-header-controls">
          <div className="qa-mode-toggle" role="group" aria-label="Where to show the answer">
            <button
              type="button"
              className={`qa-mode-btn${mode === 'overlay' ? ' active' : ''}`}
              aria-pressed={mode === 'overlay'}
              onClick={() => setMode('overlay')}
              data-testid="qa-mode-overlay"
            >
              Show here
            </button>
            <button
              type="button"
              className={`qa-mode-btn${mode === 'chat' ? ' active' : ''}`}
              aria-pressed={mode === 'chat'}
              onClick={() => setMode('chat')}
              data-testid="qa-mode-chat"
            >
              Open chat
            </button>
          </div>
          <button
            type="button"
            className="ghost icon-only small qa-close"
            onClick={() => void api.quickAsk.hide()}
            aria-label="Close Quick Ask"
            title="Close (Esc)"
            data-testid="qa-close"
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      </header>

      <div className="qa-target-bar">
        <label className="qa-target-label">
          <span className="visually-hidden">Target chat</span>
          <select
            className="qa-select"
            value={selectedChat}
            onChange={(e) => setSelectedChat(e.target.value)}
            data-testid="qa-chat-select"
          >
            <option value={NEW_CHAT_VALUE}>+ New chat</option>
            {targets?.chats.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {rec.name(c.title)} ({rec.name(c.projectName)})
              </option>
            ))}
          </select>
        </label>

        {isNew && (
          <>
            {targets && targets.projects.length > 0 && (
              <select
                className="qa-select qa-select-compact"
                aria-label="Project"
                value={projectId ?? ''}
                onChange={(e) => setProjectId(e.target.value ? Number(e.target.value) : null)}
                data-testid="qa-project-select"
              >
                {targets.projects.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {rec.name(p.name)}
                  </option>
                ))}
              </select>
            )}
            <select
              className="qa-select qa-select-compact"
              aria-label="Model"
              value={newTargetKey}
              onChange={(e) => setNewTargetKey(e.target.value)}
              data-testid="qa-model-select"
            >
              <optgroup label="Subscriptions">
                <option value="provider:claude">{MODEL_NAMES.claude}</option>
                <option value="provider:codex">{MODEL_NAMES.codex}</option>
                <option value="provider:gemini">{MODEL_NAMES.gemini}</option>
                <option value="provider:ollama">{MODEL_NAMES.ollama}</option>
              </optgroup>
              {profilesStore.profiles.length > 0 && (
                <optgroup label="Model profiles">
                  {profilesStore.profiles.map((p) => (
                    <option key={p.id} value={`profile:${p.id}`}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </>
        )}
      </div>

      {error && (
        <div className="qa-error" role="alert" data-testid="qa-error">
          <Icon name="alert" size={14} />
          <span>{error}</span>
        </div>
      )}

      <div className="qa-composer">
        <textarea
          ref={inputRef}
          className="qa-textarea"
          rows={3}
          value={text}
          placeholder="Ask Nightport anything..."
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
          data-testid="qa-input"
        />

        {screenshot && (
          <div className="qa-shot-chip" data-testid="qa-screenshot-preview">
            <img src={screenshot.previewDataUrl} alt="Captured region" className="qa-shot-thumb" />
            <div className="qa-shot-meta">
              <span className="qa-shot-name">{screenshot.name}</span>
              <span className="muted small-label">
                {screenshot.width} x {screenshot.height}
              </span>
            </div>
            <button
              type="button"
              className="ghost icon-only small"
              aria-label="Remove screenshot"
              onClick={() => setScreenshot(null)}
              data-testid="qa-screenshot-remove"
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        )}

        <div className="qa-actions">
          <button
            type="button"
            className="secondary small"
            onClick={() => void captureRegion()}
            disabled={capturing}
            data-testid="qa-capture"
          >
            <Icon name="image" size={14} />
            {capturing ? 'Capturing...' : screenshot ? 'Retake region' : 'Capture region'}
          </button>
          <span className="qa-hint muted small-label">Enter to send · Esc to close</span>
          <button
            type="button"
            className="primary small"
            onClick={() => void submit()}
            disabled={submitting || (!text.trim() && !screenshot)}
            data-testid="qa-send"
          >
            <Icon name="send" size={14} />
            {mode === 'chat' ? 'Send & open' : 'Ask'}
          </button>
        </div>
      </div>

      {replyChatId !== null && (
        <section className="qa-reply" data-testid="qa-reply">
          <div className="qa-reply-head">
            <span className="qa-reply-title">{rec.name(replyTitle) || 'Reply'}</span>
            <div className="qa-reply-tools">
              {replyBusy && (
                <button type="button" className="ghost small" onClick={stopReply} data-testid="qa-stop">
                  <Icon name="stop" size={13} />
                  Stop
                </button>
              )}
              {replyText && (
                <button type="button" className="ghost small" onClick={copyReply}>
                  <Icon name={copied ? 'check' : 'copy'} size={13} />
                  {copied ? 'Copied' : 'Copy'}
                </button>
              )}
              <button type="button" className="ghost small" onClick={openReplyInMain} data-testid="qa-open-in-main">
                <Icon name="external" size={13} />
                Open in Nightport
              </button>
            </div>
          </div>
          <div className="qa-reply-body" data-testid="qa-reply-body">
            {replyText ? (
              <FileLinks onError={setError}>
                <LinkChatContext.Provider value={replyChatId}>
                  {replyBusy ? <GrowingMarkdown text={replyText} /> : <Markdown text={replyText} />}
                </LinkChatContext.Provider>
              </FileLinks>
            ) : (
              <span className="muted">{replyBusy ? 'Thinking...' : 'Waiting for reply...'}</span>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

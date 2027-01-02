import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ChatSnapshot,
  ProviderId,
  QuickAskMode,
  QuickAskScreenshot,
  QuickAskSubmitResult,
  QuickAskTargets,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { quickKeys } from '../quickKeys';
import { followChat } from '../chat/follow';
import { quickReply } from '../chat/quickReply';
import { applyEvent } from '../chat/useChat';
import { useRedactor } from '../recording';
import { isReady, useReadiness, withReadiness } from '../aiReady';
import { useAccountGone } from '../answerers';
import { useProfilesStore } from '../public-ui/profilesStore';
import { aiDisplayName } from './chat20/aiPermissions';
import { BrandMark, Icon } from './Icon';
import { FileLinks } from './FileLinks';
import { GrowingMarkdown, Markdown } from './Markdown';
import { LinkChatContext } from './snippetContext';
import { Button, Fold, Segments, Select } from '../ui';
import './quick-question.css';

const NEW_CHAT_VALUE = '__new__';

/**
 * Floating global Quick-Ask overlay window (?window=quick-ask).
 * Opened via the global shortcut (default Ctrl+Alt+Space). Sends a typed prompt and optional
 * screen-region screenshot to an existing chat (last used by default) or a new chat, either
 * streaming the reply directly inside the overlay or opening the chat in the main window.
 */
export function QuickAskOverlay() {
  const readiness = useReadiness();
  const profilesStore = useProfilesStore();
  const accountGone = useAccountGone();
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

  /** What was asked last to be answered here, and where it went: a new one each time, for the same chat too. */
  const [asked, setAsked] = useState<(QuickAskSubmitResult & { again?: boolean }) | null>(null);
  /** That chat as it is now (chat/follow.ts); null until it is read. */
  const [replyChat, setReplyChat] = useState<ChatSnapshot | null>(null);
  const [copied, setCopied] = useState(false);
  /** The chat whose status lines are shown here, and those heard while a question is on its way to one. */
  const askedChat = useRef<number | null>(null);
  const heard = useRef<Map<number, string> | null>(null);

  /** The keys that open it, as they are set; empty when Windows gave them to another app. */
  const [shortcut, setShortcut] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const initializedRef = useRef(false);

  const loadTargets = useCallback(async (preserveSelection: boolean) => {
    try {
      const t = await unwrap(api.quickAsk.targets());
      setTargets(t);
      void unwrap(api.quickAsk.getSettings())
        .then((q) => setShortcut(q.registered ? q.shortcut : ''))
        .catch(() => undefined);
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
      // Nothing is sent to a hidden window, so the chat is read again.
      setAsked((a) => a && { ...a, again: true });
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

  // A status line is in no chat's state, and one can come before the send is over (no key, say): so
  // they are heard from the start.
  useEffect(
    () =>
      api.chats.onEvent(({ chatId, event }) => {
        if (event.kind !== 'notice') return;
        if (heard.current) heard.current.set(chatId, event.text);
        else if (chatId === askedChat.current) setError(event.text);
      }),
    [],
  );

  // The answer, live.
  useEffect(() => {
    askedChat.current = asked && !asked.card ? asked.chatId : null;
    if (!asked || asked.card || asked.chatId === null) return;
    return followChat(
      // Back to my question, however much came after it: else a later one's answer would pass for its own.
      { chatId: asked.chatId, tail: 30, ...(asked.messageId === null ? {} : { reach: asked.messageId }) },
      {
        state: setReplyChat,
        event: (e) => {
          if (e.kind !== 'notice') setReplyChat((s) => s && applyEvent(s, e));
        },
        // Archived or deleted since: its answer goes too, without a word when I only opened Quick Ask.
        failed: (e) => {
          setAsked(null);
          setReplyChat(null);
          if (!asked.again) setError(e instanceof Error ? e.message : String(e));
        },
      },
    );
  }, [asked]);

  // My question has left the chat's queue: which message it is now, if it was sent.
  const queued = asked?.queued ?? null;
  const left = queued !== null && replyChat !== null && !replyChat.queue.some((q) => q.id === queued);
  useEffect(() => {
    if (!left || queued === null) return;
    void unwrap(api.quickAsk.sentAs({ queuedId: queued }))
      .then((messageId) => setAsked((a) => (a?.queued === queued ? { ...a, messageId, queued: null } : a)))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [left, queued]);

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

  const paste = async () => {
    setError(null);
    // The words land where the cursor is, so the box has it first.
    inputRef.current?.focus();
    try {
      const picture = await unwrap(api.quickAsk.paste());
      if (picture) setScreenshot(picture);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const submit = async () => {
    if (submitting) return;
    const trimmed = text.trim();
    if (!trimmed && !screenshot) return;
    setSubmitting(true);
    setError(null);
    heard.current = new Map();
    const shotId = screenshot?.id ?? null;

    const isNew = selectedChat === NEW_CHAT_VALUE;
    let provider: ProviderId | undefined;
    let profileId: string | null | undefined;
    if (isNew) {
      if (newTargetKey.startsWith('profile:')) {
        profileId = newTargetKey.slice('profile:'.length);
        provider = profilesStore.profileById.get(profileId)?.on?.provider ?? 'api';
      } else if (newTargetKey.startsWith('provider:')) {
        provider = newTargetKey.slice('provider:'.length) as ProviderId;
        profileId = null;
      }
    }

    try {
      const res = await unwrap(
        api.quickAsk.submit({
          text: trimmed,
          chatId: isNew ? null : Number(selectedChat),
          projectId: isNew && projectId !== null ? projectId : undefined,
          provider,
          profileId,
          mode,
          screenshotId: shotId,
        }),
      );
      // Only what was sent goes: a command can take a while, and I may have gone on writing.
      setText((t) => (t.trim() === trimmed ? '' : t));
      // A command takes no picture: it stays for the question.
      if (!res.card) setScreenshot((s) => (s?.id === shotId ? null : s));
      if (res.chatId !== null) setSelectedChat(String(res.chatId));
      void loadTargets(true);
      setReplyChat(null);
      setAsked(res.mode === 'overlay' ? res : null);
      askedChat.current = res.mode === 'overlay' && !res.card ? res.chatId : null;
      const early = askedChat.current === null ? undefined : heard.current?.get(askedChat.current);
      if (early) setError(early);
    } catch (e) {
      // The answer before doesn't come back under the reason, unless it is still being written.
      if (!replyChat?.busy) {
        setAsked(null);
        setReplyChat(null);
      }
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      heard.current = null;
      setSubmitting(false);
    }
  };

  // While the next question is on its way, the last answer isn't shown under it.
  const reply = !submitting && asked && replyChat ? quickReply(replyChat, asked) : null;
  const card = submitting ? null : asked?.card;
  const replyBusy = Boolean(reply?.busy);
  /** The chat the answer is in; none for a command typed for a new chat. */
  const replyIn = asked?.chatId ?? null;

  const openReplyInMain = () => {
    if (replyIn !== null) void api.quickAsk.openChat({ chatId: replyIn });
  };

  const stopReply = () => {
    if (replyIn !== null) void api.chats.interrupt({ chatId: replyIn });
  };

  const copyReply = () => {
    if (!reply?.text) return;
    void navigator.clipboard.writeText(reply.text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  const isNew = selectedChat === NEW_CHAT_VALUE;
  const chosen = targets?.chats.find((c) => String(c.id) === selectedChat);

  return (
    <div className="qa-root" data-testid="quick-ask-overlay">
      <header className="qa-header">
        <div className="qa-brand">
          <BrandMark size={16} />
          <h1 className="qa-title">Quick question</h1>
        </div>
        <div className="qa-header-controls">
          {shortcut && <span className="qa-keys">{quickKeys(shortcut)}, from any app</span>}
          <Button
            kind="quiet"
            size="sm"
            icon="x"
            onClick={() => void api.quickAsk.hide()}
            aria-label="Close"
            title="Close (Esc)"
            testId="qa-close"
          />
        </div>
      </header>

      {error && (
        <div className="qa-error" role="alert" data-testid="qa-error">
          <Icon name="alert" size={14} />
          <span>{error}</span>
        </div>
      )}

      <div className="qa-composer">
        <div className="qa-field">
          <textarea
            ref={inputRef}
            className="qa-textarea"
            rows={3}
            value={text}
            placeholder="Ask anything"
            aria-label="Your question"
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              // A copied picture (no words with it) goes with the question.
              if (e.clipboardData.getData('text/plain') || !e.clipboardData.types.includes('Files')) return;
              e.preventDefault();
              void paste();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
            data-testid="qa-input"
          />
          <button
            type="button"
            className="primary qa-send"
            onClick={() => void submit()}
            disabled={submitting || (!text.trim() && !screenshot)}
            aria-label={mode === 'chat' ? 'Send and open the chat' : 'Ask'}
            title={mode === 'chat' ? 'Send and open the chat (Enter)' : 'Ask (Enter)'}
            data-testid="qa-send"
          >
            <Icon name="send" size={17} />
          </button>
        </div>

        {screenshot && (
          <div className="qa-shot-chip" data-testid="qa-screenshot-preview">
            <img
              src={screenshot.previewDataUrl}
              alt="The picture that goes with your question"
              className="qa-shot-thumb"
            />
            <div className="qa-shot-meta">
              <span className="qa-shot-name">{screenshot.name}</span>
              <span className="muted small-label">
                {screenshot.width} x {screenshot.height}, sent with your question
              </span>
            </div>
            <button
              type="button"
              className="ghost icon-only small"
              aria-label="Remove the picture"
              title="Remove the picture"
              onClick={() => setScreenshot(null)}
              data-testid="qa-screenshot-remove"
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        )}

        <div className="qa-actions">
          <Button size="sm" icon="image" onClick={() => void captureRegion()} disabled={capturing} testId="qa-capture">
            {capturing ? 'Pick a part of the screen' : 'Show part of my screen'}
          </Button>
          <Button
            size="sm"
            icon="copy"
            onClick={() => void paste()}
            title="Puts in what you copied: words or a picture"
            testId="qa-paste"
          >
            Use what I copied
          </Button>
          <span className="qa-who">
            {isNew ? (
              <Select
                className="qa-select"
                aria-label="Who answers"
                value={newTargetKey}
                onChange={(e) => setNewTargetKey(e.target.value)}
                data-testid="qa-model-select"
              >
                <optgroup label="Your AIs">
                  {(['claude', 'codex', 'gemini', 'ollama'] as const).map((p) => (
                    <option key={p} value={`provider:${p}`}>
                      {withReadiness(aiDisplayName(p), isReady(readiness, { provider: p }))}
                    </option>
                  ))}
                </optgroup>
                {profilesStore.profileById.size > 0 && (
                  <optgroup label="Your own versions">
                    {[...profilesStore.profiles, ...profilesStore.versions.filter((v) => !accountGone(v))].map((p) => (
                      <option key={p.id} value={`profile:${p.id}`}>
                        {rec.name(p.name)}
                      </option>
                    ))}
                  </optgroup>
                )}
              </Select>
            ) : (
              <span className="qa-goes" title={chosen ? rec.name(chosen.title) : undefined}>
                Goes on in {chosen ? rec.name(chosen.title) : 'your last chat'}
              </span>
            )}
          </span>
        </div>
        <Fold summary="Where it goes, and where you read the answer" testId="qa-where">
          <div className="qa-target-bar">
            <Select
              className="qa-select"
              aria-label="Which chat it goes to"
              value={selectedChat}
              onChange={(e) => setSelectedChat(e.target.value)}
              data-testid="qa-chat-select"
            >
              <option value={NEW_CHAT_VALUE}>A new chat</option>
              {targets?.chats.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {rec.name(c.title)} ({rec.name(c.projectName)})
                </option>
              ))}
            </Select>
            {isNew && targets && targets.projects.length > 0 && (
              <Select
                className="qa-select"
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
              </Select>
            )}
            <Segments<QuickAskMode>
              label="Where you read the answer"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'overlay', label: 'Answer here', testId: 'qa-mode-overlay' },
                { value: 'chat', label: 'Open in a chat', testId: 'qa-mode-chat' },
              ]}
            />
          </div>
        </Fold>
      </div>

      {(asked || (submitting && mode === 'overlay')) && (
        <section className="qa-reply" data-testid="qa-reply">
          <div className="qa-reply-head">
            <span className="qa-reply-title">
              {card ? card.title : (asked && rec.name(replyChat?.chat.title ?? asked.title)) || 'Reply'}
            </span>
            <div className="qa-reply-tools">
              {replyBusy && (
                <button type="button" className="ghost small" onClick={stopReply} data-testid="qa-stop">
                  <Icon name="stop" size={13} />
                  Stop
                </button>
              )}
              {reply?.text && (
                <button type="button" className="ghost small" onClick={copyReply}>
                  <Icon name={copied ? 'check' : 'copy'} size={13} />
                  {copied ? 'Copied' : 'Copy'}
                </button>
              )}
              {replyIn !== null && (
                <button type="button" className="ghost small" onClick={openReplyInMain} data-testid="qa-open-in-main">
                  <Icon name="external" size={13} />
                  Open in Nightport
                </button>
              )}
            </div>
          </div>
          <div className="qa-reply-body" data-testid="qa-reply-body">
            {card ? (
              card.sections.map((s, i) => (
                <div key={i} className="qa-card-part">
                  {s.heading && <strong>{s.heading}</strong>}
                  {s.rows.map((r, j) => (
                    <p key={j}>{r.text}</p>
                  ))}
                  {s.pre && <pre>{s.pre}</pre>}
                  {s.image && <img src={s.image} alt="" />}
                </div>
              ))
            ) : (
              <>
                {replyIn !== null && reply?.text && (
                  <FileLinks onError={setError}>
                    <LinkChatContext.Provider value={replyIn}>
                      {replyBusy ? <GrowingMarkdown text={reply.text} /> : <Markdown text={reply.text} />}
                    </LinkChatContext.Provider>
                  </FileLinks>
                )}
                {reply?.error && (
                  <p className="qa-reply-error" role="alert">
                    {reply.error}
                  </p>
                )}
                {(!reply || reply.note) && <p className="muted">{reply?.note ?? 'Thinking...'}</p>}
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

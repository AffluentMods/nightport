// "Send to another chat": every chat to pick from, the ones beside this one first, with a box to find one by its
// name, folder, model or number. Enter or a click sends it there.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ChatCandidate } from '../../electron/shared/chat-resolver';
import { agoWords } from '../brain/ago';
import { pickChats, sharedTitles, type PickFrom, type PickGroup } from '../chatPick';
import { useRedactor } from '../recording';
import { ChatMark } from './ChatMark';
import { Icon, MODEL_NAMES } from './Icon';
import './chat-picker.css';

/** What happens to the message in that chat. */
const outcome = (c: ChatCandidate) =>
  c.paused
    ? 'Paused: it is kept there until you resume that chat'
    : c.busy
      ? "Working: it waits in that chat's queue"
      : 'Sent there at once';

export function ChatPicker({
  words,
  files,
  from,
  hereName,
  chats,
  sending,
  error,
  onPick,
  onClose,
}: {
  /** The message that goes. */
  words: string;
  files: number;
  from: PickFrom;
  /** The folder or project this chat is in. */
  hereName: string;
  chats: readonly ChatCandidate[];
  sending: boolean;
  /** Why it didn't go: the message is still here, and I can pick again. */
  error: string | null;
  onPick(chat: ChatCandidate): void;
  onClose(): void;
}) {
  const [query, setQuery] = useState('');
  // Nothing is picked until I type or move: Enter on its own sends nowhere. The chat itself is kept, not its row:
  // Enter never sends to another one that came into its place.
  const [picked, setPicked] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  // The box reads the real names; the rows show stand-ins while recording mode is on.
  const r = useRedactor();
  const now = useMemo(() => Date.now(), [chats, query]); // eslint-disable-line react-hooks/exhaustive-deps
  // Each chat's place goes by how it was when the list first had it: no row moves away from under the mouse because
  // a chat started or stopped working.
  const first = useRef(new Map<number, ChatCandidate>());
  const steady = useMemo(
    () =>
      chats.map((c) => {
        const was = first.current.get(c.chatId) ?? c;
        first.current.set(c.chatId, was);
        return { ...c, lastAt: was.lastAt, paused: was.paused };
      }),
    [chats],
  );
  const live = useMemo(() => new Map(chats.map((c) => [c.chatId, c])), [chats]);
  const groups = useMemo(
    () => pickChats(query, from, steady).map((g) => ({ ...g, chats: g.chats.map((c) => live.get(c.chatId) ?? c) })),
    [query, from, steady, live],
  );
  const twice = useMemo(() => sharedTitles(chats), [chats]);
  const rows = groups.flatMap((g) => g.chats);
  const at = rows.findIndex((c) => c.chatId === picked);
  const chosen = rows[at];

  // Focus goes into the box when it opens and back where it was when it closes.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    input.current?.focus();
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);
  // By the arrow keys only: a mouse over a half-shown row must not move the list under it.
  const byKeys = useRef(false);
  useEffect(() => {
    if (byKeys.current) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    byKeys.current = false;
  }, [at, query]);
  const move = (to: number) => {
    byKeys.current = true;
    setPicked(rows[Math.max(0, Math.min(to, rows.length - 1))]?.chatId ?? null);
  };
  const pick = (c: ChatCandidate | undefined) => {
    if (c && !sending) onPick(c);
  };

  const heading = (g: PickGroup) =>
    g.kind === 'here' ? `In ${r.name(hereName)}` : g.kind === 'others' && groups.length > 1 ? 'Other chats' : null;

  const modelOf = (c: ChatCandidate) => {
    const who = c.account ? r.name(c.account) : null;
    if (c.provider === 'api') return who ?? 'Model profile';
    if (c.profileName) return r.name(c.profileName);
    return who ? `${MODEL_NAMES[c.provider]}, ${who}` : MODEL_NAMES[c.provider];
  };
  const row = (c: ChatCandidate, here: boolean) => {
    const i = rows.indexOf(c);
    const about = [
      here && c.folderLabel === hereName ? null : r.name(c.folderLabel),
      modelOf(c),
      c.branch ? r.name(c.branch) : null,
      twice.has(c.title) ? `Chat ${c.chatId}` : null,
    ].filter(Boolean);
    return (
      <div
        key={c.chatId}
        id={`${id}-${i}`}
        role="option"
        aria-selected={i === at}
        className={`pick-row${i === at ? ' selected' : ''}`}
        onMouseMove={() => i !== at && setPicked(c.chatId)}
        onClick={() => pick(c)}
        data-testid={`queue-move-to-${c.chatId}`}
      >
        <ChatMark chat={c} size={16} />
        <span className="pick-main">
          <span className="pick-title">{r.name(c.title)}</span>
          <span className="pick-about">{about.join(' · ')}</span>
        </span>
        <span className={`pick-state${c.paused ? ' paused' : c.busy ? ' busy' : ''}`}>
          {c.paused ? 'Paused' : c.busy ? 'Working' : agoWords(c.lastAt ?? 0, now)}
        </span>
      </div>
    );
  };

  return createPortal(
    <div
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="chat-picker"
    >
      <div
        className="palette pick"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        // The box keeps the caret whatever I click, so the keys go on working.
        onMouseDown={(e) => {
          if (!(e.target as Element).closest('input, button')) e.preventDefault();
        }}
      >
        <div className="pick-head">
          <div className="pick-what">
            <h2 id={`${id}-title`}>Send to another chat</h2>
            <p title={words}>
              {words || 'No words'}
              {files > 0 && ` (${files === 1 ? '1 file' : `${files} files`})`}
            </p>
          </div>
          <button type="button" className="ghost icon-only" aria-label="Cancel" title="Cancel (Esc)" onClick={onClose}>
            <Icon name="x" size={15} />
          </button>
        </div>
        <div className="palette-search">
          <Icon name="search" />
          <input
            ref={input}
            className="text-input"
            value={query}
            placeholder="Find a chat by name, folder, model or number"
            aria-label="Find a chat"
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={chosen ? `${id}-${at}` : undefined}
            spellCheck={false}
            onChange={(e) => {
              const text = e.target.value;
              setQuery(text);
              setPicked(text.trim() ? (pickChats(text, from, steady)[0]?.chats[0]?.chatId ?? null) : null);
              list.current?.scrollTo({ top: 0 });
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') move(at + 1);
              else if (e.key === 'ArrowUp') move(at - 1);
              else if (e.key === 'PageDown') move(at + 6);
              else if (e.key === 'PageUp') move(at - 6);
              else if (e.key === 'Enter') pick(chosen);
              // The box is the one stop: Tab stays in here.
              else if (e.key !== 'Tab') return;
              e.preventDefault();
              e.stopPropagation();
            }}
            data-testid="chat-picker-input"
          />
        </div>
        <div className="pick-list" role="listbox" id={`${id}-list`} aria-label="Chats" ref={list}>
          {groups.map((g) => {
            const title = heading(g);
            return (
              <div key={g.kind} role="group" aria-label={title ?? 'Chats'}>
                {title && (
                  <div className="pick-group" aria-hidden="true">
                    {title}
                  </div>
                )}
                {g.chats.map((c) => row(c, g.kind === 'here'))}
              </div>
            );
          })}
          {rows.length === 0 && (
            <p className="pick-none" role="status">
              {query.trim() ? 'No chat has these words in its name, folder or model.' : 'There is no other chat yet.'}
            </p>
          )}
        </div>
        {error && (
          <p className="pick-error" role="alert" data-testid="chat-picker-error">
            {error}
          </p>
        )}
        <div className="palette-foot pick-foot">
          <span className="pick-outcome" data-testid="chat-picker-outcome">
            {chosen ? outcome(chosen) : rows.length ? 'Pick a chat to send it to' : ''}
          </span>
          <span aria-hidden="true">
            <kbd>Enter</kbd> send
          </span>
          <span aria-hidden="true">
            <kbd>Esc</kbd> cancel
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}

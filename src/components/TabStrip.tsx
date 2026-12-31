import { BulkChats } from './BulkChats';
import { isRemote } from '../remote/bridge';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Chat } from '../../electron/shared/types';
import { useKeybindings } from '../keybindings';
import { useRedactor } from '../recording';
import { ChatMark } from './ChatMark';
import { Icon } from './Icon';
import { useContextMenu } from './ContextMenu';
import type { MenuItem } from './Menu';
import type { ChatActivity } from './Sidebar';

interface Props {
  tabs: Chat[];
  pins: ReadonlySet<number>;
  onMove(from: number, to: number): void;
  onPin(id: number): void;
  activeChatId: number | null;
  splitChatId: number | null;
  activity: Record<number, ChatActivity>;
  onSelect(chatId: number): void;
  onClose(chatId: number): void;
  onCloseOthers(chatId: number): void;
  onCloseSide(chatId: number, side: 'left' | 'right'): void;
  onOpenInSplit(chatId: number): void;
  onToggleSplit(): void;
  onNewChat(): void;
}

/** Browser-style chat tabs across the top of the desktop workspace, with live status dots and split toggle. */
export function TabStrip({
  tabs,
  pins,
  onMove,
  onPin,
  activeChatId,
  splitChatId,
  activity,
  onSelect,
  onClose,
  onCloseOthers,
  onCloseSide,
  onOpenInSplit,
  onToggleSplit,
  onNewChat,
}: Props) {
  const [editing, setEditing] = useState<Chat | null>(null);
  const rec = useRedactor();
  const context = useContextMenu();
  const keys = useKeybindings();
  const dragging = useRef<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  // More tabs than fit scroll sideways: the open one stays in view. Its tab can come a moment after it opens, in
  // place of another one, so it goes by which tabs there are, not how many.
  const which = tabs.map((c) => c.id).join();
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeChatId, which]);

  const hasTabs = tabs.length > 0;
  useEffect(() => {
    const strip = list.current;
    if (!strip) return;
    // A regular mouse wheel should reach the same tabs as a sideways trackpad gesture.
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.deltaX || !e.deltaY) return;
      const unit = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? strip.clientWidth : 1;
      const start = strip.scrollLeft;
      strip.scrollLeft += e.deltaY * unit;
      if (strip.scrollLeft !== start) e.preventDefault();
    };
    strip.addEventListener('wheel', wheel, { passive: false });
    return () => strip.removeEventListener('wheel', wheel);
  }, [hasTabs]);

  if (!hasTabs) return null;

  /** The tab Tab goes to: the open one, or the first on a page without one. The arrows go on from there. */
  const stop = tabs.some((c) => c.id === activeChatId) ? activeChatId : tabs[0]!.id;
  const onTabKey = (e: KeyboardEvent<HTMLElement>, id: number) => {
    // Keys on the cross are its own.
    if (e.target !== e.currentTarget) return;
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      const chat = tabs.find((t) => t.id === id)!;
      context.open(e, rec.name(chat.title), menuFor(chat));
    } else if (e.key === 'Enter' || e.key === ' ') onSelect(id);
    else if (e.key === 'Delete') onClose(id);
    else if (e.ctrlKey && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const target = tabs[tabs.findIndex((t) => t.id === id) + (e.key === 'ArrowLeft' ? -1 : 1)];
      if (target) {
        onMove(id, target.id);
        const tab = e.currentTarget;
        requestAnimationFrame(() => tab.focus());
      }
    } else if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      const all = [...(list.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
      const at = all.indexOf(e.currentTarget);
      const to =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? all.length - 1
            : (at + (e.key === 'ArrowLeft' ? -1 : 1) + all.length) % all.length;
      all[to]?.focus();
    } else return;
    e.preventDefault();
  };

  const menuFor = (c: Chat): MenuItem[] => [
    {
      id: 'split',
      label: splitChatId === c.id ? 'Close split view' : 'Open in split view',
      icon: 'panel',
      disabled: tabs.length < 2 && splitChatId !== c.id,
      run: () => onOpenInSplit(c.id),
    },
    ...(!isRemote ? [{ id: 'edit', label: 'Edit chat', icon: 'settings' as const, run: () => setEditing(c) }] : []),
    {
      id: 'pin',
      label: pins.has(c.id) ? 'Unpin tab' : 'Pin tab',
      icon: 'pin',
      run: () => onPin(c.id),
    },
    {
      id: 'close',
      disabled: pins.has(c.id),
      label: 'Close tab',
      hint: c.id === activeChatId ? keys.closeTab : undefined,
      icon: 'x',
      separatorBefore: true,
      run: () => onClose(c.id),
    },
    {
      id: 'close-others',
      label: 'Close other tabs',
      disabled: !tabs.some((t) => t.id !== c.id && !pins.has(t.id)),
      run: () => onCloseOthers(c.id),
    },
    ...(['left', 'right'] as const).map((side) => {
      const at = tabs.indexOf(c);
      const count = (side === 'left' ? tabs.slice(0, at) : tabs.slice(at + 1)).filter((t) => !pins.has(t.id)).length;
      return {
        id: 'close-' + side,
        label: side === 'left' ? 'Close tabs to the left' : 'Close tabs to the right',
        disabled: count === 0,
        hint: count ? String(count) : undefined,
        run: () => onCloseSide(c.id, side),
      };
    }),
  ];

  return (
    <div className="chat-tabstrip" data-testid="chat-tabstrip">
      {context.menu}
      {editing && (
        <BulkChats
          chats={[editing]}
          busy={(id) => !!(activity[id]?.busy || activity[id]?.waiting || activity[id]?.background)}
          close={() => setEditing(null)}
        />
      )}
      <div className="chat-tabstrip-list" ref={list}>
        <div className="chat-tabs" role="tablist" aria-label="Open chats">
          {tabs.map((c, idx) => {
            const act = activity[c.id];
            const isActive = c.id === activeChatId;
            const isSplit = c.id === splitChatId;
            const stateClass =
              (act?.waiting ?? 0) > 0 ? 'is-waiting' : act?.busy ? 'is-busy' : act?.unseen ? 'is-unseen' : '';
            const shortcutHint = idx < 9 ? ` (Ctrl+${idx + 1})` : '';
            return (
              <div
                key={c.id}
                role="tab"
                draggable
                aria-keyshortcuts="Control+Shift+ArrowLeft Control+Shift+ArrowRight"
                onDragStart={(e) => {
                  dragging.current = c.id;
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('application/x-nightport-tab', String(c.id));
                }}
                onDragOver={(e) => {
                  if (dragging.current === null) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  const from = tabs.findIndex((t) => t.id === dragging.current);
                  e.currentTarget.dataset.drop = from === idx ? '' : from < idx ? 'after' : 'before';
                }}
                onDragLeave={(e) => delete e.currentTarget.dataset.drop}
                onDragEnd={() => {
                  dragging.current = null;
                  list.current?.querySelectorAll('[data-drop]').forEach((el) => el.removeAttribute('data-drop'));
                }}
                onDrop={(e) => {
                  const from = dragging.current;
                  if (from === null) return;
                  e.preventDefault();
                  dragging.current = null;
                  delete e.currentTarget.dataset.drop;
                  onMove(from, c.id);
                }}
                aria-selected={isActive}
                tabIndex={c.id === stop ? 0 : -1}
                className={`chat-tab ${isActive ? 'active' : ''} ${isSplit ? 'in-split' : ''} ${stateClass}`}
                title={`${rec.name(c.title)}${shortcutHint}`}
                data-testid={`chat-tab-${c.id}`}
                onClick={() => onSelect(c.id)}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onClose(c.id);
                  }
                }}
                onContextMenu={(e) => context.open(e, rec.name(c.title), menuFor(c))}
                onKeyDown={(e) => onTabKey(e, c.id)}
              >
                {(act?.waiting ?? 0) > 0 ? (
                  <span className="dot waiting" aria-hidden="true" />
                ) : act?.busy ? (
                  <span className="dot busy" aria-hidden="true" />
                ) : (
                  <ChatMark chat={c} size={13} />
                )}
                <span className="chat-tab-label">{rec.name(c.title)}</span>
                {isSplit && <span className="chat-tab-split-tag">Split</span>}
                {pins.has(c.id) ? (
                  <button
                    type="button"
                    className="chat-tab-close tab-pin"
                    aria-label={'Unpin ' + rec.name(c.title)}
                    title="Unpin tab"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPin(c.id);
                    }}
                  >
                    <Icon name="pin" size={15} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="chat-tab-close"
                    aria-label={`Close ${rec.name(c.title)}`}
                    title={isActive ? `Close tab (${keys.closeTab})` : 'Close tab'}
                    tabIndex={-1}
                    data-testid={`chat-tab-close-${c.id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onClose(c.id);
                    }}
                  >
                    <Icon name="x" size={12} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <button
        type="button"
        className="ghost icon-only chat-tab-add"
        onClick={onNewChat}
        aria-label="New chat tab"
        title={`New chat (${keys.newChat})`}
        data-testid="chat-tab-new"
      >
        <Icon name="plus" size={14} />
      </button>
      {tabs.length >= 2 && (
        <button
          type="button"
          className={`ghost small chat-tabstrip-split ${splitChatId !== null ? 'active' : ''}`}
          aria-pressed={splitChatId !== null}
          onClick={onToggleSplit}
          title={`${splitChatId !== null ? 'Close split view' : 'Two chats side by side'} (${keys.toggleSplit})`}
          data-testid="toggle-split-chat"
        >
          <Icon name="panel" size={14} />
          <span>{splitChatId !== null ? 'Split on' : 'Split'}</span>
        </button>
      )}
    </div>
  );
}

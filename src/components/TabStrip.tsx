import { BulkChats } from './BulkChats';
import { isRemote } from '../remote/bridge';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Chat, HuddleSummary } from '../../electron/shared/types';
import { useKeybindings } from '../keybindings';
import { useRedactor } from '../recording';
import { ChatMark } from './ChatMark';
import { Icon } from './Icon';
import { useContextMenu } from './ContextMenu';
import { Menu, type MenuItem } from './Menu';
import { QuietGlyph } from './Quiet';
import type { ChatActivity } from './Sidebar';

interface Props {
  huddles: HuddleSummary[];
  currentHuddle?: number | null;
  openHuddle(h: HuddleSummary): void;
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

interface OverflowState {
  overflowing: boolean;
  canLeft: boolean;
  canRight: boolean;
}

const NO_OVERFLOW: OverflowState = { overflowing: false, canLeft: false, canRight: false };

/** Scroll only the tab list horizontally so a target tab sits fully inside its visible window. */
function revealTabInStrip(strip: HTMLDivElement, tabEl: HTMLElement | null): void {
  if (!tabEl) return;
  const sRect = strip.getBoundingClientRect();
  const tRect = tabEl.getBoundingClientRect();
  if (sRect.width <= 0 || tRect.width <= 0) return;
  if (tRect.width >= sRect.width) {
    strip.scrollLeft += tRect.left - sRect.left;
    return;
  }
  const pad = Math.min(4, Math.floor((sRect.width - tRect.width) / 2));
  if (tRect.left < sRect.left) {
    strip.scrollLeft -= sRect.left - tRect.left + pad;
  } else if (tRect.right > sRect.right) {
    strip.scrollLeft += tRect.right - sRect.right + pad;
  }
}

/** Browser-style chat tabs across the top of the desktop workspace, with live status dots and split toggle. */
export function TabStrip({
  huddles,
  currentHuddle,
  openHuddle,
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
  const [overflow, setOverflow] = useState<OverflowState>(NO_OVERFLOW);
  const rec = useRedactor();
  const context = useContextMenu();
  const keys = useKeybindings();
  const dragging = useRef<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const lastManualScrollAt = useRef<number>(0);

  const hasTabs = tabs.length > 0 || huddles.length > 0;
  // More tabs than fit scroll sideways: the open one stays in view. Its tab can come a moment after it opens, in
  // place of another one, so it goes by which tabs there are, not how many.
  const which = tabs.map((c) => c.id).join();

  const syncOverflow = useCallback(() => {
    const strip = list.current;
    if (!strip) {
      setOverflow((cur) => (cur.overflowing || cur.canLeft || cur.canRight ? NO_OVERFLOW : cur));
      return;
    }
    const maxScroll = Math.max(0, strip.scrollWidth - strip.clientWidth);
    const next: OverflowState = {
      overflowing: maxScroll > 1,
      canLeft: strip.scrollLeft > 1,
      canRight: maxScroll > 1 && strip.scrollLeft < maxScroll - 1,
    };
    setOverflow((cur) =>
      cur.overflowing === next.overflowing && cur.canLeft === next.canLeft && cur.canRight === next.canRight
        ? cur
        : next,
    );
  }, []);

  const revealActive = useCallback(() => {
    const strip = list.current;
    if (!strip) return;
    const activeEl = strip.querySelector<HTMLElement>('[aria-selected="true"]');
    revealTabInStrip(strip, activeEl);
    syncOverflow();
  }, [syncOverflow]);

  useEffect(() => {
    lastManualScrollAt.current = 0;
    revealActive();
    // Run a second check on the next frame in case sibling controls (huddle pill, split badge, overflow buttons)
    // just changed width during the same commit.
    const raf = requestAnimationFrame(revealActive);
    return () => cancelAnimationFrame(raf);
  }, [activeChatId, splitChatId, which, huddles.length, overflow.overflowing, revealActive]);

  useEffect(() => {
    const strip = list.current;
    if (!strip) return;
    let pendingRaf = 0;
    const scheduleReveal = (force: boolean) => {
      if (!force && Date.now() - lastManualScrollAt.current < 1500) {
        syncOverflow();
        return;
      }
      if (pendingRaf) return;
      pendingRaf = requestAnimationFrame(() => {
        pendingRaf = 0;
        revealActive();
      });
    };
    const onScroll = () => syncOverflow();
    const onResize = () => {
      lastManualScrollAt.current = 0;
      scheduleReveal(true);
    };
    strip.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);

    // Observe the scroll container, its parent bar, and every tab element so indicator/title/Split-tag
    // width changes also keep the active tab scrolled cleanly into view.
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((entries) => {
            const containerResized = entries.some((e) => e.target === strip || e.target === strip.parentElement);
            scheduleReveal(containerResized);
          })
        : null;
    const observeTabs = () => {
      if (!ro) return;
      ro.disconnect();
      ro.observe(strip);
      if (strip.parentElement) ro.observe(strip.parentElement);
      strip.querySelectorAll<HTMLElement>('[role="tab"]').forEach((tabEl) => ro.observe(tabEl));
    };
    observeTabs();

    const mo =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => {
            observeTabs();
            scheduleReveal(false);
          })
        : null;
    mo?.observe(strip, { childList: true, subtree: true, characterData: true });

    // A regular mouse wheel should reach the same tabs as a sideways trackpad gesture.
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.deltaX || !e.deltaY) return;
      const unit = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? strip.clientWidth : 1;
      const start = strip.scrollLeft;
      strip.scrollLeft += e.deltaY * unit;
      if (strip.scrollLeft !== start) {
        lastManualScrollAt.current = Date.now();
        e.preventDefault();
        syncOverflow();
      }
    };
    strip.addEventListener('wheel', wheel, { passive: false });
    return () => {
      if (pendingRaf) cancelAnimationFrame(pendingRaf);
      mo?.disconnect();
      ro?.disconnect();
      strip.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      strip.removeEventListener('wheel', wheel);
    };
  }, [hasTabs, which, revealActive, syncOverflow]);

  if (!hasTabs) return null;

  const scrollStripBy = (dir: -1 | 1) => {
    const strip = list.current;
    if (!strip) return;
    lastManualScrollAt.current = Date.now();
    const step = Math.max(140, Math.round(strip.clientWidth * 0.65));
    strip.scrollLeft += dir * step;
    syncOverflow();
  };

  /** The tab Tab goes to: the open one, or the first on a page without one. The arrows go on from there. */
  const stop = tabs.some((c) => c.id === activeChatId) ? activeChatId : tabs[0]?.id;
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
        requestAnimationFrame(() => {
          tab.focus();
          if (list.current) revealTabInStrip(list.current, tab);
          syncOverflow();
        });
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
      const nextTab = all[to];
      if (nextTab) {
        nextTab.focus();
        if (list.current) revealTabInStrip(list.current, nextTab);
        syncOverflow();
      }
    } else return;
    e.preventDefault();
  };

  const room = huddles[0];
  const status = (h: HuddleSummary) =>
    h.ready ? 'Needs you' : h.paused ? 'Paused' : h.status === 'running' ? 'Live' : 'Over';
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

  const overflowItems: MenuItem[] = tabs.map((c) => {
    const hints: string[] = [];
    if (c.id === activeChatId) hints.push('Active');
    if (c.id === splitChatId) hints.push('Split');
    if (pins.has(c.id)) hints.push('Pinned');
    return {
      id: `tab-${c.id}`,
      label: rec.name(c.title),
      hint: hints.join(', ') || undefined,
      run: () => onSelect(c.id),
    };
  });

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
      {room && (
        <div className="top-rooms">
          <button
            type="button"
            className="ghost small top-room"
            data-testid="top-huddle"
            aria-current={room.id === currentHuddle ? 'page' : undefined}
            title={`Talk it over: ${status(room)} - ${rec.name(room.topic)}`}
            onClick={() => openHuddle(room)}
          >
            <Icon name="opinion" size={15} />
            <span className="top-room-status">{status(room)}</span>
            <strong>{rec.name(room.topic)}</strong>
          </button>
          {huddles.length > 1 && (
            <Menu
              align="start"
              label="All talks going on"
              items={huddles.map((h) => ({
                id: String(h.id),
                label: rec.name(h.topic),
                hint: status(h),
                run: () => openHuddle(h),
              }))}
            >
              +{huddles.length - 1}
            </Menu>
          )}
        </div>
      )}
      {overflow.overflowing && (
        <button
          type="button"
          className="ghost icon-only chat-tabstrip-nav"
          aria-label="Scroll tabs left"
          title="Scroll tabs left"
          disabled={!overflow.canLeft}
          data-testid="chat-tabs-scroll-left"
          onClick={() => scrollStripBy(-1)}
        >
          <Icon name="chevronLeft" size={14} />
        </button>
      )}
      <div className="chat-tabstrip-list" ref={list}>
        <div className="chat-tabs" role="tablist" aria-label="Open chats">
          {tabs.map((c, idx) => {
            const act = activity[c.id];
            const isActive = c.id === activeChatId;
            const isSplit = c.id === splitChatId;
            const stateClass =
              (act?.waiting ?? 0) > 0
                ? 'is-waiting'
                : act?.quiet
                  ? ''
                  : act?.busy
                    ? 'is-busy'
                    : act?.unseen
                      ? 'is-unseen'
                      : '';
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
                ) : act?.quiet ? (
                  <QuietGlyph since={act.quiet} testId={`tab-quiet-${c.id}`} />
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
      {overflow.overflowing && (
        <>
          <button
            type="button"
            className="ghost icon-only chat-tabstrip-nav"
            aria-label="Scroll tabs right"
            title="Scroll tabs right"
            disabled={!overflow.canRight}
            data-testid="chat-tabs-scroll-right"
            onClick={() => scrollStripBy(1)}
          >
            <Icon name="chevronRight" size={14} />
          </button>
          <Menu
            align="end"
            label="All open tabs"
            className="ghost small chat-tabstrip-overflow"
            testId="chat-tabs-overflow"
            items={overflowItems}
          >
            <Icon name="chevronDown" size={13} />
            <span>{tabs.length}</span>
          </Menu>
        </>
      )}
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

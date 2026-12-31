import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { useMenuPage, type MenuItem } from './Menu';

// A right-click menu: the same items and keys as Menu (arrow keys, Home and End move, Enter or Space
// picks, Esc closes), opened at the pointer, or under the row when it's opened from the keyboard
// (Shift+F10 or the Menu key). It's placed against the window and kept inside it.

interface Open {
  x: number;
  y: number;
  label: string;
  items: MenuItem[];
  /** What had focus, to give it back on Esc. */
  from: HTMLElement | null;
}

/** A context menu for a list of rows: `open` from onContextMenu (or a key), and render `menu` once. */
export function useContextMenu(): {
  open(e: React.MouseEvent | React.KeyboardEvent, label: string, items: MenuItem[]): void;
  /** Opened at a point, for a menu that isn't on a React row (the text boxes' menu). */
  openAt(x: number, y: number, label: string, items: MenuItem[], from: HTMLElement | null): void;
  menu: ReactNode;
} {
  const [state, setState] = useState<Open | null>(null);
  const openAt = useCallback(
    (x: number, y: number, label: string, items: MenuItem[], from: HTMLElement | null) =>
      setState({ x, y, label, items, from }),
    [],
  );
  const open = useCallback((e: React.MouseEvent | React.KeyboardEvent, label: string, items: MenuItem[]) => {
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget as HTMLElement;
    let x: number;
    let y: number;
    if ('clientX' in e && (e.clientX || e.clientY)) {
      x = e.clientX;
      y = e.clientY;
    } else {
      const r = target.getBoundingClientRect();
      x = r.left + 16;
      y = r.bottom;
    }
    setState({ x, y, label, items, from: target });
  }, []);
  const menu = state ? (
    <ContextMenuView key={`${state.x}:${state.y}:${state.label}`} {...state} onClose={() => setState(null)} />
  ) : null;
  return { open, openAt, menu };
}

/** Opens the row's menu from the keyboard, as a right-click would. */
export const isMenuKey = (e: React.KeyboardEvent) => e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey);

function ContextMenuView({ x, y, label, items, from, onClose }: Open & { onClose(): void }) {
  const { visible, expanded, toggle, reset } = useMenuPage(items);
  const list = useRef<HTMLUListElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const close = (giveBack = true) => {
    onClose();
    if (giveBack) from?.focus();
  };

  useLayoutEffect(() => {
    if (!list.current) return;
    const m = list.current.getBoundingClientRect();
    setPos({
      top: Math.max(8, Math.min(y, window.innerHeight - m.height - 8)),
      left: Math.max(8, Math.min(x, window.innerWidth - m.width - 8)),
    });
  }, [x, y, expanded]);

  const placed = pos !== null;
  useLayoutEffect(() => {
    if (placed) list.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [placed, expanded]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!list.current?.contains(e.target as Node)) close(false);
    };
    const onAway = () => close(false);
    // My scrolling closes it; the chat scrolling itself (an answer still coming in) doesn't.
    const onWheel = (e: WheelEvent) => {
      if (!list.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onAway);
    window.addEventListener('wheel', onWheel, { capture: true, passive: true });
    window.addEventListener('blur', onAway);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onAway);
      window.removeEventListener('wheel', onWheel, { capture: true });
      window.removeEventListener('blur', onAway);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e: React.KeyboardEvent) => {
    const enabledItems = visible.filter((item) => !item.disabled);
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const go = (n: number) => buttons[(n + buttons.length) % buttons.length]?.focus();
    if (expanded && (e.key === 'ArrowLeft' || e.key === 'Escape')) reset();
    else if (!expanded && e.key === 'ArrowRight' && enabledItems[i] === toggle) toggle.run();
    else if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(buttons.length - 1);
    else if (e.key === 'Escape') close();
    else if (e.key === 'Tab') close(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <ul
      ref={list}
      className="menu"
      role="menu"
      aria-label={label}
      style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden', top: 0, left: 0 }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      data-testid="context-menu"
    >
      {visible.map((item) => (
        <li key={item.id} role="none" className={item.separatorBefore ? 'menu-separator' : undefined}>
          <button
            type="button"
            role="menuitem"
            className={`menu-item ${item.danger ? 'danger' : ''}`}
            disabled={item.disabled}
            onClick={() => {
              if (item === toggle) return item.run();
              close(false);
              item.run();
            }}
            data-testid={item.testId}
          >
            {item.icon && <Icon name={item.icon} size={15} />}
            <span className="menu-label">{item.label}</span>
            {item.hint && <span className="menu-hint">{item.hint}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

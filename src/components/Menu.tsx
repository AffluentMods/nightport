import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

// A menu behind a button (WAI-ARIA menu button): arrow keys, Home and End move, Enter or Space
// picks, Esc closes and gives focus back to the button. It's placed against the window, so a
// scrolling sidebar can't clip it, and flips above the button when there's no room below.

export interface MenuItem {
  id: string;
  label: string;
  icon?: IconName;
  /** Shown dimmed on the right, like a shortcut. */
  hint?: string;
  /** One plain line under the label: what it does. */
  detail?: string;
  danger?: boolean;
  disabled?: boolean;
  /** A line above this item. */
  separatorBefore?: boolean;
  testId?: string;
  secondary?: boolean;
  run(): void;
}

// Keep secondary actions one step away in both the pointer and button menus.
export function useMenuPage(items: MenuItem[]) {
  const [more, setMore] = useState(false);
  const secondary = items.filter((i) => i.secondary);
  const expanded = more && secondary.length > 0;
  const toggle: MenuItem = expanded
    ? { id: 'page-back', label: 'Back', icon: 'chevronLeft', run: () => setMore(false) }
    : { id: 'page-more', label: 'More actions', hint: '\u203a', run: () => setMore(true) };
  const visible = !secondary.length
    ? items
    : expanded
      ? [toggle, ...secondary]
      : [...items.filter((i) => !i.secondary), toggle];
  return { visible, expanded, toggle, reset: () => setMore(false) };
}

interface Props {
  /** The button's accessible name, also its tooltip. */
  label: string;
  items: MenuItem[];
  /** What the button shows; an icon-only "more" button by default. */
  children?: ReactNode;
  className?: string;
  testId?: string;
  /** Which edge of the button the menu lines up with. */
  align?: 'start' | 'end';
}

export function Menu({ label, items, children, className, testId, align = 'end' }: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const { visible, expanded, toggle, reset } = useMenuPage(items);
  const list = useRef<HTMLUListElement>(null);

  const close = (focusButton = true) => {
    reset();
    setOpen(false);
    setPos(null);
    if (focusButton) button.current?.focus();
  };

  // Place it once it has a size: below the button, or above when it would run off the window.
  useLayoutEffect(() => {
    if (!open || !button.current || !list.current) return;
    const b = button.current.getBoundingClientRect();
    const m = list.current.getBoundingClientRect();
    const below = b.bottom + 4;
    const top = below + m.height > window.innerHeight - 8 ? Math.max(8, b.top - 4 - m.height) : below;
    const left = align === 'end' ? b.right - m.width : b.left;
    setPos({ top, left: Math.min(Math.max(8, left), window.innerWidth - m.width - 8) });
  }, [open, align, expanded]);

  // Focus goes to the first item once it's placed: while it's hidden for measuring, it can't take focus.
  const placed = pos !== null;
  useLayoutEffect(() => {
    if (open && placed) list.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [open, placed, expanded]);

  useEffect(() => {
    if (!open) return;
    const at = button.current?.getBoundingClientRect();
    const onDown = (e: MouseEvent) => {
      if (!list.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) close(false);
    };
    const onResize = () => close(false);
    // Placed against the window: when whatever holds the button scrolls, the menu would be left
    // adrift, so it closes. Other scrolling (a transcript streaming beside it) leaves it open, and so
    // does a scroll that left the button where it was: one from just before the click, or the browser
    // making up for a row above that changed.
    const onScroll = (e: Event) => {
      if (!(e.target instanceof Node) || !button.current || !e.target.contains(button.current)) return;
      const now = button.current.getBoundingClientRect();
      if (!at || Math.abs(now.top - at.top) > 2 || Math.abs(now.left - at.left) > 2) close(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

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
    <>
      <button
        ref={button}
        type="button"
        className={className ?? 'ghost icon-only'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={children ? undefined : label}
        title={label}
        onClick={() => (open ? close() : setOpen(true))}
        data-testid={testId}
      >
        {children ?? <Icon name="more" />}
      </button>
      {open && (
        <ul
          ref={list}
          className="menu"
          role="menu"
          aria-label={label}
          style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden' }}
          onKeyDown={onKeyDown}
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
                  close();
                  item.run();
                }}
                data-testid={item.testId}
              >
                {item.icon && <Icon name={item.icon} size={15} />}
                <span className="menu-label">
                  {item.label}
                  {item.detail && <span className="menu-detail">{item.detail}</span>}
                </span>
                {item.hint && <span className="menu-hint">{item.hint}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

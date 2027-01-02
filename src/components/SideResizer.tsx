// The edge between a chat and its side panel (Files, Changes): drag it, or use the arrow keys, to
// give the panel more or less of the width; double-click puts it back. Each panel remembers its own
// share of the chat's width.
import { useRef, useState, type RefObject } from 'react';

const MIN = 0.2;
const MAX = 0.8;
const clampShare = (f: number) => Math.min(MAX, Math.max(MIN, f));

/** A side panel's share of the chat's width, kept across chats and restarts; and what it starts at. */
export function useSideShare(key: string, fallback: number): [number, (f: number) => void, fallback: number] {
  const storageKey = `nightport:side-share:${key}`;
  const [share, setShare] = useState(() => {
    const saved = Number(localStorage.getItem(storageKey));
    return saved > 0 ? clampShare(saved) : fallback;
  });
  const set = (f: number) => {
    const v = clampShare(f);
    setShare(v);
    localStorage.setItem(storageKey, String(v));
  };
  return [share, set, fallback];
}

export function SideResizer({
  share,
  fallback,
  label,
  container,
  onShare,
  axis = 'side',
}: {
  share: number;
  fallback: number;
  /** What the panel is, for screen readers ("Files"). */
  label: string;
  /** The row the chat and the panel share. */
  container: RefObject<HTMLElement | null>;
  onShare(f: number): void;
  /** 'bottom' for a panel under the chat, dragged up and down. */
  axis?: 'side' | 'bottom';
}) {
  const bottom = axis === 'bottom';
  const [dragging, setDragging] = useState(false);
  const self = useRef<HTMLDivElement>(null);
  // The panel's width is a share of the row's; it ends where the panel does (the rail can sit past it).
  const shareAt = (x: number, y: number) => {
    const box = container.current?.getBoundingClientRect();
    if (bottom) return box && box.height > 0 ? (box.bottom - y) / box.height : share;
    const panel = self.current?.nextElementSibling?.getBoundingClientRect();
    const right = panel && panel.width > 0 ? panel.right : box?.right;
    return box && box.width > 0 && right !== undefined ? (right - x) / box.width : share;
  };
  return (
    <div
      ref={self}
      role="separator"
      aria-orientation={bottom ? 'horizontal' : 'vertical'}
      aria-label={`Resize ${label}`}
      aria-valuemin={MIN * 100}
      aria-valuemax={MAX * 100}
      aria-valuenow={Math.round(share * 100)}
      tabIndex={0}
      title={
        bottom
          ? 'Drag to resize; double-click for its usual height'
          : 'Drag to resize; double-click for its usual width'
      }
      className={`${bottom ? 'terminal-resizer' : 'side-resizer'}${dragging ? ' dragging' : ''}`}
      data-testid={bottom ? 'terminal-resizer' : 'side-resizer'}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (dragging) onShare(shareAt(e.clientX, e.clientY));
      }}
      onPointerUp={(e) => {
        e.currentTarget.releasePointerCapture(e.pointerId);
        setDragging(false);
      }}
      onPointerCancel={() => setDragging(false)}
      onDoubleClick={() => onShare(fallback)}
      onKeyDown={(e) => {
        // Left widens the panel (the edge moves left), right narrows it; up and down for one below.
        if (e.key === (bottom ? 'ArrowUp' : 'ArrowLeft')) onShare(share + 0.02);
        else if (e.key === (bottom ? 'ArrowDown' : 'ArrowRight')) onShare(share - 0.02);
        else if (e.key === 'Home') onShare(MAX);
        else if (e.key === 'End') onShare(MIN);
        else return;
        e.preventDefault();
      }}
    />
  );
}

// The edge between a chat and its side panel (Files, Changes): drag it, or use the arrow keys, to
// give the panel more or less of the width; double-click puts it back. Each panel remembers its own
// share of the chat's width.
import { useState, type RefObject } from 'react';

const MIN = 0.2;
const MAX = 0.8;
const clampShare = (f: number) => Math.min(MAX, Math.max(MIN, f));

/** A side panel's share of the chat's width, kept across chats and restarts. */
export function useSideShare(key: string, fallback: number): [number, (f: number) => void] {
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
  return [share, set];
}

export function SideResizer({
  share,
  fallback,
  label,
  container,
  onShare,
}: {
  share: number;
  fallback: number;
  /** What the panel is, for screen readers ("Files"). */
  label: string;
  /** The row the chat and the panel share. */
  container: RefObject<HTMLElement | null>;
  onShare(f: number): void;
}) {
  const [dragging, setDragging] = useState(false);
  const shareAt = (x: number) => {
    const box = container.current?.getBoundingClientRect();
    return box && box.width > 0 ? (box.right - x) / box.width : share;
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label}`}
      aria-valuemin={MIN * 100}
      aria-valuemax={MAX * 100}
      aria-valuenow={Math.round(share * 100)}
      tabIndex={0}
      title="Drag to resize; double-click for half and half"
      className={`side-resizer${dragging ? ' dragging' : ''}`}
      data-testid="side-resizer"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (dragging) onShare(shareAt(e.clientX));
      }}
      onPointerUp={(e) => {
        e.currentTarget.releasePointerCapture(e.pointerId);
        setDragging(false);
      }}
      onPointerCancel={() => setDragging(false)}
      onDoubleClick={() => onShare(fallback)}
      onKeyDown={(e) => {
        // Left widens the panel (the edge moves left), right narrows it.
        if (e.key === 'ArrowLeft') onShare(share + 0.02);
        else if (e.key === 'ArrowRight') onShare(share - 0.02);
        else if (e.key === 'Home') onShare(MAX);
        else if (e.key === 'End') onShare(MIN);
        else return;
        e.preventDefault();
      }}
    />
  );
}

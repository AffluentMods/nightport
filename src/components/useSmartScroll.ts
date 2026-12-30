import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/** Distance from the bottom (px) at which scrolling up detaches from auto-follow. */
export const DETACH_GAP = 80;
/** Distance from the bottom (px) at which scrolling back down re-attaches auto-follow. */
export const REATTACH_GAP = 24;
/** How long a smooth scroll to the latest may take (ms); what arrives meanwhile waits for its end. */
const SMOOTH_MS = 700;

export interface SmartScrollOptions {
  /** Initial follow state on mount (false when restoring a saved mid-history spot). */
  initialFollowing?: boolean;
  /** Called when the user scrolls back to the bottom or jumps to latest. */
  onCatchUp?(): void;
  /** Called when user scrolling detaches from live follow. */
  onDetach?(): void;
  /** Called on user scroll/wheel/key/pointer interaction (e.g. to cancel post-restore layout pin). */
  onUserInteract?(): void;
}

export interface SmartScroll {
  containerRef: React.RefObject<HTMLDivElement | null>;
  bottomRef: React.RefObject<HTMLDivElement | null>;
  isFollowing: boolean;
  hasNew: boolean;
  followingRef: React.RefObject<boolean>;
  hasNewRef: React.RefObject<boolean>;
  follow(on: boolean): void;
  markNew(): void;
  toLatest(smooth?: boolean): void;
  /** Programmatically restores `scrollTop` without triggering false user-scroll detection. */
  restoreScroll(top: number, followAfter: boolean): void;
  syncScroll(): void;
  scrollProps: {
    onScroll: (e: React.UIEvent<HTMLDivElement>) => void;
    onWheel: (e: React.WheelEvent<HTMLDivElement>) => void;
    onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
    onPointerDown: () => void;
  };
}

/**
 * Discord-like scroll following for chats and huddles: stays locked to the bottom while you are near
 * the bottom, keeps your reading position once you scroll up a decent distance (wheel, trackpad,
 * scrollbar drag/click, or keyboard), and tracks unread arrivals until you jump or scroll back down.
 */
export function useSmartScroll(options?: SmartScrollOptions): SmartScroll {
  const initialFollowing = options?.initialFollowing ?? true;
  const containerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const followingRef = useRef(initialFollowing);
  const [isFollowing, setIsFollowing] = useState(initialFollowing);
  const hasNewRef = useRef(false);
  const [hasNew, setHasNew] = useState(false);
  const pointerDown = useRef(false);
  const lastTop = useRef(0);
  const smoothUntil = useRef(0);
  const settle = useRef(0);
  const onCatchUpRef = useRef(options?.onCatchUp);
  onCatchUpRef.current = options?.onCatchUp;
  const onDetachRef = useRef(options?.onDetach);
  onDetachRef.current = options?.onDetach;
  const onUserInteractRef = useRef(options?.onUserInteract);
  onUserInteractRef.current = options?.onUserInteract;

  const setUnread = useCallback((v: boolean) => {
    hasNewRef.current = v;
    setHasNew(v);
  }, []);

  const follow = useCallback(
    (on: boolean) => {
      followingRef.current = on;
      setIsFollowing(on);
      if (on) setUnread(false);
    },
    [setUnread],
  );

  const markNew = useCallback(() => {
    if (!followingRef.current) setUnread(true);
  }, [setUnread]);

  const selectingHere = () => {
    const sel = window.getSelection();
    return Boolean(sel && !sel.isCollapsed && sel.anchorNode && containerRef.current?.contains(sel.anchorNode));
  };

  useEffect(() => {
    const up = () => {
      pointerDown.current = false;
    };
    window.addEventListener('pointerup', up);
    // A finger that starts to scroll ends its pointer this way, with no pointerup.
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, []);

  const syncScroll = useCallback(() => {
    if (!followingRef.current || pointerDown.current || selectingHere()) return;
    const el = containerRef.current;
    if (!el) return;
    smoothUntil.current = 0;
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
  }, []);

  const toLatest = useCallback(
    (smooth = false) => {
      onCatchUpRef.current?.();
      follow(true);
      const el = containerRef.current;
      if (!el) return;
      if (smooth) {
        smoothUntil.current = performance.now() + SMOOTH_MS;
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        // What arrived on the way down made the chat longer than where that scroll ends: the rest of
        // the way, also when nothing more comes in to pin it.
        clearTimeout(settle.current);
        settle.current = window.setTimeout(syncScroll, SMOOTH_MS + 50);
      } else {
        smoothUntil.current = 0;
        clearTimeout(settle.current);
        el.scrollTop = el.scrollHeight;
        lastTop.current = el.scrollTop;
      }
    },
    [follow, syncScroll],
  );

  const restoreScroll = useCallback(
    (top: number, followAfter: boolean) => {
      smoothUntil.current = 0;
      clearTimeout(settle.current);
      follow(followAfter);
      const el = containerRef.current;
      if (!el) return;
      el.scrollTop = top;
      lastTop.current = el.scrollTop;
    },
    [follow],
  );

  // What arrives after the jump to the bottom (code highlighting, a picture, the reply bar under the
  // last answer, the message box growing) makes the chat taller or its view shorter, which left it a
  // little above the bottom. While following, any change in size keeps it pinned to the bottom.
  const el = containerRef.current;
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const pin = () => {
      if (!followingRef.current || pointerDown.current || selectingHere()) return;
      if (performance.now() < smoothUntil.current) return;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 1) return;
      el.scrollTop = el.scrollHeight;
      lastTop.current = el.scrollTop;
    };
    const ro = new ResizeObserver(pin);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    // Steps added later are watched too.
    const mo = new MutationObserver((changes) => {
      for (const c of changes) for (const n of Array.from(c.addedNodes)) if (n instanceof Element) ro.observe(n);
      pin();
    });
    mo.observe(el, { childList: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [el]); // eslint-disable-line react-hooks/exhaustive-deps

  const onScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget;
      const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
      const moved = el.scrollTop !== lastTop.current;
      const scrolledUp = el.scrollTop < lastTop.current;
      lastTop.current = el.scrollTop;
      if (moved) onUserInteractRef.current?.();
      if (gap <= REATTACH_GAP) {
        smoothUntil.current = 0;
        if (!followingRef.current) {
          follow(true);
          onCatchUpRef.current?.();
        } else {
          setUnread(false);
        }
      } else if (performance.now() > smoothUntil.current && gap >= DETACH_GAP && (scrolledUp || pointerDown.current)) {
        if (followingRef.current) {
          follow(false);
          onDetachRef.current?.();
        }
      }
    },
    [follow, setUnread],
  );

  const onWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      onUserInteractRef.current?.();
      const el = e.currentTarget;
      if (e.deltaY < 0 && el.scrollHeight > el.clientHeight + 2) {
        smoothUntil.current = 0;
        const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
        if (gap + Math.abs(e.deltaY) >= DETACH_GAP && followingRef.current) {
          follow(false);
          onDetachRef.current?.();
        }
      }
    },
    [follow],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (
        e.key === 'PageUp' ||
        e.key === 'ArrowUp' ||
        e.key === 'Home' ||
        e.key === 'PageDown' ||
        e.key === 'ArrowDown' ||
        e.key === 'End'
      ) {
        onUserInteractRef.current?.();
      }
      if (e.key === 'PageUp' || e.key === 'ArrowUp' || e.key === 'Home') {
        smoothUntil.current = 0;
        const el = e.currentTarget;
        const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
        if (el.scrollHeight > el.clientHeight + DETACH_GAP && (e.key !== 'ArrowUp' || gap >= DETACH_GAP)) {
          if (followingRef.current) {
            follow(false);
            onDetachRef.current?.();
          }
        }
      }
    },
    [follow],
  );

  const onPointerDown = useCallback(() => {
    pointerDown.current = true;
    onUserInteractRef.current?.();
  }, []);

  const scrollProps = useMemo(
    () => ({ onScroll, onWheel, onKeyDown, onPointerDown }),
    [onScroll, onWheel, onKeyDown, onPointerDown],
  );

  return useMemo(
    () => ({
      containerRef,
      bottomRef,
      isFollowing,
      hasNew,
      followingRef,
      hasNewRef,
      follow,
      markNew,
      toLatest,
      restoreScroll,
      syncScroll,
      scrollProps,
    }),
    [isFollowing, hasNew, follow, markNew, toLatest, restoreScroll, syncScroll, scrollProps],
  );
}

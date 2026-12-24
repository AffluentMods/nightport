// Pure toast auto-hide timer controller + React hook.
// Product-neutral (no Electron imports) so shared cores can reuse it directly.
// Rules:
// - Any toast offering Undo or reporting an error NEVER auto-hides (stays until used, dismissed, or replaced).
// - Any auto-hiding toast pauses while hovered OR focused (tracked independently), and while the
//   window is hidden or minimized, and resumes with its remaining time only once none of those hold.
import { useEffect, useMemo, useRef } from 'react';
import type { FocusEvent } from 'react';

export interface ToastTimerClock {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

const DEFAULT_CLOCK: ToastTimerClock = {
  now: () => Date.now(),
  setTimer: (fn, ms) => window.setTimeout(fn, ms),
  clearTimer: (handle) => window.clearTimeout(handle as number),
};

export interface ToastTimerOptions {
  /** Total visible time before auto-hiding (ignored when hasUndo or isError is true). */
  durationMs: number;
  /** Undo-bearing toasts never auto-hide: they stay until used, dismissed, or replaced. */
  hasUndo: boolean;
  /** Error toasts never auto-hide so users have time to read and act on errors. */
  isError?: boolean;
  onExpire(): void;
  clock?: ToastTimerClock;
}

export class ToastTimer {
  private readonly clock: ToastTimerClock;
  private readonly persistent: boolean;
  private readonly onExpire: () => void;
  private remainingMs: number;
  private startedAt: number | null = null;
  private handle: unknown = null;
  private hovered = false;
  private focused = false;
  private hidden = false;
  private cancelled = false;
  private expired = false;

  constructor(opts: ToastTimerOptions) {
    this.clock = opts.clock ?? DEFAULT_CLOCK;
    this.persistent = opts.hasUndo || Boolean(opts.isError);
    this.onExpire = opts.onExpire;
    this.remainingMs = this.persistent ? Number.POSITIVE_INFINITY : Math.max(0, opts.durationMs);
  }

  get remaining(): number {
    if (this.persistent) return Number.POSITIVE_INFINITY;
    if (this.startedAt !== null) {
      return Math.max(0, this.remainingMs - Math.max(0, this.clock.now() - this.startedAt));
    }
    return this.remainingMs;
  }

  get paused(): boolean {
    return this.hovered || this.focused || this.hidden;
  }

  get running(): boolean {
    return this.handle !== null;
  }

  start(): void {
    if (this.persistent || this.cancelled || this.expired) return;
    if (this.paused) return;
    this.arm();
  }

  setHovered(hovered: boolean): void {
    if (this.hovered === hovered) return;
    this.hovered = hovered;
    this.sync();
  }

  setFocused(focused: boolean): void {
    if (this.focused === focused) return;
    this.focused = focused;
    this.sync();
  }

  /** The window is hidden or minimized: nobody can read the toast, so its time doesn't run. */
  setHidden(hidden: boolean): void {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    this.sync();
  }

  cancel(): void {
    this.cancelled = true;
    this.disarm(false);
  }

  private sync(): void {
    if (this.persistent || this.cancelled || this.expired) return;
    if (this.paused) {
      this.disarm(true);
    } else if (this.handle === null) {
      this.arm();
    }
  }

  private arm(): void {
    if (this.handle !== null || this.cancelled || this.expired || this.persistent) return;
    const wait = Math.max(0, this.remainingMs);
    this.startedAt = this.clock.now();
    this.handle = this.clock.setTimer(() => {
      this.handle = null;
      this.startedAt = null;
      this.remainingMs = 0;
      if (this.cancelled || this.expired) return;
      this.expired = true;
      this.onExpire();
    }, wait);
  }

  private disarm(recordElapsed: boolean): void {
    if (this.handle !== null) {
      this.clock.clearTimer(this.handle);
      this.handle = null;
    }
    if (recordElapsed && this.startedAt !== null) {
      const elapsed = Math.max(0, this.clock.now() - this.startedAt);
      this.remainingMs = Math.max(0, this.remainingMs - elapsed);
    }
    this.startedAt = null;
  }
}

export interface ToastInteractionProps {
  onMouseEnter(): void;
  onMouseLeave(): void;
  onFocus(): void;
  onBlur(e: FocusEvent<HTMLElement>): void;
}

/**
 * React hook wiring ToastTimer to a toast element's hover and focus events.
 * Resets whenever `active` or `resetKey` changes.
 */
export function useToastTimer(opts: {
  active: boolean;
  resetKey: unknown;
  hasUndo: boolean;
  isError?: boolean;
  durationMs: number;
  onExpire(): void;
}): ToastInteractionProps {
  const onExpireRef = useRef(opts.onExpire);
  onExpireRef.current = opts.onExpire;
  const timerRef = useRef<ToastTimer | null>(null);

  useEffect(() => {
    if (!opts.active) {
      timerRef.current?.cancel();
      timerRef.current = null;
      return;
    }
    const timer = new ToastTimer({
      durationMs: opts.durationMs,
      hasUndo: opts.hasUndo,
      isError: opts.isError,
      onExpire: () => onExpireRef.current(),
    });
    timerRef.current = timer;
    timer.setHidden(document.visibilityState === 'hidden');
    timer.start();
    const onVisibility = () => timer.setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      timer.cancel();
      if (timerRef.current === timer) timerRef.current = null;
    };
  }, [opts.active, opts.resetKey, opts.hasUndo, opts.isError, opts.durationMs]);

  return useMemo<ToastInteractionProps>(
    () => ({
      onMouseEnter: () => timerRef.current?.setHovered(true),
      onMouseLeave: () => timerRef.current?.setHovered(false),
      onFocus: () => timerRef.current?.setFocused(true),
      onBlur: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          timerRef.current?.setFocused(false);
        }
      },
    }),
    [],
  );
}

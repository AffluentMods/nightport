import { describe, expect, it, vi } from 'vitest';
import { ToastTimer, type ToastTimerClock } from '../../src/components/toastTimer';

function makeFakeClock(startMs = 1000) {
  let now = startMs;
  let seq = 0;
  const scheduled = new Map<number, { fireAt: number; fn: () => void }>();

  const clock: ToastTimerClock = {
    now: () => now,
    setTimer: (fn, ms) => {
      const id = ++seq;
      scheduled.set(id, { fireAt: now + ms, fn });
      return id;
    },
    clearTimer: (handle) => {
      scheduled.delete(handle as number);
    },
  };

  const advance = (ms: number) => {
    const target = now + ms;
    while (true) {
      let nextId: number | null = null;
      let nextAt = Number.POSITIVE_INFINITY;
      for (const [id, entry] of scheduled) {
        if (entry.fireAt <= target && entry.fireAt < nextAt) {
          nextAt = entry.fireAt;
          nextId = id;
        }
      }
      if (nextId === null) break;
      const entry = scheduled.get(nextId)!;
      scheduled.delete(nextId);
      now = entry.fireAt;
      entry.fn();
    }
    now = target;
  };

  return { clock, advance, pendingCount: () => scheduled.size };
}

describe('ToastTimer', () => {
  it('never auto-hides a toast that offers Undo', () => {
    const { clock, advance, pendingCount } = makeFakeClock();
    const onExpire = vi.fn();
    const timer = new ToastTimer({ durationMs: 6000, hasUndo: true, onExpire, clock });

    timer.start();
    expect(timer.running).toBe(false);
    expect(timer.remaining).toBe(Number.POSITIVE_INFINITY);
    expect(pendingCount()).toBe(0);

    // Even after hovering, leaving, and waiting hours, Undo toasts never expire on their own.
    timer.setHovered(true);
    timer.setHovered(false);
    timer.setFocused(true);
    timer.setFocused(false);
    advance(60 * 60 * 1000);
    expect(onExpire).not.toHaveBeenCalled();
  });

  it('never auto-hides an error toast', () => {
    const { clock, advance, pendingCount } = makeFakeClock();
    const onExpire = vi.fn();
    const timer = new ToastTimer({ durationMs: 6000, hasUndo: false, isError: true, onExpire, clock });

    timer.start();
    expect(timer.running).toBe(false);
    expect(timer.remaining).toBe(Number.POSITIVE_INFINITY);
    expect(pendingCount()).toBe(0);

    timer.setHovered(true);
    timer.setHovered(false);
    timer.setHidden(true);
    timer.setHidden(false);
    advance(60 * 60 * 1000);
    expect(onExpire).not.toHaveBeenCalled();
  });

  it('pauses auto-hide while hovered or focused independently and resumes only remaining time', () => {
    const { clock, advance } = makeFakeClock();
    const onExpire = vi.fn();
    const timer = new ToastTimer({ durationMs: 6000, hasUndo: false, onExpire, clock });

    timer.start();
    advance(2500);
    expect(timer.remaining).toBe(3500);

    // Pointer enters -> pauses with 3500ms left.
    timer.setHovered(true);
    expect(timer.paused).toBe(true);
    expect(timer.running).toBe(false);
    advance(20_000);
    expect(onExpire).not.toHaveBeenCalled();
    expect(timer.remaining).toBe(3500);

    // Focus also enters, then pointer leaves -> MUST remain paused while focused.
    timer.setFocused(true);
    timer.setHovered(false);
    expect(timer.paused).toBe(true);
    expect(timer.running).toBe(false);
    advance(20_000);
    expect(onExpire).not.toHaveBeenCalled();
    expect(timer.remaining).toBe(3500);

    // Focus leaves -> resumes with exact 3500ms remaining (not full 6000ms).
    timer.setFocused(false);
    expect(timer.paused).toBe(false);
    expect(timer.running).toBe(true);

    advance(3499);
    expect(onExpire).not.toHaveBeenCalled();
    advance(1);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('pauses while the window is hidden or minimized, and a toast that starts hidden waits', () => {
    const { clock, advance } = makeFakeClock();
    const onExpire = vi.fn();
    const timer = new ToastTimer({ durationMs: 4000, hasUndo: false, onExpire, clock });
    timer.start();
    advance(1000);
    timer.setHidden(true);
    expect(timer.paused).toBe(true);
    advance(60_000);
    expect(onExpire).not.toHaveBeenCalled();
    expect(timer.remaining).toBe(3000);
    timer.setHidden(false);
    advance(2999);
    expect(onExpire).not.toHaveBeenCalled();
    advance(1);
    expect(onExpire).toHaveBeenCalledTimes(1);

    // Shown while the window is minimized: its time starts when the window comes back.
    const late = vi.fn();
    const hidden = new ToastTimer({ durationMs: 4000, hasUndo: false, onExpire: late, clock });
    hidden.setHidden(true);
    hidden.start();
    advance(60_000);
    expect(late).not.toHaveBeenCalled();
    hidden.setHidden(false);
    advance(4000);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('cancels cleanly so dismissed or replaced toasts never fire later', () => {
    const { clock, advance, pendingCount } = makeFakeClock();
    const onExpire = vi.fn();
    const timer = new ToastTimer({ durationMs: 6000, hasUndo: false, onExpire, clock });

    timer.start();
    advance(1000);
    timer.cancel();
    expect(pendingCount()).toBe(0);
    advance(10_000);
    expect(onExpire).not.toHaveBeenCalled();
  });
});

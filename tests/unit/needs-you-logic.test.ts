import { describe, expect, it, vi } from 'vitest';
import { createBusyDebouncer, needsYouTotal } from '../../src/components/needsYouLogic';

describe('NeedsYouPane helpers', () => {
  it('includes pending setup proposals in the waiting total', () => {
    expect(
      needsYouTotal({
        goAheads: 0,
        deliverablesWaiting: 0,
        handoffsWaiting: 0,
        setupProposals: 0,
        huddlesWaiting: 0,
        notesWaiting: 0,
      }),
    ).toBe(0);

    expect(
      needsYouTotal({
        goAheads: 0,
        deliverablesWaiting: 0,
        handoffsWaiting: 0,
        setupProposals: 2,
        huddlesWaiting: 0,
        notesWaiting: 0,
      }),
    ).toBe(2);

    expect(
      needsYouTotal({
        goAheads: 1,
        deliverablesWaiting: 2,
        handoffsWaiting: 1,
        setupProposals: 1,
        huddlesWaiting: 1,
        notesWaiting: 0,
      }),
    ).toBe(6);
  });

  it('debounces rapid busy events and supports cancelling before firing', () => {
    vi.useFakeTimers();
    try {
      const fn = vi.fn();
      const debouncer = createBusyDebouncer(fn, 250);

      debouncer.trigger();
      vi.advanceTimersByTime(100);
      debouncer.trigger();
      vi.advanceTimersByTime(100);
      debouncer.trigger();
      expect(fn).not.toHaveBeenCalled();

      vi.advanceTimersByTime(250);
      expect(fn).toHaveBeenCalledTimes(1);

      debouncer.trigger();
      vi.advanceTimersByTime(100);
      debouncer.cancel();
      vi.advanceTimersByTime(500);
      expect(fn).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

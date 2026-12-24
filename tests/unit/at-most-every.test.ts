import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { atMostEvery } from '../../src/atMostEvery';

// Home loaded everything it shows again at each event of each chat, several times a second with ten at work.
describe('work done at most every so often', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('is done at once when asked for once, and gathers the rest into one more at the end', () => {
    const work = vi.fn();
    const loads = atMostEvery(2000, work);
    loads.ask();
    expect(work).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(100);
      loads.ask();
    }
    expect(work).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(work).toHaveBeenCalledTimes(2);
    // Nobody asked since: nothing more.
    vi.advanceTimersByTime(60_000);
    expect(work).toHaveBeenCalledTimes(2);
    loads.ask();
    expect(work).toHaveBeenCalledTimes(3);
  });

  it('is not done any more once it was stopped', () => {
    const work = vi.fn();
    const loads = atMostEvery(2000, work);
    loads.ask();
    loads.ask();
    loads.stop();
    vi.advanceTimersByTime(10_000);
    expect(work).toHaveBeenCalledTimes(1);
  });
});

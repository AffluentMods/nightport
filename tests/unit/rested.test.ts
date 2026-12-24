import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Rested } from '../../src/rested';
import { calls } from '../fakes/page-hooks';

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('Rested', () => {
  let look = calls<void>();
  let rested: Rested;
  const answer = (n: number) => {
    look.answer(n, undefined);
    return settle();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    look = calls();
    rested = new Rested(() => look.call(), 1000);
  });
  afterEach(() => vi.useRealTimers());

  it('looks at once the first time, then after a rest, however often it is asked', async () => {
    rested.soon();
    expect(look.count).toBe(1);
    for (let i = 0; i < 5; i++) rested.soon();
    await answer(0);
    vi.advanceTimersByTime(999);
    rested.soon();
    expect(look.count).toBe(1);
    vi.advanceTimersByTime(1);
    expect(look.count).toBe(2);
    await answer(1);
    // Nobody asked since; and once the rest is over, asking starts it at once.
    vi.advanceTimersByTime(5000);
    expect(look.count).toBe(2);
    rested.soon();
    expect(look.count).toBe(3);
  });

  it('rests twice as long as the look took, and half a minute at most', async () => {
    rested.soon();
    vi.advanceTimersByTime(4000);
    await answer(0);
    rested.soon();
    vi.advanceTimersByTime(7999);
    expect(look.count).toBe(1);
    vi.advanceTimersByTime(1);
    expect(look.count).toBe(2);
    vi.advanceTimersByTime(3_600_000);
    await answer(1);
    rested.soon();
    vi.advanceTimersByTime(30_000);
    expect(look.count).toBe(3);
  });

  it('looks without a rest when asked for now, once more after the look under way, and tells when that one is over', async () => {
    void rested.now();
    await answer(0);
    let done = 0;
    void rested.now().then(() => done++);
    expect(look.count).toBe(2);
    rested.soon();
    for (let i = 0; i < 3; i++) void rested.now().then(() => done++);
    expect(look.count).toBe(2);
    await answer(1);
    expect([look.count, done]).toEqual([3, 1]);
    await answer(2);
    expect(done).toBe(4);
    // The one asked for with soon() was in it.
    vi.advanceTimersByTime(60_000);
    expect(look.count).toBe(3);
  });

  it('goes on after a look that failed, and forgets what was asked for when stopped', async () => {
    const over = rested.now();
    rested.soon();
    look.fail(0, 'no answer');
    await over;
    vi.advanceTimersByTime(1000);
    expect(look.count).toBe(2);
    rested.soon();
    rested.stop();
    await answer(1);
    rested.soon();
    rested.stop();
    vi.advanceTimersByTime(60_000);
    expect(look.count).toBe(2);
  });
});

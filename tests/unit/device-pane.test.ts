import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api', () => ({ api: {}, unwrap: async (p: Promise<unknown>) => p }));

import { lookEvery } from '../../src/components/DevicePane';

describe("the device's log, read again every few seconds", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is not asked for again while the last reading is still going, and goes on once it answers', async () => {
    const answers: (() => void)[] = [];
    const look = vi.fn(() => new Promise<void>((done) => answers.push(done)));
    const stop = lookEvery(3000, look);
    expect(look).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(look).toHaveBeenCalledTimes(1);
    answers[0]!();
    await vi.advanceTimersByTimeAsync(3000);
    expect(look).toHaveBeenCalledTimes(2);
    answers[1]!();
    stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(look).toHaveBeenCalledTimes(2);
  });
});

import { describe, expect, it } from 'vitest';
import { SharedRun } from '../../electron/store/shared-run';

/** A look at a value that takes as long as the test says; it reads the value when it starts. */
function slow() {
  let value = 0;
  const ends: (() => void)[] = [];
  let looks = 0;
  return {
    set: (n: number) => (value = n),
    looks: () => looks,
    end: async () => {
      ends.shift()!();
      await new Promise((r) => setTimeout(r));
    },
    look: () => {
      looks++;
      const seen = value;
      return new Promise<number>((r) => ends.push(() => r(seen)));
    },
  };
}

describe('one look shared by all who ask', () => {
  it('gives whoever asks during a look the next one, once for all of them', async () => {
    const run = new SharedRun<number>();
    const s = slow();
    const first = run.get('a', s.look);
    // The folder changes while the first look is under way.
    s.set(5);
    const second = run.get('a', s.look);
    const third = run.get('a', s.look);
    expect(s.looks()).toBe(1);
    await s.end();
    expect(await first).toBe(0);
    expect(s.looks()).toBe(2);
    // And again during the second.
    s.set(9);
    const fourth = run.get('a', s.look);
    await s.end();
    expect(await Promise.all([second, third])).toEqual([5, 5]);
    await s.end();
    expect(await fourth).toBe(9);
    expect(s.looks()).toBe(3);
  });

  it('starts afresh once nobody waits, and keeps places apart', async () => {
    const run = new SharedRun<number>();
    const s = slow();
    const a = run.get('a', s.look);
    const b = run.get('b', s.look);
    expect(s.looks()).toBe(2);
    await s.end();
    await s.end();
    await Promise.all([a, b]);
    void run.get('a', s.look);
    expect(s.looks()).toBe(3);
  });

  it('a look that fails does not take the next one with it', async () => {
    const run = new SharedRun<number>();
    const bad = run.get('a', () => Promise.reject(new Error('no git')));
    const good = run.get('a', () => Promise.resolve(3));
    await expect(bad).rejects.toThrow('no git');
    expect(await good).toBe(3);
    expect(await run.get('a', () => Promise.resolve(4))).toBe(4);
  });

  it('a look that throws at once, before it has begun, is not kept either', async () => {
    const run = new SharedRun<number>();
    const gone = () => {
      throw new Error('That project no longer exists.');
    };
    const first = run.get('a', () => Promise.resolve(1));
    const second = run.get('a', gone);
    expect(await first).toBe(1);
    await expect(second).rejects.toThrow('no longer exists');
    expect(await run.get('a', () => Promise.resolve(2))).toBe(2);
    await expect(run.get('b', gone)).rejects.toThrow('no longer exists');
    expect(await run.get('b', () => Promise.resolve(3))).toBe(3);
  });
});

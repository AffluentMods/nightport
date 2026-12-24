import { beforeEach, describe, expect, it } from 'vitest';
import { KeptRun } from '../../electron/store/kept-run';
import { calls } from '../fakes/page-hooks';

describe('an answer that counts for some seconds', () => {
  let now = 0;
  let looks = calls<number>();
  let kept: KeptRun<number>;
  const ask = (key = 'a') => kept.get(key, () => looks.call());

  beforeEach(() => {
    now = 1000;
    looks = calls();
    kept = new KeptRun<number>(500, () => now);
  });

  it('is one look for all who ask within that time, each thing for itself', async () => {
    const [first, second] = [ask(), ask()];
    expect(looks.count).toBe(1);
    looks.answer(0, 7);
    expect(await Promise.all([first, second])).toEqual([7, 7]);
    now += 499;
    expect(await ask()).toBe(7);
    void ask('b');
    expect(looks.count).toBe(2);
    now += 1;
    void ask();
    expect(looks.count).toBe(3);
  });

  it('counts from when the look began, and never has two looks at the same thing at once', async () => {
    const first = ask();
    now += 800;
    // The one under way began too long ago: the next one follows it.
    const late = ask();
    expect(looks.count).toBe(1);
    looks.answer(0, 1);
    expect(await first).toBe(1);
    await Promise.resolve();
    expect(looks.count).toBe(2);
    looks.answer(1, 2);
    expect(await late).toBe(2);
    expect(await ask()).toBe(2);
    expect(looks.count).toBe(2);
  });

  it('is not kept after forget(), nor when the look failed', async () => {
    const before = ask();
    kept.forget();
    const after = ask();
    looks.answer(0, 1);
    expect(await before).toBe(1);
    await Promise.resolve();
    looks.answer(1, 2);
    expect(await after).toBe(2);
    kept.forget();
    const bad = ask();
    looks.fail(2, 'no answer');
    await expect(bad).rejects.toThrow('no answer');
    const again = ask();
    expect(looks.count).toBe(4);
    looks.answer(3, 4);
    expect(await again).toBe(4);
  });
});

import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import runTemp, { removeOldRuns } from '../run-temp';

describe("a test run's own temp folder", () => {
  let temp: string;
  beforeEach(() => {
    temp = mkdtempSync(path.join(tmpdir(), 'np-run-temp-'));
    for (const name of ['TEMP', 'TMP', 'TMPDIR']) vi.stubEnv(name, temp);
    vi.stubEnv('NIGHTPORT_KEEP_TEMP', '');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('is where this run keeps its files', () => {
    expect(path.basename(path.dirname(temp))).toMatch(/^nightport-tests-/);
  });

  it('goes with all that is in it, and what a link in it points to stays', async () => {
    const mine = path.join(temp, 'mine');
    mkdirSync(path.join(mine, 'deep'), { recursive: true });
    writeFileSync(path.join(mine, 'deep', 'keep.txt'), 'keep');
    const end = await runTemp();
    const dir = tmpdir();
    expect(path.dirname(dir)).toBe(temp);
    mkdirSync(path.join(dir, 'a', 'b'), { recursive: true });
    writeFileSync(path.join(dir, 'a', 'b', 'x.txt'), 'x');
    symlinkSync(mine, path.join(dir, 'a', 'link'), 'junction');
    expect(readFileSync(path.join(dir, 'a', 'link', 'deep', 'keep.txt'), 'utf8')).toBe('keep');
    await end();
    expect(existsSync(dir)).toBe(false);
    expect(tmpdir()).toBe(temp);
    expect(readFileSync(path.join(mine, 'deep', 'keep.txt'), 'utf8')).toBe('keep');
  });

  it('of a run that was cut off goes a day later, and nothing else does', async () => {
    const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    for (const name of ['nightport-tests-old', 'nightport-tests-new', 'something-else']) {
      mkdirSync(path.join(temp, name));
      if (name !== 'nightport-tests-new') utimesSync(path.join(temp, name), old, old);
    }
    await removeOldRuns(temp);
    expect(['old', 'new'].map((n) => existsSync(path.join(temp, `nightport-tests-${n}`)))).toEqual([false, true]);
    expect(existsSync(path.join(temp, 'something-else'))).toBe(true);
  });
});

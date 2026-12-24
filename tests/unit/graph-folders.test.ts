// One project on a drive that is gone must not keep the graph from seeing what is new in the others.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const gone = vi.hoisted(() => ({ root: '', answers: [] as (() => void)[] }));
vi.mock('node:fs/promises', async (real) => {
  const fs = await real<typeof import('node:fs/promises')>();
  const readdir = async (dir: string, o: object) => {
    if (gone.root && dir.startsWith(gone.root)) await new Promise<void>((done) => gone.answers.push(done));
    return (fs.readdir as unknown as (d: string, o: object) => Promise<unknown>)(dir, o);
  };
  return { ...fs, default: fs, readdir };
});

import { lastLook, lookApart } from '../../electron/graph/disk';

describe('the look in the project folders', () => {
  let dir: string;
  const at = (name: string) => path.join(dir, name);
  const docs = (name: string) => lastLook(at(name))?.docs.map((d) => d.rel) ?? null;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'np-folders-'));
    for (const name of ['away', 'here', 'there']) {
      mkdirSync(at(name));
      writeFileSync(path.join(at(name), 'README.md'), `# ${name}\n`);
    }
    gone.root = at('away');
  });
  afterEach(() => {
    gone.root = '';
    for (const answer of gone.answers.splice(0)) answer();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('passes over one that does not answer, and does not wait for it a second time', async () => {
    const all = ['away', 'here', 'there'].map(at);
    const first = lookApart(all);
    await vi.waitFor(() => expect(docs('there')).toEqual(['README.md']), { timeout: 5000 });
    expect(docs('away')).toBeNull();
    writeFileSync(path.join(at('there'), 'PLAN.md'), '# Plan\n');
    const timer = vi.spyOn(globalThis, 'setTimeout');
    const second = lookApart(all, undefined, Date.now());
    await vi.waitFor(() => expect(docs('there')).toEqual(['README.md', 'PLAN.md']), {
      timeout: 5000,
      interval: 5,
    });
    // Two folders were given their half second, not three: how long it all took says more about this PC.
    expect(timer.mock.calls.filter(([, ms]) => ms === 500)).toHaveLength(2);
    timer.mockRestore();
    // Back again: what was asked for ends, with what is in it.
    gone.root = '';
    for (const answer of gone.answers.splice(0)) answer();
    await Promise.all([first, second]);
    expect(docs('away')).toEqual(['README.md']);
  });
});

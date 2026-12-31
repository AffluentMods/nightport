import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SnapshotCache, type Kept } from '../../electron/computers/cache';
import type { Cipher } from '../../electron/secrets';

/** Files that can't be deleted now, as when another program has them open. */
const held = new Set<string>();
vi.mock('node:fs', async (real) => {
  const fs = await real<typeof import('node:fs')>();
  const rm: typeof fs.rmSync = (file, o) => {
    if (held.has(path.basename(String(file)))) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    fs.rmSync(file, o);
  };
  return { ...fs, rmSync: rm };
});

// Stands in for the system's own encryption: not readable, and it says so when it was changed.
const cipher: Cipher = {
  available: () => true,
  encrypt: (s) => Buffer.from(Buffer.from(`k1:${s}`).map((b) => b ^ 0x5a)),
  decrypt: (b) => {
    const s = Buffer.from(b.map((x) => x ^ 0x5a)).toString();
    if (!s.startsWith('k1:')) throw new Error('not mine');
    return s.slice(3);
  },
};
const A = 'a'.repeat(12);
const B = 'b'.repeat(12);
const kept = (name = 'Harbor'): Kept => ({
  rev: 'r1',
  readAt: 1_790_000_000_000,
  snapshot: {
    v: 1,
    pcName: 'Lighthouse',
    appVersion: '1.7.0',
    at: 1,
    recording: false,
    projects: [{ id: 1, name, leadChatId: null }],
    chats: [],
    teams: [],
    more: false,
  },
});

let dir: string;
beforeEach(() => held.clear());
beforeEach(() => (dir = mkdtempSync(path.join(os.tmpdir(), 'np-cache-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('what is kept of another PC', () => {
  it('comes back as it was, and no name can be read on the disk', () => {
    const cache = new SnapshotCache(path.join(dir, 'computers'), cipher);
    expect(cache.get(A)).toBeNull();
    expect(cache.set(A, kept())).toBe(true);
    expect(cache.set(A, kept('Harbor two'))).toBe(true);
    expect(cache.get(A)).toEqual(kept('Harbor two'));
    const files = readdirSync(path.join(dir, 'computers'));
    expect(files).toEqual([`${A}.snapshot`]);
    const raw = readFileSync(path.join(dir, 'computers', files[0]!)).toString('latin1');
    for (const word of ['Harbor', 'Lighthouse', 'projects']) expect(raw).not.toContain(word);
  });

  it('is nothing where the system cannot encrypt', () => {
    const none = new SnapshotCache(dir, { ...cipher, available: () => false });
    expect(none.set(A, kept())).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('a file that is broken, not mine or from another version counts as nothing', () => {
    const cache = new SnapshotCache(dir, cipher);
    const file = path.join(dir, `${A}.snapshot`);
    for (const bad of [
      Buffer.from('half'),
      Buffer.alloc(0),
      cipher.encrypt('{'),
      cipher.encrypt(JSON.stringify({ ...kept(), snapshot: { ...kept().snapshot, v: 2 } })),
    ]) {
      writeFileSync(file, bad);
      expect(cache.get(A)).toBeNull();
    }
  });

  it('forgets all but the PCs that are still there, and what a crash left', () => {
    const cache = new SnapshotCache(dir, cipher);
    cache.set(A, kept());
    cache.set(B, kept());
    writeFileSync(path.join(dir, `${B}.snapshot.12345678.tmp`), 'half');
    expect(cache.keepOnly([B])).toBe(true);
    expect(readdirSync(dir)).toEqual([`${B}.snapshot`]);
    expect(new SnapshotCache(path.join(dir, 'never made'), cipher).keepOnly([])).toBe(true);
  });

  it('deletes only what it wrote: no other file, no folder, whatever they are called', () => {
    const cache = new SnapshotCache(dir, cipher);
    const others = [
      'unrelated.txt',
      'notes.snapshot',
      `${A}.snapshot.bak`,
      `${A}.snapshot.12345678.tmp.txt`,
      `${A}.snapshot.tmp`,
      `x${A}.snapshot`,
      `${A.toUpperCase()}1.snapshot`,
    ];
    for (const name of others) writeFileSync(path.join(dir, name), 'mine');
    const folders = ['folder', `${B}.snapshot`, `${B}.snapshot.12345678.tmp`];
    for (const name of folders) mkdirSync(path.join(dir, name));
    writeFileSync(path.join(dir, `${B}.snapshot`, 'inside.txt'), 'mine');
    cache.set(A, kept());
    expect(cache.keepOnly([])).toBe(true);
    expect(readdirSync(dir).sort()).toEqual([...others, ...folders].sort());
    expect(readFileSync(path.join(dir, `${B}.snapshot`, 'inside.txt'), 'utf8')).toBe('mine');
  });

  it('one that is in use stops nothing else, is reported, and goes the next time', () => {
    const cache = new SnapshotCache(dir, cipher);
    cache.set(A, kept());
    cache.set(B, kept());
    held.add(`${A}.snapshot`);
    expect(cache.keepOnly([])).toBe(false);
    expect(readdirSync(dir)).toEqual([`${A}.snapshot`]);
    held.clear();
    expect(cache.keepOnly([])).toBe(true);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('takes no id that could name another file', () => {
    const cache = new SnapshotCache(dir, cipher);
    expect(() => cache.set('../secrets', kept())).toThrow('not a PC id');
    expect(cache.get('../secrets')).toBeNull();
  });
});

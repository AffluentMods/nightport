import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Switchboard is Nightport now: its data folder and vault move to the new names once, at start.

vi.mock('node:fs', async (orig) => {
  const real = (await orig()) as typeof import('node:fs');
  return { ...real, renameSync: vi.fn(real.renameSync) };
});

const { adoptFolder, adoptedOr } = await import('../../electron/adopt-folder');

let tmp: string;
let from: string;
let to: string;
const put = (dir: string, rel: string, text = 'x') => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  writeFileSync(path.join(dir, rel), text);
};

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'sb-adopt-'));
  from = path.join(tmp, 'Switchboard');
  to = path.join(tmp, 'Nightport');
  vi.mocked(fs.renameSync).mockClear();
});
afterEach(() => {
  vi.mocked(fs.renameSync).mockRestore?.();
  rmSync(tmp, { recursive: true, force: true });
});

describe('moving the old folders to the new name', () => {
  it('moves the whole folder when the new one is not there yet', () => {
    put(from, 'switchboard.db', 'data');
    put(from, 'keys/tier2', 'secret');
    expect(adoptFolder(from, to, 'switchboard.db')).toBe(true);
    expect(readFileSync(path.join(to, 'switchboard.db'), 'utf8')).toBe('data');
    expect(readFileSync(path.join(to, 'keys', 'tier2'), 'utf8')).toBe('secret');
    expect(existsSync(from)).toBe(false);
  });

  it('fills a new folder that only holds files of its own, the marker last', () => {
    put(from, 'switchboard.db', 'data');
    put(from, 'city.json', '{}');
    put(from, 'Local State', 'old');
    put(to, 'Local State', 'new');
    expect(adoptFolder(from, to, 'switchboard.db')).toBe(true);
    expect(readFileSync(path.join(to, 'switchboard.db'), 'utf8')).toBe('data');
    expect(readFileSync(path.join(to, 'Local State'), 'utf8')).toBe('new');
    const order = vi.mocked(fs.renameSync).mock.calls.map((c) => path.basename(String(c[0])));
    expect(order.at(-1)).toBe('switchboard.db');
  });

  it('never merges two sets of data, and does nothing without the old data', () => {
    put(from, 'switchboard.db', 'old');
    put(to, 'switchboard.db', 'new');
    expect(adoptFolder(from, to, 'switchboard.db')).toBe(false);
    expect(readFileSync(path.join(to, 'switchboard.db'), 'utf8')).toBe('new');
    rmSync(from, { recursive: true });
    expect(adoptFolder(from, to, 'switchboard.db')).toBe(false);
  });

  it("puts everything back when a file can't move, and the app keeps the old folder this time", () => {
    put(from, 'Home.md', 'home');
    put(from, 'chats/a.md', 'chat');
    put(from, 'library/b.md', 'lib');
    mkdirSync(to);
    const real = vi.mocked(fs.renameSync).getMockImplementation()!;
    vi.mocked(fs.renameSync).mockImplementation((a, b) => {
      if (String(a).endsWith('library')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      return real(a, b);
    });
    expect(() => adoptFolder(from, to, 'Home.md')).toThrow('EBUSY');
    expect(existsSync(path.join(from, 'chats', 'a.md'))).toBe(true);
    expect(existsSync(path.join(to, 'chats'))).toBe(false);
    expect(adoptedOr(from, to, 'Home.md')).toBe(from);
    // The next start, with nothing held open, finishes the move.
    vi.mocked(fs.renameSync).mockImplementation(real);
    expect(adoptedOr(from, to, 'Home.md')).toBe(to);
    expect(readFileSync(path.join(to, 'library', 'b.md'), 'utf8')).toBe('lib');
  });
});

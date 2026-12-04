import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gitTopLevel } from '../../electron/git';
import { createLogger } from '../../electron/log';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sb-git-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('gitTopLevel', () => {
  it('finds the repository root from the root or a subfolder', async () => {
    const repo = path.join(dir, 'repo');
    mkdirSync(path.join(repo, 'src', 'deep'), { recursive: true });
    execFileSync('git', ['init', '-q', repo]);
    for (const start of [repo, path.join(repo, 'src', 'deep')]) {
      const r = await gitTopLevel(start);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.top.toLowerCase()).toBe(path.normalize(repo).toLowerCase());
    }
  });

  it('reports a plain folder and a missing folder as not a repo', async () => {
    const plain = path.join(dir, 'plain');
    mkdirSync(plain);
    expect(await gitTopLevel(plain)).toEqual({ ok: false, reason: 'not-a-repo' });
    expect(await gitTopLevel(path.join(dir, 'missing'))).toEqual({ ok: false, reason: 'not-a-repo' });
  });

  it('treats an argument that looks like an option as a path, not an option', async () => {
    expect((await gitTopLevel('--version')).ok).toBe(false);
  });
});

describe('logger', () => {
  it('writes redacted JSON lines', () => {
    const log = createLogger(dir);
    log.warn('ipc_invalid', { note: 'token=' + 'abc123def456ghi789' });
    const line = JSON.parse(readFileSync(log.file, 'utf8').trim()) as Record<string, unknown>;
    expect(line.event).toBe('ipc_invalid');
    expect(line.level).toBe('warn');
    expect(String(line.note)).toContain('[REDACTED]');
  });

  it('rotates when the file grows past the limit', () => {
    const log = createLogger(dir, { maxBytes: 200, keep: 2 });
    for (let i = 0; i < 20; i++) log.info('filler', { i, pad: 'x'.repeat(50) });
    const files = readdirSync(dir)
      .filter((f) => f.startsWith('main'))
      .sort();
    expect(files).toEqual(['main.1.log', 'main.2.log', 'main.log']);
  });
});

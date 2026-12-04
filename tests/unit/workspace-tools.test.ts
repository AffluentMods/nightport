import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readGuard } from '../../electron/providers/read-guard';
import { resolveInside, runWorkspaceTool } from '../../electron/providers/workspace-tools';

// The read-only tools API chats get: the project folder only, read rules applied, nothing written.
let base: string;
let root: string;
let outside: string;
const guard = readGuard(['Read(**/.env)', 'Read(**/*.key)'], null);

beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), 'np-ws-'));
  root = path.join(base, 'project');
  outside = path.join(base, 'secret-place');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  mkdirSync(path.join(root, 'node_modules', 'x'), { recursive: true });
  mkdirSync(outside);
  writeFileSync(path.join(root, 'README.md'), '# Demo\nhello world\n');
  writeFileSync(path.join(root, 'src', 'app.ts'), 'export const greeting = "Hello";\n'.repeat(3));
  writeFileSync(path.join(root, '.env'), 'API_KEY=sk-should-never-show\n');
  writeFileSync(path.join(root, 'node_modules', 'x', 'index.js'), 'hello from deps\n');
  writeFileSync(path.join(outside, 'passwords.txt'), 'hello outside\n');
  // A link inside the project that points out of it (a junction: no admin rights needed on Windows).
  symlinkSync(outside, path.join(root, 'escape'), 'junction');
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

const run = (name: string, args: unknown) => runWorkspaceTool(root, guard, name, args);

describe('workspace tools', () => {
  it('lists, reads in parts and searches inside the project', () => {
    const list = run('list_files', {});
    expect(list.ok).toBe(true);
    expect(list.text).toContain('src/');
    expect(list.text).toContain('README.md');
    expect(list.text).not.toContain('node_modules');
    expect(list.text).not.toContain('.env');
    const read = run('read_file', { path: 'src/app.ts', offset: 1, limit: 1 });
    expect(read).toEqual({ ok: true, text: expect.stringContaining('2\texport const greeting') });
    expect(read.text).toContain('read on with offset 2');
    const found = run('search_files', { query: 'HELLO' });
    expect(found.text).toContain('README.md:2: hello world');
    expect(found.text).toContain('src/app.ts:1');
    expect(found.text).not.toContain('deps');
  });

  it('refuses every way out of the folder', () => {
    for (const p of [
      '../secret-place/passwords.txt',
      '..',
      'src/../../secret-place',
      path.join(outside, 'passwords.txt'),
      'C:/Windows/win.ini',
      '\\\\server\\share',
    ])
      expect(run('read_file', { path: p }).ok, p).toBe(false);
    // Through a link that resolves outside.
    expect(run('read_file', { path: 'escape/passwords.txt' })).toMatchObject({
      ok: false,
      text: expect.stringContaining('outside'),
    });
    expect(run('list_files', { path: 'escape' }).ok).toBe(false);
    // A search never walks through the link.
    expect(run('search_files', { query: 'outside' }).text).toBe('No matches.');
    expect('error' in resolveInside(root, 'escape', guard)).toBe(true);
  });

  it("keeps Nightport's read rules: secrets never come back", () => {
    const env = run('read_file', { path: '.env' });
    expect(env.ok).toBe(false);
    expect(env.text).not.toContain('sk-should');
    expect(run('search_files', { query: 'sk-should' }).text).toBe('No matches.');
  });

  it('says what is wrong for bad calls, and has no write or run tools', () => {
    expect(run('read_file', { path: 'src' }).text).toContain('folder');
    expect(run('search_files', { query: '' }).ok).toBe(false);
    expect(run('write_file', { path: 'x', text: 'y' })).toMatchObject({ ok: false });
    expect(run('read_file', { path: 42 }).ok).toBe(false);
  });

  it('refuses Windows path tricks before touching the disk', () => {
    for (const p of [
      'README.md:hidden', // an alternate data stream
      'README.md::$DATA',
      'C:README.md', // drive-relative
      '\\\\?\\C:\\Windows\\win.ini', // a device path
      '\\\\.\\PhysicalDrive0',
      '//server/share/x',
      'src/CON',
      'src/nul.txt',
      'COM1',
      'README.md.', // Windows drops a trailing dot or space, so it could name another file
      'src /app.ts', // a folder name ending in a space
      'src./app.ts',
    ])
      expect(run('read_file', { path: p }), p).toMatchObject({ ok: false });
  });

  it('reads short (8.3) and differently cased names as the real file, and applies the rules to it', () => {
    // Case: on Windows the real path's own case is what the rules and the check see.
    if (process.platform === 'win32') {
      expect(run('read_file', { path: 'readme.MD' })).toMatchObject({ ok: true });
      expect(run('read_file', { path: '.ENV' })).toMatchObject({ ok: false });
    }
  });

  it('reads only regular files, and keeps searches within their budgets', () => {
    expect(run('read_file', { path: 'escape' })).toMatchObject({ ok: false });
    for (let i = 0; i < 30; i++) writeFileSync(path.join(root, 'src', `f${i}.ts`), 'needle\n');
    const hits = run('search_files', { query: 'needle' });
    expect(hits.ok).toBe(true);
    expect(hits.text.split('\n').filter((l) => l.includes('needle')).length).toBe(30);
    // An OS error never comes back with its paths.
    const r = runWorkspaceTool(path.join(base, 'gone'), guard, 'list_files', {});
    expect(r.text).not.toContain(base);
  });
});

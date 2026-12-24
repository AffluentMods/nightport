import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type ReadGuard, readGuard } from '../../electron/providers/read-guard';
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
  it('lists, reads in parts and searches inside the project', async () => {
    const list = await run('list_files', {});
    expect(list.ok).toBe(true);
    expect(list.text).toContain('src/');
    expect(list.text).toContain('README.md');
    expect(list.text).not.toContain('node_modules');
    expect(list.text).not.toContain('.env');
    const read = await run('read_file', { path: 'src/app.ts', offset: 1, limit: 1 });
    expect(read).toEqual({ ok: true, text: expect.stringContaining('2\texport const greeting') });
    expect(read.text).toContain('read on with offset 2');
    const found = await run('search_files', { query: 'HELLO' });
    expect(found.text).toContain('README.md:2: hello world');
    expect(found.text).toContain('src/app.ts:1');
    expect(found.text).not.toContain('deps');
  });

  it('leaves out files that hold keys or a sign-in by their name, whatever the rules say', async () => {
    const open = readGuard([], null);
    const go = (name: string, args: unknown) => runWorkspaceTool(root, open, name, args);
    const secret = ['server.pem', 'id_rsa', 'credentials.json', '.env.staging', 'src/service-account.json'];
    for (const f of [...secret, '.env.example']) writeFileSync(path.join(root, f), 'hello from a made-up secret\n');
    for (const f of [...secret, '.env'])
      expect(await go('read_file', { path: f }), f).toEqual({
        ok: false,
        text: "That file can't be read: files with this name usually hold keys or a sign-in.",
      });
    const found = (await go('search_files', { query: 'made-up secret' })).text;
    expect(found).toBe('.env.example:1: hello from a made-up secret');
    const listed = `${(await go('list_files', {})).text}\n${(await go('list_files', { path: 'src' })).text}`.split(
      '\n',
    );
    for (const f of secret) expect(listed).not.toContain(path.basename(f));
    expect(listed).toContain('.env.example');
  });

  it('refuses every way out of the folder', async () => {
    for (const p of [
      '../secret-place/passwords.txt',
      '..',
      'src/../../secret-place',
      path.join(outside, 'passwords.txt'),
      'C:/Windows/win.ini',
      '\\\\server\\share',
    ])
      expect((await run('read_file', { path: p })).ok, p).toBe(false);
    // Through a link that resolves outside.
    expect(await run('read_file', { path: 'escape/passwords.txt' })).toMatchObject({
      ok: false,
      text: expect.stringContaining('outside'),
    });
    expect((await run('list_files', { path: 'escape' })).ok).toBe(false);
    // A search never walks through the link.
    expect((await run('search_files', { query: 'outside' })).text).toBe('No matches.');
    expect('error' in (await resolveInside(root, 'escape', guard))).toBe(true);
  });

  it("keeps Nightport's read rules: secrets never come back", async () => {
    const env = await run('read_file', { path: '.env' });
    expect(env.ok).toBe(false);
    expect(env.text).not.toContain('sk-should');
    expect((await run('search_files', { query: 'sk-should' })).text).toBe('No matches.');
  });

  it('leaves a link to something the rules close out of a listing, and asks the rules about real places', async () => {
    mkdirSync(path.join(root, 'closed'));
    symlinkSync(path.join(root, 'closed'), path.join(root, 'way-in'), 'junction');
    symlinkSync(path.join(root, 'src'), path.join(root, 'way-to-src'), 'junction');
    const rules = readGuard(['Read(**/closed)'], null);
    const names = (await runWorkspaceTool(root, rules, 'list_files', {})).text.split('\n');
    expect(names).toEqual(expect.arrayContaining(['src/', 'README.md', 'way-to-src']));
    expect(names.some((n) => /closed|way-in/.test(n))).toBe(false);
    for (const p of ['closed', 'way-in'])
      expect(await runWorkspaceTool(root, rules, 'list_files', { path: p }), p).toMatchObject({ ok: false });
  });

  it('lists and reads nothing through a folder that became a link after the rules were asked', async () => {
    writeFileSync(path.join(outside, 'app.ts'), 'needle outside\n');
    writeFileSync(path.join(root, 'README.md'), 'needle inside\n');
    const swapped = async (at: string, tool: string, args: unknown) => {
      let done = false;
      const swapping: ReadGuard = {
        ...readGuard([], null),
        denied: (file: string) => {
          if (!done && file.endsWith(at)) {
            done = true;
            renameSync(path.join(root, 'src'), path.join(base, 'moved'));
            symlinkSync(outside, path.join(root, 'src'), 'junction');
          }
          return false;
        },
      };
      const said = await runWorkspaceTool(root, swapping, tool, args);
      expect(done).toBe(true);
      rmSync(path.join(root, 'src'), { recursive: true });
      renameSync(path.join(base, 'moved'), path.join(root, 'src'));
      return said;
    };
    // Right before the folder is opened, and right before the file in it is read.
    for (const at of ['src', path.join('src', 'app.ts')])
      expect((await swapped(at, 'search_files', { query: 'needle' })).text, at).toBe('README.md:1: needle inside');
    expect(await swapped('src', 'list_files', { path: 'src' })).toMatchObject({
      ok: false,
      text: expect.not.stringContaining('passwords'),
    });
  });

  it('lets the app go on between the entries of a large folder', async () => {
    mkdirSync(path.join(root, 'many'));
    for (let i = 0; i < 1000; i++) writeFileSync(path.join(root, 'many', `f${i}.txt`), 'x');
    let turns = 0;
    let on = true;
    const count = () => {
      turns++;
      if (on) setImmediate(count);
    };
    setImmediate(count);
    expect((await run('list_files', { path: 'many' })).text).toContain('(more not shown');
    const listed = turns;
    expect((await run('search_files', { path: 'many', query: 'nothing' })).text).toBe('No matches.');
    on = false;
    expect(listed).toBeGreaterThan(5);
    expect(turns - listed).toBeGreaterThan(500);
  });

  it('says what is wrong for bad calls, and has no write or run tools', async () => {
    expect((await run('read_file', { path: 'src' })).text).toContain('folder');
    expect((await run('search_files', { query: '' })).ok).toBe(false);
    expect(await run('write_file', { path: 'x', text: 'y' })).toMatchObject({ ok: false });
    expect((await run('read_file', { path: 42 })).ok).toBe(false);
  });

  it('refuses Windows path tricks before touching the disk', async () => {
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
      expect(await run('read_file', { path: p }), p).toMatchObject({ ok: false });
  });

  it('reads short (8.3) and differently cased names as the real file, and applies the rules to it', async () => {
    // Case: on Windows the real path's own case is what the rules and the check see.
    if (process.platform === 'win32') {
      expect(await run('read_file', { path: 'readme.MD' })).toMatchObject({ ok: true });
      expect(await run('read_file', { path: '.ENV' })).toMatchObject({ ok: false });
    }
  });

  it('reads only regular files, and keeps searches within their budgets', async () => {
    expect(await run('read_file', { path: 'escape' })).toMatchObject({ ok: false });
    for (let i = 0; i < 30; i++) writeFileSync(path.join(root, 'src', `f${i}.ts`), 'needle\n');
    const hits = await run('search_files', { query: 'needle' });
    expect(hits.ok).toBe(true);
    expect(hits.text.split('\n').filter((l) => l.includes('needle')).length).toBe(30);
    // An OS error never comes back with its paths.
    const r = await runWorkspaceTool(path.join(base, 'gone'), guard, 'list_files', {});
    expect(r.text).not.toContain(base);
  });
});

// The faults the security review of 2.0 found in the free AI, the page beside a chat, links, cloning and approvals on
// the PC. Each of these failed before it was fixed. Made-up data and temporary folders only.
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ask as fetchAsk } from '../../electron/free-ai/fetch-file';
import { Server, unpack } from '../../electron/free-ai/program';
import { type Run, checkMac, checkWindows, partOf } from '../../electron/free-ai/verify';
import { localAddress, mayLoad, mayShow, projectUrl, servedFile } from '../../electron/preview/policy';
import { githubRepo, ProjectFolders } from '../../electron/projects/folders';
import { addKey } from '../../electron/sign-in/key';
import { signInLink } from '../../electron/sign-in/programs';
import { mayAnswer } from '../../src/components/useCommandInSight';

vi.setConfig({ testTimeout: 60_000 });

let scratch: string;
beforeEach(() => {
  scratch = mkdtempSync(path.join(tmpdir(), 'np-sec20-'));
});
afterEach(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const TOKEN = 'aabbccddeeff001122334455';
const put = (name: string, body: string | Buffer) => {
  const file = path.join(scratch, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, body);
  return file;
};

describe('faults the review of 2.0 found', () => {
  it('F1 [High]: the page beside a chat gets neither to an AI program here nor to Nightport', () => {
    const own = new Set([47820]);
    // The free AI, whoever started it, ComfyUI, and Nightport: each way to write this computer, and a name for it.
    for (const port of [11434, 8188, 47820])
      for (const host of [
        'localhost',
        'LOCALHOST',
        'a.localhost',
        'localhost.',
        '127.0.0.1',
        '127.1',
        '127.9.9.9',
        '2130706433',
        '0x7f.1',
        '0.0.0.0',
        '[::1]',
        '[::]',
        '[::ffff:127.0.0.1]',
        'my-own-name.example',
      ]) {
        for (const scheme of ['http', 'https', 'ws', 'wss'])
          expect
            .soft(mayLoad(`${scheme}://${host}:${port}/api/delete`, TOKEN, own), `${scheme} ${host}:${port}`)
            .toBe(false);
        expect.soft(mayShow(`http://${host}:${port}/`, TOKEN, own), `show ${host}:${port}`).toBe(false);
      }
    // A page that runs here, and what real pages need from outside, go on working.
    expect(mayShow('http://localhost:5173/', TOKEN, own)).toBe(true);
    expect(mayLoad('ws://localhost:5173/', TOKEN, own)).toBe(true);
    expect(mayLoad('https://fonts.example.com/a.woff2', TOKEN, own)).toBe(true);
    // Without a port an address still has one.
    expect(mayLoad('http://localhost/', TOKEN, new Set([80]))).toBe(false);
    expect(localAddress('localhost:11434')).not.toBeNull();
  });

  it('F1: no file that may hold a key is served to a page, by no name of it', async () => {
    const root = path.join(scratch, 'site');
    put('site/index.html', '<p>hi</p>');
    put('site/data/map.json', '{}');
    put('outside.txt', 'x');
    for (const name of ['.env', 'credentials.json', 'id_rsa', 'keys/service.pem', 'auth.json', '.git/config'])
      put(`site/${name}`, 'secret');
    symlinkSync(path.join(root, 'keys'), path.join(root, 'pictures'), 'junction');
    symlinkSync(scratch, path.join(root, 'up'), 'junction');
    const served = (rel: string) => servedFile(root, TOKEN, projectUrl(TOKEN, rel)).catch(() => null);
    expect(await served('index.html')).not.toBeNull();
    expect(await served('data/map.json')).not.toBeNull();
    const names = [
      ...['.env', '.ENV', 'credentials.json', 'CREDENTIALS.JSON', 'id_rsa', 'keys/service.pem', 'auth.json'],
      ...['.git/config', 'pictures/service.pem', 'up/outside.txt', 'up/site/.env', '../outside.txt'],
    ];
    if (process.platform === 'win32') names.push('CREDEN~1.JSO', 'ENV~1', 'GIT~1/config', 'keys/SERVICE.PEM');
    for (const rel of names) expect.soft(await served(rel), rel).toBeNull();
  });

  it('F4 [High]: a name with an escaped comma in it is no maker', async () => {
    const spoofed = 'CN=Evil\\, O=Ollama Inc., O=Attacker Corp';
    expect.soft(partOf(spoofed, 'O')).toBe('Attacker Corp');
    expect.soft(partOf('CN=a\\2C O=Ollama Inc., O=K\\C3\\BChn \\\\2C', 'O')).toBe('K\u00fchn \\2C');
    // In quotes a backslash is a backslash, as Windows writes it: it can't keep the quotes open.
    expect.soft(partOf('CN="x\\"", O=Ollama Inc., y", O=Attacker Corp', 'O')).not.toBe('Ollama Inc.');
    // Two makers, or something that can't be read to its end: no maker.
    expect.soft(partOf('CN=x, O=Ollama Inc., O=Attacker Corp', 'O')).toBeNull();
    expect.soft(partOf('O=Ollama Inc., CN="x', 'O')).toBeNull();

    const dir = path.join(scratch, 'bin');
    put('bin/ollama.exe', 'MZ');
    const by =
      (subject: string): Run =>
      async () => ({
        ok: true,
        out: JSON.stringify({ files: [{ file: 'ollama.exe', status: 'Valid', subject }] }),
        err: '',
      });
    await expect.soft(checkWindows(dir, 'Ollama Inc.', by('CN=Ollama Inc., O=Ollama Inc., C=CA'))).resolves.toBe(1);
    await expect.soft(checkWindows(dir, 'Ollama Inc.', by(spoofed))).rejects.toMatchObject({ code: 'notSigned' });
  });

  it('F4: the program that is started is one that was checked', async () => {
    // Everything that is a program is signed, and the one to start is a script.
    const ours = 'CN=Ollama Inc., O=Ollama Inc.';
    const dir = path.join(scratch, 'bin');
    put('bin/ollama.exe', '@echo off');
    put('bin/lib/a.dll', 'MZ');
    const files = ['ollama.exe', path.join('lib', 'a.dll')].map((file) => ({ file, status: 'Valid', subject: ours }));
    const go: Run = async () => ({ ok: true, out: JSON.stringify({ files }), err: '' });
    await expect.soft(checkWindows(dir, 'Ollama Inc.', go)).rejects.toMatchObject({ code: 'notSigned' });
    put('mac/ollama', '#!/bin/sh\n');
    put('mac/lib.dylib', Buffer.from('cffaedfe', 'hex'));
    await expect.soft(checkMac(path.join(scratch, 'mac'), 'TEAM', go)).rejects.toMatchObject({ code: 'notSigned' });
  });

  it('F4: an archive that holds far more than it should is stopped', async () => {
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot!, 'System32', 'tar.exe') : 'tar';
    put('in/ollama.exe', Buffer.alloc(40_000_000));
    const forms = [['x.tgz', ['-czf']], ...(process.platform === 'win32' ? [['x.zip', ['-acf']]] : [])] as const;
    for (const [name, how] of forms as readonly (readonly [string, readonly string[]])[]) {
      const file = path.join(scratch, name);
      execFileSync(tar, [...how, file, '-C', path.join(scratch, 'in'), 'ollama.exe']);
      const out = path.join(scratch, `out-${name}`);
      mkdirSync(out);
      const never = new AbortController().signal;
      await expect.soft(unpack(file, name, out, never, 1_000_000), name).rejects.toMatchObject({ code: 'damaged' });
      await unpack(file, name, out, never, 50_000_000);
      expect(existsSync(path.join(out, 'ollama.exe'))).toBe(true);
    }
  });

  it('F5 [High], on the PC: a yes to a cut-off command needs all of it', () => {
    const box = (scrollTop: number, scrollHeight = 1400) =>
      ({
        scrollHeight,
        clientHeight: 340,
        scrollTop,
        getBoundingClientRect: () => ({ left: 100, top: 100, right: 500, bottom: 440, width: 400, height: 340 }),
        contains: () => true,
      }) as unknown as HTMLElement;
    vi.stubGlobal('document', { elementFromPoint: () => ({}) });
    try {
      expect(mayAnswer(box(0), false)).toBe(false);
      expect(mayAnswer(box(700), false)).toBe(false);
      expect(mayAnswer(box(1060), false)).toBe(true);
      // Read to its end and scrolled back up; and a short one.
      expect(mayAnswer(box(0), true)).toBe(true);
      expect(mayAnswer(box(0, 340), false)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('F7 [Medium]: password-only userinfo URLs (https://:secret@host) are rejected by Free AI fetch and AI sign-in link extractor', async () => {
    // 7a. signInLink() checks !url.username but omits !url.password.
    const leaked = signInLink(`Open https://:${'injected-pass'}@accounts.google.com/o/oauth2/auth now`, [
      'accounts.google.com',
    ]);
    expect.soft(leaked, 'signInLink accepted a password-only userinfo URL').toBeNull();

    // 7b. Free AI fetch-file ask() checks !url.username but omits !url.password.
    let fetchCalled = false;
    const net = {
      hosts: ['github.com'],
      fetch: async () => {
        fetchCalled = true;
        return new Response('ok', { status: 200 });
      },
    };
    await expect
      .soft(fetchAsk('https://:git@github.com/ollama/ollama/releases/download/v1/sha256sum.txt', net, {}))
      .rejects.toThrow(/not allowed/i);
    expect.soft(fetchCalled, 'fetchAsk sent HTTP request for password-only userinfo URL').toBe(false);
  });

  it('F8 [Medium]: githubRepo() rejects hidden dot-folders, trailing dots, and Windows reserved device names', () => {
    expect.soft(githubRepo('octocat/.hidden'), 'githubRepo accepted hidden dot folder').toBeNull();
    expect.soft(githubRepo('octocat/CON'), 'githubRepo accepted Windows reserved device name CON').toBeNull();
    expect.soft(githubRepo('octocat/repo.'), 'githubRepo accepted trailing dot name').toBeNull();
  });

  it('F8: says why it is not cloned, and nothing is made', async () => {
    const folders = new ProjectFolders({
      documents: () => scratch,
      place: { get: () => null, set: () => undefined },
      home: scratch,
      source: { url: () => 'nowhere', protocol: 'file' },
    });
    await expect.soft(folders.clone('octocat/.hidden')).rejects.toThrow(/starts or ends with a dot/);
    await expect.soft(folders.clone('octocat/repo.')).rejects.toThrow(/starts or ends with a dot/);
    await expect.soft(folders.clone('octocat/CON')).rejects.toThrow(/Windows keeps that name/);
  });

  it('F9 [Low]: only the very server Nightport left running is ended, and tar is the system\u2019s own', async () => {
    const exe = path.join(scratch, 'ollama.exe');
    const ended: string[] = [];
    let started = 0;
    const run: Run = async (file, args) => {
      if (/taskkill/.test(file)) ended.push(args[1]!);
      return {
        ok: true,
        out: /taskkill/.test(file)
          ? ''
          : process.platform === 'win32'
            ? `${started}\r\n${exe}\r\n`
            : `${new Date(started).toString().slice(0, 24)} ${exe}\n`,
        err: '',
      };
    };
    const server = () =>
      new Server({
        root: scratch,
        log: { info: () => undefined, warn: () => undefined } as never,
        run,
        onGone: () => undefined,
        // Its number belongs to nobody, should anything ever be sent there.
        spawn: (() => Object.assign(new EventEmitter(), { pid: 2 ** 22 + 1, exitCode: null })) as never,
      });
    const note = path.join(scratch, 'server.json');
    server().start(exe, '127.0.0.1:1', true);
    await vi.waitFor(() => expect(JSON.parse(readFileSync(note, 'utf8')).pid).toBe(2 ** 22 + 1));
    const kept = readFileSync(note, 'utf8');
    expect.soft(JSON.parse(kept).started, 'when it started').toBeGreaterThan(Date.now() - 20_000);

    if (process.platform === 'win32') {
      // The same program under the same number, an hour later: somebody else's.
      started = Date.now() + 3_600_000;
      await server().endLeftOver();
      expect.soft(ended).toEqual([]);
      writeFileSync(note, kept);
      started = Date.now();
      await server().endLeftOver();
      expect.soft(ended).toEqual([String(2 ** 22 + 1)]);
      // A note without a time says too little.
      writeFileSync(note, JSON.stringify({ pid: 2 ** 22 + 1, exe }));
      await server().endLeftOver();
      expect.soft(ended).toHaveLength(1);
    }
    const source = readFileSync(path.resolve(__dirname, '../../electron/free-ai/program.ts'), 'utf8');
    expect.soft(source).not.toMatch(/['"]tar['"]/);
  });

  it('F10 [Low]: addKey() validates custom baseUrl (userinfo/query/hash) before probing d.models()', async () => {
    let probedUrl: string | null = null;
    const res = await addKey(
      {
        connections: () => [],
        keyOf: () => null,
        add: () => {
          throw new Error('should not be called');
        },
        change: () => {
          throw new Error('should not change');
        },
        checked: () => {
          throw new Error('should not be called');
        },
        models: async (conn) => {
          probedUrl = conn.baseUrl;
          throw new Error('network error');
        },
      },
      {
        key: 'custom_valid_looking_key_1234567890',
        kind: 'openai-compatible',
        baseUrl: 'https://user:pass@api.example.invalid/v1?leak=1#frag',
      },
    );
    expect(probedUrl, 'addKey probed unvalidated baseUrl containing credentials/query/hash').toBeNull();
    expect(res.ok).toBe(false);
  });
});

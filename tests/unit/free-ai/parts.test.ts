import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROGRAM_HOSTS, programFor } from '../../../electron/free-ai/catalog';
import { cardFromNvidia, cardFromRegistry, fitOf, spaceAt } from '../../../electron/free-ai/computer';
import { ask } from '../../../electron/free-ai/fetch-file';
import { Stop, inGb, isFull, problemOf } from '../../../electron/free-ai/problems';
import { sealOf, serverEnv, unpack } from '../../../electron/free-ai/program';
import { type Run, checkMac, checkWindows, checksumOf, partOf } from '../../../electron/free-ai/verify';

const folder = (files: Record<string, string | Buffer>) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'free-ai-parts-'));
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), body);
  }
  return dir;
};
const signedBy = (file: string, status: string, subject: string) => ({ file, status, subject });
const says =
  (...files: ReturnType<typeof signedBy>[]): Run =>
  async () => ({ ok: true, out: `${JSON.stringify({ files })}\r\n`, err: '' });
const OURS = 'CN=Ollama Inc., O=Ollama Inc., L=Toronto, S=Ontario, C=CA';
const MS = 'CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US';

describe('the signature on Windows', () => {
  it('reads the maker out of a certificate, and is not fooled by a name that looks like one', () => {
    expect(partOf(OURS, 'O')).toBe('Ollama Inc.');
    expect(partOf('CN=x, O="DigiCert, Inc.", C=US', 'O')).toBe('DigiCert, Inc.');
    expect(partOf('CN="Evil, O=Ollama Inc.", O=Evil Ltd, C=US', 'O')).toBe('Evil Ltd');
    expect(partOf('CN="Evil ""x"", O=Ollama Inc."', 'O')).toBeNull();
    expect(partOf('', 'O')).toBeNull();
  });

  it('wants every program in the folder signed by its maker, whatever a file is called', async () => {
    const dir = folder({ 'ollama.exe': 'MZ1', 'lib/a.dll': 'MZ2', 'lib/rt.dll': 'MZ3', 'readme.txt': 'hi' });
    const dll = path.join('lib', 'a.dll');
    const rt = path.join('lib', 'rt.dll');
    const good = [
      signedBy('ollama.exe', 'Valid', OURS),
      signedBy(dll, 'Valid', OURS),
      signedBy(rt, 'Valid', MS),
      signedBy('readme.txt', 'NotSigned', ''),
    ];
    expect(await checkWindows(dir, 'Ollama Inc.', says(...good))).toBe(3);
    for (const bad of [
      [signedBy('ollama.exe', 'HashMismatch', OURS), ...good.slice(1)],
      [signedBy('ollama.exe', 'Valid', MS), ...good.slice(1)],
      [good[0]!, signedBy(dll, 'NotSigned', ''), good[2]!],
      [good[0]!, good[2]!],
    ])
      await expect(checkWindows(dir, 'Ollama Inc.', says(...bad))).rejects.toMatchObject({ code: 'notSigned' });
    writeFileSync(path.join(dir, 'picture.png'), 'MZ hidden');
    await expect(checkWindows(dir, 'Ollama Inc.', says(...good))).rejects.toMatchObject({ code: 'notSigned' });
  });

  it('does not take silence for a yes', async () => {
    const dir = folder({ 'ollama.exe': 'MZ' });
    await expect(checkWindows(dir, 'x', async () => ({ ok: false, out: '', err: 'blocked' }))).rejects.toThrow(
      'blocked',
    );
    await expect(
      checkWindows(dir, 'Ollama Inc.', async () => ({ ok: true, out: '{"files":[{"file":"ollama.exe","sta', err: '' })),
    ).rejects.toMatchObject({ code: 'notSigned' });
    await expect(checkWindows(folder({ 'a.txt': 'x' }), 'x', says())).rejects.toMatchObject({ code: 'notSigned' });
  });

  it.runIf(process.platform === 'win32')(
    'asks Windows itself: a signed program passes, a changed one and another maker do not',
    async () => {
      const real = path.join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const dir = folder({ 'ünïcode name/x.txt': 'x' });
      const exe = path.join(dir, 'ünïcode name', 'tool.exe');
      copyFileSync(real, path.join(dir, 'ollama.exe'));
      copyFileSync(real, exe);
      expect(await checkWindows(dir, 'Microsoft Corporation')).toBe(2);
      await expect(checkWindows(dir, 'Ollama Inc.')).rejects.toMatchObject({ code: 'notSigned' });
      const bytes = readFileSync(exe);
      bytes[bytes.length >> 1]! ^= 1;
      writeFileSync(exe, bytes);
      await expect(checkWindows(dir, 'Microsoft Corporation')).rejects.toMatchObject({ code: 'notSigned' });
    },
    60_000,
  );
});

describe('the other checks', () => {
  it('asks Apple for each program, with the team of the maker', async () => {
    const dir = folder({
      ollama: Buffer.from('cffaedfe00', 'hex'),
      'a.so': Buffer.from('cafebabe00', 'hex'),
      x: 'text',
    });
    let args: string[] = [];
    const go: Run = async (file, a) => {
      expect(file).toBe('/usr/bin/codesign');
      args = a;
      return { ok: true, out: '', err: '' };
    };
    expect(await checkMac(dir, 'TEAM123456', go)).toBe(2);
    expect(args.find((a) => a.startsWith('='))).toContain('certificate leaf[subject.OU] = "TEAM123456"');
    expect(args).toContain(path.join(dir, 'ollama'));
    expect(args).not.toContain(path.join(dir, 'x'));
    await expect(checkMac(dir, 'T', async () => ({ ok: false, out: '', err: 'invalid' }))).rejects.toMatchObject({
      code: 'notSigned',
    });
  });

  it('finds the checksum of exactly this file', () => {
    const [a, b] = ['a'.repeat(64), 'b'.repeat(64)];
    const list = `${a}  ./ollama-linux-amd64-rocm.tar.zst\n${b}  ./ollama-linux-amd64.tar.zst\n`;
    expect(checksumOf(list, 'ollama-linux-amd64.tar.zst')).toBe(b);
    expect(checksumOf(list, 'ollama.zip')).toBeNull();
  });

  it('asks only the maker, and only over https', async () => {
    const asked: string[] = [];
    const net = {
      hosts: PROGRAM_HOSTS,
      fetch: async (url: string) => {
        asked.push(url);
        return new Response('x');
      },
    };
    for (const url of [
      'http://github.com/x',
      'https://github.com.evil.example/x',
      'https://github.com:8443/x',
      'https://me@github.com/x',
      'file:///c:/x',
    ])
      await expect(ask(url, net, {})).rejects.toMatchObject({ code: 'notSigned' });
    expect(asked).toEqual([]);
    await ask('https://github.com/ollama/x', net, {});
    expect(asked).toHaveLength(1);
  });

  it.runIf(process.platform !== 'win32')('unpacks the Linux form', async () => {
    const dir = folder({ 'in/bin/ollama': '#!/bin/sh\n' });
    const file = path.join(dir, 'x.tar.zst');
    execFileSync('tar', ['--zstd', '-cf', file, '-C', path.join(dir, 'in'), 'bin']);
    mkdirSync(path.join(dir, 'out'));
    await unpack(file, 'x.tar.zst', path.join(dir, 'out'), new AbortController().signal, 1e6);
    expect(readFileSync(path.join(dir, 'out', 'bin', 'ollama'), 'utf8')).toBe('#!/bin/sh\n');
  });
});

/** A tar by hand: what no honest tar would make. `link`: where an entry leads. */
function tarOf(entries: { name: string; body?: string; link?: string; type?: string }[]): Buffer {
  const blocks = entries.flatMap(({ name, body = '', link = '', type }) => {
    const h = Buffer.alloc(512);
    h.write(name, 0);
    h.write('0000755\0', 100);
    h.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148);
    h.write(type ?? (link ? '2' : '0'), 156);
    h.write(link, 157);
    h.write('ustar\x0000', 257);
    h.write(
      `${h
        .reduce((a, b) => a + b, 0)
        .toString(8)
        .padStart(6, '0')}\0 `,
      148,
    );
    return [h, Buffer.concat([Buffer.from(body), Buffer.alloc((512 - (body.length % 512)) % 512)])];
  });
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}
const opened = async (entries: Parameters<typeof tarOf>[0]) => {
  const dir = folder({ 'a.tar': tarOf(entries), 'outside/evil.dll': 'MZ evil' });
  const out = path.join(dir, 'out');
  mkdirSync(out);
  await unpack(path.join(dir, 'a.tar'), 'a.tar', out, new AbortController().signal, 1e6);
  return out;
};

describe('links in a copy', () => {
  const program = { name: 'ollama.exe', body: 'MZ' };
  it.each([
    ['to a library outside', { name: 'evil.dll', link: '../outside/evil.dll' }],
    ['to nothing yet', { name: 'evil.dll', link: '../later.dll' }],
    ['to a folder outside', { name: 'lib', link: '../outside' }],
  ])('refuses a copy with a link %s', async (_what, entry) => {
    await expect(opened([program, entry])).rejects.toMatchObject({ code: 'notSigned' });
  });

  it.runIf(process.platform === 'win32')('refuses any link on Windows, also one made later', async () => {
    await expect(opened([program, { name: 'b.dll', link: 'ollama.exe' }])).rejects.toMatchObject({ code: 'notSigned' });
    const dir = folder({ 'ollama.exe': 'MZ', 'in/a.dll': 'MZ' });
    const good = says(signedBy('ollama.exe', 'Valid', OURS), signedBy(path.join('in', 'a.dll'), 'Valid', OURS));
    expect(await checkWindows(dir, 'Ollama Inc.', good)).toBe(2);
    symlinkSync(path.join(dir, 'in'), path.join(dir, 'lib'), 'junction');
    await expect(checkWindows(dir, 'Ollama Inc.', good)).rejects.toMatchObject({ code: 'notSigned' });
  });

  it.runIf(process.platform !== 'win32')('keeps the links by version that the real copies have', async () => {
    // As in ollama-linux-amd64.tar.zst and ollama-darwin.tgz of 0.40.26, one through another and one with ./
    const out = await opened([
      { name: 'ollama', body: 'x' },
      { name: 'libggml.so.1.3.0', body: 'library' },
      { name: 'libggml.so', link: 'libggml.so.1' },
      { name: 'libggml.so.1', link: './libggml.so.1.3.0' },
    ]);
    expect(readFileSync(path.join(out, 'libggml.so'), 'utf8')).toBe('library');
    const seal = await sealOf(out);
    expect(await sealOf(out)).toBe(seal);
    rmSync(path.join(out, 'libggml.so'));
    symlinkSync('ollama', path.join(out, 'libggml.so'));
    expect(await sealOf(out)).not.toBe(seal);
  });

  it.runIf(process.platform !== 'win32')('refuses what is no file and no link', async () => {
    await expect(
      opened([
        { name: 'ollama', body: 'x' },
        { name: 'pipe', type: '6' },
      ]),
    ).rejects.toMatchObject({
      code: 'notSigned',
    });
  });
});

describe('this computer', () => {
  it('reads the memory of the largest card', () => {
    const reg =
      '\r\nHKEY_LOCAL_MACHINE\\...\\0001\r\n    HardwareInformation.qwMemorySize    REG_QWORD    0x5ff400000\r\n' +
      'HKEY_LOCAL_MACHINE\\...\\0002\r\n    HardwareInformation.qwMemorySize    REG_QWORD    0x80000000\r\n';
    expect(cardFromRegistry(reg)).toBe(0x5ff400000);
    expect(cardFromRegistry('ERROR')).toBeNull();
    expect(cardFromNvidia('8188\n24564\n')).toBe(24_564 * 1024 * 1024);
    expect(cardFromNvidia('NVIDIA-SMI has failed')).toBeNull();
  });

  it('says what fits', () => {
    const fit = (size: 'small' | 'large', memory: number, card: number | null, shared = false) =>
      fitOf(size, { memory: memory * 1e9, card: card === null ? null : card * 1e9, shared }, 'win32').fit;
    expect(fit('large', 64, 25.7)).toBe('fits');
    expect(fit('large', 34, 17)).toBe('slow');
    expect(fit('large', 17, 17)).toBe('weak');
    expect(fit('large', 34, null, true)).toBe('fits');
    expect(fit('large', 17, null, true)).toBe('weak');
    expect(fit('small', 17, 8.5)).toBe('fits');
    expect(fit('small', 17, null)).toBe('fits');
    expect(fit('small', 8.4, null)).toBe('slow');
    expect(fit('small', 4.2, null)).toBe('weak');
  });

  it('asks the disk also for a folder that is not there yet', async () => {
    const s = await spaceAt(path.join(tmpdir(), 'not', 'there', 'yet'));
    expect(s!.free).toBeGreaterThan(0);
  });

  it('has a file for each system Nightport is built for', () => {
    for (const on of ['win32-x64', 'darwin-arm64', 'darwin-x64', 'linux-x64'])
      expect(programFor(...(on.split('-') as [string, string]))).not.toBeNull();
    expect(programFor('linux', 'riscv64')).toBeNull();
  });
});

describe('what it says', () => {
  it('names sizes as a shop does', () => {
    expect(inGb(5.4e9)).toBe('5.4 GB');
    expect(inGb(5e9)).toBe('5 GB');
    expect(inGb(19.56e9)).toBe('20 GB');
    expect(inGb(3e8)).toBe('300 MB');
  });

  it('has one cause and one button for everything that can go wrong, without the words of a program', () => {
    for (const code of [
      'room',
      'notSigned',
      'damaged',
      'changed',
      'missing',
      'wontStart',
      'portTaken',
      'tooOld',
      'notRemoved',
      'other',
    ] as const) {
      const p = problemOf(new Stop(code, 'ECONNRESET at 0x1', { needs: 5e9, free: 2e9 }));
      expect(p.title && p.text && p.button).toBeTruthy();
      expect(`${p.title} ${p.text} ${p.button}`).not.toMatch(/ECONN|0x1|[\u2013\u2014]/);
    }
    expect(problemOf(new Stop('room', '', { needs: 5e9, free: 2e9 })).text).toContain(
      'needs 5 GB more and this computer has 2 GB free',
    );
  });

  it('knows a full disk on every system', () => {
    expect(isFull(Object.assign(new Error('x'), { code: 'ENOSPC' }))).toBe(true);
    expect(isFull(new Error('There is not enough space on the disk.'))).toBe(true);
    expect(isFull(new Error('fetch failed'))).toBe(false);
  });
});

describe('what the program is started with', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('answers this computer alone, and gets none of the keys that are set here', () => {
    vi.stubEnv('OLLAMA_HOST', '0.0.0.0:11434');
    vi.stubEnv('SOME_API_KEY', 'secret');
    const env = serverEnv('127.0.0.1:11434', true);
    expect(env).toMatchObject({ OLLAMA_HOST: '127.0.0.1:11434', OLLAMA_NO_CLOUD: '1', OLLAMA_CONTEXT_LENGTH: '32768' });
    expect(JSON.stringify(env)).not.toContain('secret');
  });

  it('leaves an Ollama that was here as its owner set it', () => {
    // "*" lets every web page use it: what somebody chose for their own is not for Nightport's copy.
    vi.stubEnv('OLLAMA_ORIGINS', '*');
    expect(serverEnv('127.0.0.1:11434', true)).not.toHaveProperty('OLLAMA_ORIGINS');
    expect(serverEnv('127.0.0.1:11434', false).OLLAMA_ORIGINS).toBe('*');
    vi.stubEnv('OLLAMA_CONTEXT_LENGTH', '8192');
    expect(serverEnv('127.0.0.1:11434', true).OLLAMA_CONTEXT_LENGTH).toBe('8192');
    vi.stubEnv('OLLAMA_CONTEXT_LENGTH', '');
    expect(serverEnv('127.0.0.1:11434', false)).not.toHaveProperty('OLLAMA_CONTEXT_LENGTH');
  });
});

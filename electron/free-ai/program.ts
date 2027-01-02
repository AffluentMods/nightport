// The program behind the free AI: finds Ollama, unpacks the copy Nightport got, runs it, and ends it. The copy lies
// in Nightport's own folder: nothing is installed, no administrator is asked, and it runs only while Nightport does.
import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { access, readdir, readFile, readlink, realpath, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import type { Logger } from '../log';
import { minimalStdioEnv } from '../mcp/connect';
import { appFamily } from '../process-tree';
import { foldersOnPath } from '../providers/find';
import { Stop } from './problems';
import type { Run } from './verify';

const system32 = (...p: string[]) => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', ...p);

/** The system's own, by its full path: never one that only comes first in PATH. */
const tarProgram = (): string =>
  process.platform === 'win32' ? system32('tar.exe') : existsSync('/usr/bin/tar') ? '/usr/bin/tar' : '/bin/tar';

/** What a tar has besides its files. */
const TAR_ROOM = 64 * 1024 * 1024;
/** More files than this is no program of anybody's. */
const MAX_FILES = 20_000;

/** Whether more than `max` bytes, or far too many files, lie in `dir`. */
async function tooMuchIn(dir: string, max: number): Promise<boolean> {
  let bytes = 0;
  let files = 0;
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (++files > MAX_FILES) return true;
    if (!e.isFile()) continue;
    bytes += await stat(path.join(e.parentPath, e.name)).then(
      (s) => s.size,
      () => 0,
    );
    if (bytes > max) return true;
  }
  return false;
}

export interface Unpacked {
  /** Files by their path in the folder. */
  files: string[];
  /** Links, as the path and what it says. */
  links: [string, string][];
}

/**
 * What lies in an unpacked copy. The copies for Mac and Linux name their libraries by version through links in the same
 * folder (looked at in the real 0.40.26), so those may stay. None may lead out, the one for Windows has none at all,
 * and there is nothing else than files and folders in any: what is none of them could not be checked.
 */
export async function whatIsIn(dir: string): Promise<Unpacked> {
  const out: Unpacked = { files: [], links: [] };
  const top = await realpath(dir);
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const at = path.join(e.parentPath, e.name);
    const rel = path.relative(dir, at);
    if (e.isDirectory()) continue;
    if (e.isFile()) {
      out.files.push(rel);
      continue;
    }
    const to = e.isSymbolicLink() && process.platform !== 'win32' ? await realpath(at).catch(() => null) : null;
    if (!to?.startsWith(top + path.sep)) throw new Stop('notSigned', `${rel} is a link that leads out, or no file`);
    out.links.push([rel, await readlink(at)]);
  }
  return out;
}

/** Hashes files one after the other in a thread of its own: this is gigabytes, and the window goes on meanwhile. */
const HASHER = `
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { parentPort } = require('node:worker_threads');
const room = Buffer.allocUnsafe(4 << 20);
parentPort.on('message', (file) => {
  try {
    const hash = createHash('sha256');
    const f = fs.openSync(file, 'r');
    try {
      for (let n; (n = fs.readSync(f, room, 0, room.length, null)) > 0; ) hash.update(room.subarray(0, n));
    } finally {
      fs.closeSync(f);
    }
    parentPort.postMessage({ hash: hash.digest('hex') });
  } catch (e) {
    parentPort.postMessage({ error: String(e && e.message) });
  }
});`;
const HASHERS = 4;
/** What Windows and a Mac put into a folder somebody only looked into. */
const LEFT_BY_LOOKING = /(?:^|[\\/])(?:\.DS_Store|desktop\.ini|Thumbs\.db)$/i;

/** One number for all that is in a copy: each file's name and content, and each link. Another file more changes it. */
export async function sealOf(dir: string): Promise<string> {
  const { files, links } = await whatIsIn(dir);
  const counted = files.filter((f) => !LEFT_BY_LOOKING.test(f));
  const sizes = new Map<string, number>();
  for (const f of counted) sizes.set(f, (await stat(path.join(dir, f))).size);
  // The largest first: then all of them end at about the same time.
  const left = [...counted].sort((a, b) => sizes.get(b)! - sizes.get(a)!);
  const lines = links.map(([f, to]) => `${f}\0link\0${to}`);
  const workers: Worker[] = [];
  try {
    await Promise.all(
      Array.from({ length: Math.min(HASHERS, left.length) }, async () => {
        const worker = new Worker(HASHER, { eval: true });
        workers.push(worker);
        for (let f = left.shift(); f !== undefined; f = left.shift()) {
          const said = await new Promise<{ hash?: string; error?: string }>((resolve, reject) => {
            worker.once('message', resolve).once('error', reject);
            worker.postMessage(path.join(dir, f!));
          });
          worker.removeAllListeners('error');
          if (!said.hash) throw new Error(`could not be read: ${f}: ${said.error}`);
          lines.push(`${f}\0${said.hash}`);
        }
      }),
    );
  } finally {
    for (const w of workers) void w.terminate();
  }
  return createHash('sha256').update(lines.sort().join('\n')).digest('hex');
}

/**
 * Unpacks with the tar every one of these systems brings along. Windows' own reads zip files too. Nothing of it is
 * checked for its maker yet, so it is stopped once more than `max` bytes came out: a small file can hold a disk full.
 */
export async function unpack(
  archive: string,
  name: string,
  dir: string,
  signal: AbortSignal,
  max: number,
): Promise<void> {
  const open = name.endsWith('.zst') ? zlib.createZstdDecompress() : name.endsWith('.tgz') ? zlib.createGunzip() : null;
  const full = new AbortController();
  const look = async () => {
    // A folder that is being written to can't always be read: then the next look says it.
    if (await tooMuchIn(dir, max).catch(() => false)) full.abort();
  };
  let looking = false;
  const timer = setInterval(() => {
    if (looking) return;
    looking = true;
    void look().finally(() => (looking = false));
  }, 200);
  try {
    await new Promise<void>((resolve, reject) => {
      const child = execFile(
        tarProgram(),
        ['-x', '-f', open ? '-' : archive, '-C', dir],
        { signal: AbortSignal.any([signal, full.signal]), windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
        (e, _out, err) => (e ? reject(new Error(String(err).slice(-400) || e.message, { cause: e })) : resolve()),
      );
      if (!open) return;
      let out = 0;
      const count = new Transform({
        transform(chunk: Buffer, _enc, done) {
          out += chunk.length;
          // What tar itself adds around each file is little. Its own list of bytes is looked at above.
          if (out > max + TAR_ROOM) full.abort();
          done(null, chunk);
        },
      });
      // A tar that ends early says why itself.
      pipeline(createReadStream(archive), open, count, child.stdin!).catch(() => undefined);
    });
    if (await tooMuchIn(dir, max)) full.abort();
  } catch (e) {
    if (!full.signal.aborted) throw e;
  } finally {
    clearInterval(timer);
  }
  signal.throwIfAborted();
  if (full.signal.aborted) throw new Stop('damaged', `more came out of it than ${max} bytes`);
  await whatIsIn(dir);
}

const there = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

/** Where the program lies in an unpacked copy. */
export async function programIn(dir: string): Promise<string | null> {
  for (const f of ['ollama.exe', 'ollama', path.join('bin', 'ollama')])
    if (await there(path.join(dir, f))) return path.join(dir, f);
  return null;
}

/** An Ollama somebody installed here, whether it runs or not. */
export async function findInstalled(env = process.env, home = os.homedir()): Promise<string | null> {
  const win = process.platform === 'win32';
  const dirs = foldersOnPath(env.PATH ?? env.Path ?? '');
  if (win) dirs.unshift(path.join(env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local'), 'Programs', 'Ollama'));
  else {
    if (process.platform === 'darwin')
      for (const apps of ['/Applications', path.join(home, 'Applications')])
        dirs.unshift(path.join(apps, 'Ollama.app', 'Contents', 'Resources'));
    dirs.push('/usr/local/bin', '/opt/homebrew/bin', '/usr/bin');
  }
  for (const d of dirs) {
    const file = path.join(d, win ? 'ollama.exe' : 'ollama');
    if (await there(file)) return file;
  }
  return null;
}

/** Where Ollama keeps its models. */
export const modelsDir = (env = process.env, home = os.homedir()): string =>
  env.OLLAMA_MODELS || path.join(home, '.ollama', 'models');

/** What a server answers at `base`: its version, null when nothing is there, or `other` for some other program. */
export async function versionAt(base: string, fetchIt: typeof fetch): Promise<{ version: string } | 'other' | null> {
  let res: Response;
  try {
    res = await fetchIt(`${base}/api/version`, { signal: AbortSignal.timeout(2500) });
  } catch (e) {
    // It took the call and said nothing in time: something is there, and may only be busy.
    return (e as Error)?.name === 'TimeoutError' ? 'other' : null;
  }
  const body = (await res.json().catch(() => null)) as { version?: unknown } | null;
  return res.ok && typeof body?.version === 'string' ? { version: body.version.slice(0, 40) } : 'other';
}

/** Only what it needs: none of Nightport's or the system's other variables, which can hold keys. */
export function serverEnv(host: string, own: boolean): Record<string, string> {
  const env = minimalStdioEnv();
  for (const [k, v] of Object.entries(process.env))
    if (v && /^(?:OLLAMA|CUDA|GPU|HIP|HSA|ROCR|GGML)_|^(?:HTTPS|NO)_PROXY$|^LOCALAPPDATA$/i.test(k)) env[k] = v;
  // Never reachable from outside this computer, whatever is set here. And no cloud models in Nightport's own copy:
  // what somebody writes to the private AI stays here.
  // Without a large graphics card it takes 4096 tokens of a chat, and refuses a message that is longer. This many cost
  // the two models here about 50 MB of memory more.
  // Which web pages it answers can only be added to (envconfig/config.go of 0.40.26: every page of localhost always
  // is), so nothing is set for it. What somebody added for an Ollama of their own, often "*", is not for this one.
  // An Ollama that somebody has themselves is theirs, and keeps what they set for it, also when Nightport starts it.
  if (own) for (const k of Object.keys(env)) if (/^OLLAMA_ORIGINS$/i.test(k)) delete env[k];
  const room = { OLLAMA_CONTEXT_LENGTH: env.OLLAMA_CONTEXT_LENGTH || '32768' };
  return { ...env, OLLAMA_HOST: host, ...(own ? { OLLAMA_NO_CLOUD: '1', ...room } : {}) };
}

interface PidNote {
  pid: number;
  exe: string;
  /** When it was started (ms): a number is given out again later, also to an Ollama somebody started. */
  started: number;
}
/** How far the system's own account of that may lie from ours: ps rounds, and its clock can be set a little. */
const SLACK_MS = 5000;

/** Runs one server at a time and ends it with everything it started. */
export class Server {
  private child: ChildProcess | null = null;
  private closed = false;

  constructor(private readonly deps: { root: string; log: Logger; run: Run; onGone(): void; spawn?: typeof spawn }) {}

  get running(): boolean {
    return this.child !== null && this.child.exitCode === null && !this.child.signalCode;
  }

  private get note() {
    return path.join(this.deps.root, 'server.json');
  }

  start(exe: string, host: string, own: boolean): void {
    if (this.running || this.closed) return;
    const child = (this.deps.spawn ?? spawn)(exe, ['serve'], {
      cwd: path.dirname(exe),
      env: serverEnv(host, own),
      stdio: 'ignore',
      windowsHide: true,
      // On its own, so that ending it takes the program that runs the model along (see stop).
      detached: process.platform !== 'win32',
    });
    this.child = child;
    // One that ran before, or that somebody started, is never in here.
    appFamily.add(child);
    if (child.pid) {
      const note: PidNote = { pid: child.pid, exe, started: Date.now() };
      void writeFile(this.note, JSON.stringify(note)).catch(() => undefined);
    }
    child.on('error', (e) => this.deps.log.warn('free_ai_start_failed', { error: e.message }));
    child.on('exit', (code) => {
      if (this.child !== child) return;
      this.child = null;
      this.deps.log.warn('free_ai_server_gone', { code });
      if (!this.closed) this.deps.onGone();
    });
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    if (!child?.pid || child.exitCode !== null || child.signalCode) return;
    if (process.platform === 'win32')
      spawnSync(system32('taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
        timeout: 5000,
      });
    else
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        child.kill();
      }
    this.deps.log.info('free_ai_server_stopped');
  }

  close(): void {
    this.closed = true;
    // Nightport quits: it ends with everything else Nightport started, and the window waits for no taskkill here.
    if (appFamily.noting) this.child = null;
    else this.stop();
  }

  /** One that a crash of Nightport left running. Ended only when the system says it is this very program, started then. */
  async endLeftOver(): Promise<void> {
    const old = await readFile(this.note, 'utf8')
      .then((t) => JSON.parse(t) as PidNote)
      .catch(() => null);
    await rm(this.note, { force: true }).catch(() => undefined);
    if (!old || !Number.isInteger(old.pid) || old.pid <= 1 || typeof old.exe !== 'string') return;
    const now = await this.whatRuns(old.pid);
    // Not `>`: one without a time, or whose time nobody knows, is left alone.
    if (now?.exe !== old.exe || !(Math.abs(now.started - old.started) <= SLACK_MS)) return;
    if (process.platform === 'win32')
      await this.deps.run(system32('taskkill.exe'), ['/pid', String(old.pid), '/T', '/F']);
    else
      try {
        process.kill(-old.pid, 'SIGTERM');
      } catch {
        // Gone meanwhile.
      }
    this.deps.log.info('free_ai_left_over_ended');
  }

  /** The program behind a number, and when it started. */
  private async whatRuns(pid: number): Promise<{ exe: string; started: number } | null> {
    if (process.platform === 'win32') {
      const r = await this.deps.run(system32('WindowsPowerShell', 'v1.0', 'powershell.exe'), [
        ...['-NoProfile', '-NonInteractive', '-Command'],
        `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $p = Get-Process -Id ${pid} -ErrorAction Stop; ` +
          '([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds(); $p.Path',
      ]);
      const [started, exe] = r.out.trim().split(/\r?\n/);
      return r.ok && exe ? { exe, started: Number(started) } : null;
    }
    const r = await this.deps.run('/bin/ps', ['-o', 'lstart=,comm=', '-p', String(pid)], { LC_ALL: 'C' });
    const m = /^\s*(\w+\s+\w+\s+\d+\s+[\d:]+\s+\d{4})\s+(.+?)\s*$/.exec(r.out);
    if (!r.ok || !m) return null;
    // Linux cuts the name there: the whole path is in /proc.
    const exe = process.platform === 'linux' ? await readlink(`/proc/${pid}/exe`).catch(() => null) : m[2]!;
    return exe ? { exe, started: Date.parse(m[1]!) } : null;
  }
}

const DIGEST = /^sha256:[0-9a-f]{64}$/;

/**
 * Deletes what a cancelled download of a model left in Ollama's folder: the unfinished pieces, and finished ones that
 * no model there names. Ollama has no call for it.
 */
export async function dropPieces(digests: readonly string[], dir: string): Promise<void> {
  const blobs = path.join(dir, 'blobs');
  const names = await readdir(blobs).catch(() => [] as string[]);
  const manifests = path.join(dir, 'manifests');
  let used = '';
  for (const e of await readdir(manifests, { recursive: true, withFileTypes: true }).catch(() => []))
    if (e.isFile()) used += await readFile(path.join(e.parentPath, e.name), 'utf8');
  for (const digest of digests) {
    if (!DIGEST.test(digest) || used.includes(digest)) continue;
    const blob = digest.replace(':', '-');
    for (const n of names)
      if (n === blob || n.startsWith(`${blob}-partial`))
        await rm(path.join(blobs, n), { force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  }
}

/** Whether a model lies there complete. Ollama writes its manifest last. */
export const hasManifest = (model: string, dir: string): Promise<boolean> => {
  const [name, tag] = model.split(':') as [string, string];
  return there(path.join(dir, 'manifests', 'registry.ollama.ai', 'library', name, tag));
};

/** Whether any model at all lies there. */
export const anyModel = (dir: string): Promise<boolean> =>
  readdir(path.join(dir, 'manifests'), { recursive: true, withFileTypes: true }).then(
    (all) => all.some((e) => e.isFile()),
    () => false,
  );

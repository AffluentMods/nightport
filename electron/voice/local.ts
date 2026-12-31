// Speech to text on this computer: whisper.cpp's command-line program and one speech model, run on
// the processor. No key, no cost, and nothing I say leaves the PC: the recording goes to the program
// over its standard input, so it is never written to a file either. The words to listen for (mine, and
// my projects' and folders' names) go in a short-lived file only I can read: other programs and other
// users can see how a program was started, so its command line names nothing but that file.
//
// Neither comes with Nightport. They are downloaded once, only when I press the button in Settings
// that names the size, from the two fixed addresses below. Each file is used only if it has exactly
// the size and SHA-256 written here. No Electron imports.
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { chmod, mkdir, open, readdir, rename, rm, statfs, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { readSafeZip } from '../assets/zip';
import type { LocalVoiceStatus } from '../shared/types';
import { isSilent, wavSamples } from '../shared/voice';
import { UserError } from '../store/repo';

export interface VoiceFile {
  url: string;
  bytes: number;
  sha256: string;
}

const RELEASE = 'b5907';
const release = (name: string, bytes: number, sha256: string): VoiceFile => ({
  url: `https://github.com/ggml-org/whisper.cpp/releases/download/${RELEASE}/${name}`,
  bytes,
  sha256,
});

/** whisper.cpp's own builds, by platform and processor. It has none for a Mac's command line. */
export const ENGINES: Record<string, VoiceFile | undefined> = {
  'win32-x64': release(
    'whisper-bin-x64.zip',
    9_168_428,
    'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b',
  ),
  'win32-arm64': release(
    'whisper-bin-win-cpu-arm64.zip',
    4_379_517,
    '4e522946827dcbc517d3cd7ee8d6cfe760e8143076924ac8513622694aa3ccfd',
  ),
  'linux-x64': release(
    'whisper-bin-ubuntu-x64.tar.gz',
    10_413_708,
    'a6199027fe5b4239c84171d2bca4c0ff44ec86a515494d5a39b237b212d429bd',
  ),
  'linux-arm64': release(
    'whisper-bin-ubuntu-arm64.tar.gz',
    4_623_550,
    'da2e86ac058e1db0281167355428665b82c0d92e4506d186a3894bec55ceefef',
  ),
};

/** Whisper "small", every language, packed to 5 bits: the most accurate one that keeps up on a processor. */
export const MODEL: VoiceFile = {
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin',
  bytes: 190_085_487,
  sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
};

const ENGINE_DIR = `engine-${RELEASE}`;
const MODEL_NAME = 'ggml-small-q5_1.bin';
const PART = /^\.part-/;
/** In the program's folder: which program and model were seen to start on this computer. */
const CHECKED = '.checked';
/** In the program's folder: what one run is asked to do. */
const ARGS = /^\.args-/;
const MAX_REDIRECTS = 5;
const MAX_UNPACKED = 128 * 1024 * 1024;
const MAX_OUTPUT = 1024 * 1024;

type Fetch = (url: string, init: { redirect: 'manual'; signal: AbortSignal }) => Promise<Response>;

export interface LocalVoiceDeps {
  /** A folder of Nightport's own for the program and the model. Made when it is needed. */
  root: string;
  platform: string;
  arch: string;
  fetch: Fetch;
  log: {
    info(event: string, data?: Record<string, unknown>): void;
    warn(event: string, data?: Record<string, unknown>): void;
  };
  /** For tests: other files than the real ones. */
  engine?: VoiceFile;
  model?: VoiceFile;
  spawn?: typeof spawn;
  cpus?: number;
  /** No bytes for this long ends a download. */
  stallMs?: number;
  timeoutMs?: number;
}

/** What a run stopped by me rejects with. */
class Stopped extends Error {}

/**
 * The files the program needs out of its archive, under the names it looks for: its folder is flat
 * and has no links. Null for the rest (tests, servers, other tools).
 */
export function engineName(entry: string): string | null {
  const name = entry.split('/').pop() ?? '';
  if (/^whisper-cli(\.exe)?$/.test(name) || name === 'LICENSE') return name;
  if (/^(whisper|ggml|ggml-base|ggml-cpu(-\w+)?|libomp140\.\w+)\.dll$/.test(name)) return name;
  if (/^libggml-cpu(-\w+)?\.so$/.test(name)) return name;
  const lib = /^(lib(?:whisper|ggml|ggml-base)\.so\.\d+)(?:\.\d+)+$/.exec(name);
  return lib ? lib[1]! : null;
}

/** The regular files of a tar. Links, folders and anything else in it are passed over. */
export function readTar(tar: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const text = (at: number, length: number) => {
    const raw = tar.subarray(at, at + length);
    const end = raw.indexOf(0);
    return raw.subarray(0, end < 0 ? length : end).toString('utf8');
  };
  for (let at = 0; at + 512 <= tar.length; ) {
    if (tar[at] === 0) break;
    const size = Number.parseInt(text(at + 124, 12).trim() || '0', 8);
    if (!Number.isSafeInteger(size) || size < 0 || at + 512 + size > tar.length) throw new Error('Broken tar.');
    const type = tar[at + 156];
    if (type === 0x30 || type === 0) files.set(text(at, 100), tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

/** Whisper's hint: a sentence with my words first, since only so much of it is read. */
export function whisperHint(words: readonly string[]): string {
  let list = '';
  for (const w of words) {
    // The program takes each line of its file as one more argument.
    if (/\p{Cc}/u.test(w)) continue;
    const next = list ? `${list}, ${w}` : w;
    if (next.length > 600) break;
    list = next;
  }
  return `A message to a coding assistant.${list ? ` Words that may come up: ${list}.` : ''}`;
}

/** The program's words on one line, without its marks for what isn't speech ([BLANK_AUDIO], (music)). */
export function cleanTranscript(out: string): string {
  return out
    .split(/\r?\n/)
    .map((l) => l.replace(/\[[A-Z_ ]+\]/g, ' ').trim())
    .filter((l) => l && !/^(\[[^\]]*\]|\([^)]*\)|\*[^*]*\*)$/.test(l))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const UNCHECKED =
  "The voice model is on this computer, but it hasn't been checked that it runs here. Try again to check it.";
const NOT_REMOVED =
  "Couldn't delete all of the voice model. Close anything that uses it, then remove it again, or try again to set it up anew.";
const CLOSING = 'Nightport is closing.';

const RUNTIME =
  'Windows is missing the Microsoft Visual C++ runtime that on-device dictation needs. Install "Visual C++ Redistributable" from Microsoft, then try again.';

export class LocalVoice {
  private readonly engine: VoiceFile | undefined;
  private readonly model: VoiceFile;
  private job: { abort: AbortController; done: Promise<void>; total: number } | null = null;
  private received = 0;
  private checking = false;
  private error: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  /** The recordings being turned into words, or waiting for it, by the id each came with. */
  private readonly runs = new Map<string, AbortController>();
  private closed = false;
  /** The removal that runs now: until it is over nothing else is started. */
  private removing: Promise<void> | null = null;

  constructor(private readonly deps: LocalVoiceDeps) {
    this.engine = deps.engine ?? ENGINES[`${deps.platform}-${deps.arch}`];
    this.model = deps.model ?? MODEL;
  }

  get supported(): boolean {
    return this.engine !== undefined;
  }

  private get engineDir() {
    return path.join(this.deps.root, ENGINE_DIR);
  }
  private get program() {
    return path.join(this.engineDir, this.deps.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli');
  }
  private get modelFile() {
    return path.join(this.deps.root, MODEL_NAME);
  }
  private hasEngine() {
    return existsSync(this.program);
  }
  private hasModel() {
    try {
      return statSync(this.modelFile).size === this.model.bytes;
    } catch {
      return false;
    }
  }
  private get checkedFile() {
    return path.join(this.engineDir, CHECKED);
  }
  private get pinned() {
    return `${this.engine?.sha256} ${this.model.sha256}`;
  }
  /** Whether exactly this program and this model were seen to start here, now or before a restart. */
  private isChecked() {
    try {
      return readFileSync(this.checkedFile, 'utf8') === this.pinned;
    } catch {
      return false;
    }
  }
  private left() {
    return (this.hasEngine() ? 0 : (this.engine?.bytes ?? 0)) + (this.hasModel() ? 0 : this.model.bytes);
  }

  status(): LocalVoiceStatus {
    const base = { received: 0, total: 0, error: null, windows: this.deps.platform === 'win32' };
    if (!this.supported) return { ...base, state: 'unsupported' };
    if (this.removing) return { ...base, state: 'removing' };
    if (this.job)
      return {
        ...base,
        state: this.checking ? 'checking' : 'downloading',
        received: this.received,
        total: this.job.total,
      };
    const total = this.left();
    if (this.error) return { ...base, state: 'failed', total, error: this.error };
    if (total) return { ...base, state: 'absent', total };
    return this.isChecked() ? { ...base, state: 'ready' } : { ...base, state: 'failed', error: UNCHECKED };
  }

  /**
   * Starts the download I asked for, or only the check when all of it is here; status() follows it.
   * Does nothing while one runs, while the model is being removed or once it is ready.
   */
  download(): void {
    if (!this.engine || this.closed || this.job || this.removing || this.status().state === 'ready') return;
    const abort = new AbortController();
    const total = this.left();
    this.received = 0;
    this.checking = total === 0;
    this.error = null;
    const started = Date.now();
    const done = this.install(this.engine, abort.signal, total)
      .then(() => this.deps.log.info('voice_model_ready', { bytes: total, ms: Date.now() - started }))
      .catch((e: unknown) => {
        if (abort.signal.aborted) {
          this.deps.log.info('voice_download_cancelled');
          return;
        }
        this.error = e instanceof UserError ? e.message : downloadError(e);
        this.deps.log.warn('voice_download_failed', {
          code: (e as NodeJS.ErrnoException)?.code ?? (e as Error)?.name ?? 'unknown',
        });
      })
      .finally(() => {
        this.job = null;
        this.checking = false;
      });
    this.job = { abort, done, total };
  }

  /** Stops the download and deletes what came of the file it was on. */
  async cancelDownload(): Promise<void> {
    this.job?.abort.abort();
    await this.job?.done;
    this.error = null;
  }

  /** Resolves when the download that runs now ended, however it did. */
  async settled(): Promise<void> {
    await this.job?.done;
  }

  /** Deletes the program and the model. Asked again meanwhile, it is the same removal. */
  remove(): Promise<void> {
    // Set before anything is waited for: a program can take its time to end, and what is started in
    // between would have its files deleted under it.
    this.removing ??= this.deleteAll().finally(() => (this.removing = null));
    return this.removing;
  }

  private async deleteAll(): Promise<void> {
    this.stop();
    await this.cancelDownload();
    try {
      // First, so what is left of it if this is cut short never counts as ready.
      await rm(this.checkedFile, { force: true });
      await this.queue;
      await rm(this.deps.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      this.error = NOT_REMOVED;
      throw new UserError(NOT_REMOVED);
    }
    this.deps.log.info('voice_model_removed');
  }

  private async install(engine: VoiceFile, signal: AbortSignal, total: number): Promise<void> {
    const { root } = this.deps;
    await mkdir(root, { recursive: true });
    // Whatever was checked before, this has to pass again.
    await rm(this.checkedFile, { force: true });
    // What a download cut off by a crash left behind.
    for (const name of await readdir(root))
      if (PART.test(name)) await rm(path.join(root, name), { recursive: true, force: true });
    const disk = await statfs(root).catch(() => null);
    // The program unpacks to about three times its size.
    if (disk && disk.bavail * disk.bsize < total + engine.bytes * 3)
      throw new UserError('There is not enough free space on this disk for the voice model.');
    const part = () => path.join(root, `.part-${randomBytes(6).toString('hex')}`);

    if (!this.hasEngine()) {
      const chunks: Buffer[] = [];
      await this.fetchFile(engine, signal, async (c) => void chunks.push(c));
      const dir = part();
      try {
        await mkdir(dir);
        for (const [name, data] of unpack(engine.url, Buffer.concat(chunks))) {
          await writeFile(path.join(dir, name), data);
          if (this.deps.platform !== 'win32') await chmod(path.join(dir, name), 0o755);
        }
        signal.throwIfAborted();
        await rm(this.engineDir, { recursive: true, force: true });
        await rename(dir, this.engineDir);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
    if (!this.hasModel()) {
      const file = part();
      try {
        const out = await open(file, 'wx');
        try {
          await this.fetchFile(this.model, signal, async (c) => void (await out.writeFile(c)));
          await out.sync();
        } finally {
          await out.close();
        }
        signal.throwIfAborted();
        await rename(file, this.modelFile);
      } finally {
        await rm(file, { force: true });
      }
    }
    // Whether it starts here at all, said now rather than after I spoke.
    this.checking = true;
    await this.run(['--version'], null, signal, 30_000);
    signal.throwIfAborted();
    // In one go, so a cancel can't come between: ready after a restart too, for these two files only.
    writeFileSync(this.checkedFile, this.pinned);
  }

  /** Reads a file from its address, and throws unless it is exactly the one named here. */
  private async fetchFile(file: VoiceFile, signal: AbortSignal, write: (chunk: Buffer) => Promise<void>) {
    const stall = new AbortController();
    const wait = this.deps.stallMs ?? 60_000;
    let timer = setTimeout(() => stall.abort(), wait);
    const moving = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stall.abort(), wait);
    };
    const both = AbortSignal.any([signal, stall.signal]);
    try {
      let url = file.url;
      let res: Response | null = null;
      for (let i = 0; i <= MAX_REDIRECTS; i++) {
        if (new URL(url).protocol !== 'https:') throw new UserError('The voice model download was not secure.');
        const r = await this.deps.fetch(url, { redirect: 'manual', signal: both });
        const to = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
        if (!to) {
          res = r;
          break;
        }
        await r.body?.cancel().catch(() => undefined);
        url = new URL(to, url).href;
      }
      if (!res?.ok || !res.body)
        throw new UserError(`The voice model couldn't be downloaded${res ? ` (${res.status})` : ''}. Try again later.`);
      const hash = createHash('sha256');
      let size = 0;
      for await (const raw of res.body as unknown as AsyncIterable<Uint8Array>) {
        moving();
        both.throwIfAborted();
        const chunk = Buffer.from(raw);
        size += chunk.length;
        if (size > file.bytes) break;
        hash.update(chunk);
        await write(chunk);
        this.received += chunk.length;
      }
      both.throwIfAborted();
      if (size !== file.bytes || hash.digest('hex') !== file.sha256)
        throw new UserError(
          'The download was not the file Nightport expects, so it was deleted. Try again, or check your connection.',
        );
    } catch (e) {
      if (stall.signal.aborted && !signal.aborted)
        throw new UserError('The download stopped moving. Check your connection and try again.');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * What a recording (16 kHz mono WAV) says. One at a time: each takes much of the processor. `runId`
   * is what stop() ends this one by.
   */
  transcribe(wav: Uint8Array, words: readonly string[], runId: string = randomUUID()): Promise<string> {
    if (this.closed) return Promise.reject(new UserError(CLOSING));
    const samples = wavSamples(wav);
    if (!samples) return Promise.reject(new UserError("That recording isn't in a form dictation can read."));
    if (this.status().state !== 'ready')
      return Promise.reject(new UserError('Dictation on this computer needs its voice model first.'));
    // Whisper makes words up for silence ("you", "Thank you."), so silence never reaches it.
    if (isSilent(samples)) return Promise.resolve('');
    if (this.runs.has(runId)) return Promise.reject(new UserError('That recording is already being transcribed.'));
    const abort = new AbortController();
    this.runs.set(runId, abort);
    const cpus = this.deps.cpus ?? os.availableParallelism();
    const threads = Math.max(1, Math.min(8, Math.floor(cpus / 2)));
    const args = [
      // Relative, so letters in my user name never have to pass through a code page.
      ...['-m', `../${MODEL_NAME}`],
      // Without -otxt it prints nothing for sound on standard input. It prints no times then. Never -nt: that
      // makes it guess at each 30 seconds where the words end, and it leaves whole sentences out there.
      ...['-f', '-', '-otxt', '-np', '-ng'],
      ...['-l', 'auto', '-t', String(threads)],
      ...['--prompt', whisperHint(words)],
    ];
    let started = false;
    // One still waiting ends at once; one that runs ends when its program has.
    const givenUp = new Promise<never>((_, reject) => {
      abort.signal.addEventListener('abort', () => started || reject(new Stopped()), { once: true });
    });
    const turn = this.queue.then(() => {
      started = true;
      return this.runFromFile(args, wav, abort.signal);
    });
    this.queue = turn.catch(() => undefined);
    return Promise.race([turn, givenUp])
      .then(cleanTranscript)
      .catch((e: unknown) => {
        throw e instanceof Stopped ? new UserError('Transcribing was stopped.') : e;
      })
      .finally(() => this.runs.delete(runId));
  }

  /** Stops the recording with this id, running or waiting; one that is over is left alone. Without an id: all. */
  stop(runId?: string): void {
    if (runId !== undefined) this.runs.get(runId)?.abort();
    else for (const r of this.runs.values()) r.abort();
  }

  /** Nightport closes: ends the program, what waits and the download, now and for good. */
  dispose(): void {
    this.closed = true;
    this.job?.abort.abort();
    this.stop();
    // There may be no time left to do it once the program has ended.
    this.clearArgs();
  }

  /** Deletes what runs were asked to do: this one's, or one a crash left behind. */
  private clearArgs(): void {
    try {
      for (const name of readdirSync(this.engineDir))
        if (ARGS.test(name)) rmSync(path.join(this.engineDir, name), { force: true });
    } catch {
      // No such folder, or a file still held: the next run tries again.
    }
  }

  /** Runs it with its arguments in a file, one a line, which goes once the program has ended. */
  private async runFromFile(args: string[], input: Uint8Array, signal: AbortSignal): Promise<string> {
    if (signal.aborted) throw new Stopped();
    this.clearArgs();
    const name = `.args-${randomBytes(6).toString('hex')}`;
    try {
      writeFileSync(path.join(this.engineDir, name), args.join('\n'), { mode: 0o600, flag: 'wx' });
    } catch {
      throw new UserError("Dictation couldn't write to its folder. Check the free space on this disk and try again.");
    }
    try {
      return await this.run([`@${name}`], input, signal, this.deps.timeoutMs ?? 15 * 60_000);
    } finally {
      this.clearArgs();
    }
  }

  private run(args: string[], input: Uint8Array | null, signal: AbortSignal, timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new Stopped());
      const blocked = () =>
        new UserError(
          "The speech program couldn't be started. Security software may have blocked it. Removing the voice model in Settings and downloading it again can help.",
        );
      let child: ChildProcess;
      const root = process.env.SystemRoot;
      try {
        child = (this.deps.spawn ?? spawn)(this.program, args, {
          cwd: this.engineDir,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'ignore'],
          // Only what Windows needs to start a program: none of my keys or settings.
          env: this.deps.platform === 'win32' && root ? { SystemRoot: root } : {},
        });
      } catch {
        return reject(blocked());
      }
      const out: Buffer[] = [];
      let size = 0;
      let why: Error | null = null;
      const kill = (e: Error) => {
        why ??= e;
        child.kill('SIGKILL');
      };
      const onAbort = () => kill(new Stopped());
      const timer = setTimeout(
        () => kill(new UserError('Turning that recording into words took too long.')),
        timeoutMs,
      );
      signal.addEventListener('abort', onAbort, { once: true });
      const end = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      };
      child.stdout!.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_OUTPUT) kill(new UserError('The speech program wrote too much.'));
        else out.push(c);
      });
      // It may end before it read everything: its exit says why.
      child.stdin!.on('error', () => undefined);
      child.on('error', (e: NodeJS.ErrnoException) => {
        end();
        this.deps.log.warn('voice_program_failed', { code: e.code ?? 'unknown' });
        reject(why ?? blocked());
      });
      child.on('close', (code) => {
        end();
        if (why) return reject(why);
        if (code === 0) return resolve(Buffer.concat(out).toString('utf8'));
        this.deps.log.warn('voice_program_failed', { code });
        reject(
          new UserError(
            // STATUS_DLL_NOT_FOUND
            code !== null && code >>> 0 === 0xc0000135
              ? RUNTIME
              : `The speech program stopped with an error (${code ?? 'killed'}).`,
          ),
        );
      });
      child.stdin!.end(input ?? undefined);
    });
  }
}

function unpack(url: string, archive: Buffer): Map<string, Buffer> {
  const all = url.endsWith('.zip')
    ? readSafeZip(archive)
    : readTar(gunzipSync(archive, { maxOutputLength: MAX_UNPACKED }));
  const files = new Map<string, Buffer>();
  for (const [entry, data] of all) {
    const name = engineName(entry);
    if (name) files.set(name, data);
  }
  return files;
}

function downloadError(e: unknown): string {
  const code = (e as NodeJS.ErrnoException)?.code;
  if (code === 'ENOSPC') return 'The disk is full, so the voice model could not be saved.';
  if (code === 'EACCES' || code === 'EPERM') return "This computer didn't let Nightport save the voice model.";
  return "The voice model couldn't be downloaded. Check your connection and try again.";
}

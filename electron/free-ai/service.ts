// The free AI on this computer, for somebody who has nothing installed: looks at the computer, offers two sizes, gets
// the program from its maker and the model through it, and goes on after a pause, a lost connection or a restart.
// Nothing starts unless a size was pressed; what was pressed is kept until it is done or cancelled. An Ollama that is
// here already is used as it is. No Electron imports.
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Logger } from '../log';
import {
  FREE_AI_SIZES,
  type FreeAiChoice,
  type FreeAiProblem,
  type FreeAiSize,
  type FreeAiState,
  type FreeAiStatus,
  type FreeAiStep,
} from '../shared/free-ai';
import { UserError } from '../store/repo';
import {
  APPLE_TEAM,
  type FreeModel,
  MODELS,
  PROGRAM_HOSTS,
  type ProgramFile,
  RELEASES,
  WINDOWS_SIGNER,
  programFor,
} from './catalog';
import { type Computer, fitOf, lookAtComputer, spaceAt } from './computer';
import { type Net, fetchFile, fetchText, sha256 } from './fetch-file';
import { Stop, inGb, isFull, problemOf } from './problems';
import {
  Server,
  anyModel,
  dropPieces,
  findInstalled,
  hasManifest,
  modelsDir,
  programIn,
  sealOf,
  unpack,
  versionAt,
} from './program';
import { type Run, UNREAD, checkMac, checkWindows, checksumOf, run } from './verify';

export const FREE_AI_KEY = 'freeAi';
/** Left free on the disk, so the computer can go on working. */
const SPARE = 500_000_000;
const WAITS_MS = [2000, 5000, 10_000, 20_000, 30_000];
/** Something that isn't the connection gets this many tries without any progress. */
const TRIES = 6;
const KEEP_EVERY_MS = 5000;
const VERSION = /^v\d+\.\d+\.\d+$/;

/** What was asked for and isn't done yet. Kept in the settings. */
interface Job {
  size: FreeAiSize;
  paused: boolean;
  /** The release the download is from: going on later must not mix two. */
  version: string | null;
  /** Bytes of the program that belong to this download: 0 when it was here. */
  program: number;
  /** How much of each part was here when last seen, to show it at once after a restart. */
  got: { program: number; model: number };
  /** The pieces Ollama downloads, so that cancelling can take them away. */
  digests: string[];
}

export interface Kept {
  job: Job | null;
  /** The size that was made ready last. */
  size: FreeAiSize | null;
  /** The folder of the copy that was checked, and the number for all that was in it then (sealOf). */
  seal?: string | null;
}

interface Copy {
  version: string;
  dir: string;
}

interface Short {
  needs: number;
  free: number;
}

export interface FreeAiDeps {
  /** Nightport's folder for this: only what is made here goes in it. */
  root: string;
  log: Logger;
  get(): unknown;
  set(value: Kept): void;
  onChange(status: FreeAiStatus): void;
  /** The model answers from now on. */
  onReady(model: string): void;
  onRemoved(model: string): void;
  /** Everything below is for tests. */
  base?: string;
  releases?: string;
  net?: Partial<Net>;
  models?: Record<FreeAiSize, FreeModel>;
  program?: ProgramFile | null;
  computer?: () => Promise<Computer>;
  space?: typeof spaceAt;
  installed?: () => Promise<string | null>;
  modelsDir?: string;
  check?: (dir: string) => Promise<unknown>;
  tryOut?: (exe: string) => Promise<boolean>;
  server?: Pick<Server, 'start' | 'stop' | 'close' | 'endLeftOver' | 'running'>;
  waits?: number[];
  startMs?: number;
  run?: Run;
}

/** Whether this system is new enough for the program (docs.ollama.com, 31 Dec 2026). */
export function systemFits(platform: string, release: string): boolean {
  const [major = 0, , build = 0] = release.split('.').map(Number);
  if (platform === 'win32') return major > 10 || (major === 10 && build >= 19045);
  // macOS 14 is Darwin 23.
  if (platform === 'darwin') return major >= 23;
  return platform === 'linux';
}

const OFFLINE = new RegExp(
  'fetch failed|ENOTFOUND|EAI_AGAIN|ECONN|ENETUNREACH|EHOSTUNREACH|ETIMEDOUT|UND_ERR|terminated|TimeoutError|' +
    'no data for a while|cut off|answered (?:429|5\\d\\d)|dial tcp|no such host|i/o timeout|connection re(?:set|fused)|' +
    'unexpected EOF|TLS handshake|max retries|network is',
  'i',
);
/** How long the first answer may take on a slow computer. */
const WAKE_MS = 300_000;
const causes = (e: unknown): string => {
  let text = '';
  for (let at = e, i = 0; at instanceof Error && i < 4; at = at.cause, i++)
    text += `${(at as NodeJS.ErrnoException).code ?? ''} ${at.name} ${at.message} `;
  return text || String(e);
};
export const isOffline = (e: unknown): boolean => OFFLINE.test(causes(e));

export class FreeAi {
  private job: Job | null;
  private size: FreeAiSize | null;
  private seal: string | null;
  private state: FreeAiState = 'idle';
  private step: FreeAiStep | null = null;
  private problem: FreeAiProblem | null = null;
  private program: FreeAiStatus['program'] = 'none';
  private version: string | null = null;
  private newer: string | null = null;
  private choices: FreeAiChoice[] = [];
  private pc: Promise<Computer> | null = null;

  private working: { abort: AbortController; done: Promise<void> } | null = null;
  /** Ends the wait before the next try. */
  private nudge: (() => void) | null = null;
  private samples: { at: number; got: number }[] = [];
  private told = 0;
  private keptAt = 0;
  private closed = false;
  private restarts: number[] = [];
  private readonly server: NonNullable<FreeAiDeps['server']>;
  private readonly base: string;
  private readonly net: Net;
  private readonly models: Record<FreeAiSize, FreeModel>;
  private readonly file: ProgramFile | null;
  private readonly modelsAt: string;
  private readonly run: Run;

  constructor(private readonly deps: FreeAiDeps) {
    this.base = deps.base ?? 'http://127.0.0.1:11434';
    this.net = { fetch: (u, i) => fetch(u, i), hosts: PROGRAM_HOSTS, ...deps.net };
    this.models = deps.models ?? MODELS;
    this.file = deps.program !== undefined ? deps.program : programFor(process.platform, hardware());
    this.modelsAt = deps.modelsDir ?? modelsDir();
    this.run = deps.run ?? run;
    this.server =
      deps.server ?? new Server({ root: deps.root, log: deps.log, run: this.run, onGone: () => this.serverGone() });
    const kept = keptFrom(deps.get());
    this.job = kept.job;
    this.size = kept.size;
    this.seal = kept.seal ?? null;
    if (this.job) this.state = 'paused';
  }

  // ---- What the window asks ----

  status(): FreeAiStatus {
    const total = this.job ? this.job.program + this.models[this.job.size].bytes : 0;
    const received = Math.min(total, this.got());
    return {
      state: this.state,
      size: this.job?.size ?? this.size,
      step: this.step,
      received,
      total,
      secondsLeft: this.secondsLeft(total - received),
      problem: this.problem,
      program: this.program,
      version: this.version,
      newer: this.newer,
      choices: this.choices,
    };
  }

  /** Looks at the computer, the disk and Ollama, and says what is there. */
  async look(): Promise<FreeAiStatus> {
    await mkdir(this.deps.root, { recursive: true });
    const [pc, at, copy, other] = await Promise.all([
      (this.pc ??= (this.deps.computer ?? lookAtComputer)()),
      this.answers(),
      this.copy(),
      (this.deps.installed ?? findInstalled)(),
    ]);
    const up = at && at !== 'other' ? at.version : null;
    if (copy && (!up || this.server.running)) this.program = 'own';
    else this.program = up || other ? 'other' : 'none';
    this.version = up ?? (this.program === 'own' ? copy!.version.slice(1) : null);
    const tags = (up && (await this.tags())) || [];
    const choices: FreeAiChoice[] = [];
    for (const size of FREE_AI_SIZES) {
      const m = this.models[size];
      const missing = this.program === 'none';
      const installed = tags.includes(m.model) || (!up && (await hasManifest(m.model, this.modelsAt)));
      let { fit, why } = fitOf(size, pc, process.platform);
      if (!installed && fit !== 'weak') {
        const short = await this.shortOf(m.bytes, missing);
        if (short) [fit, why] = ['room', `Needs ${inGb(short.needs)} free, and there is ${inGb(short.free)}`];
      }
      choices.push({
        size,
        model: m.model,
        name: m.name,
        download: installed ? 0 : m.bytes + (missing ? (this.file?.bytes ?? 0) : 0),
        disk: m.bytes + (this.program === 'other' ? 0 : (this.file?.unpacked ?? 0)),
        fit,
        why,
        installed,
      });
    }
    this.choices = choices;
    if (!this.working && !this.job && (this.state === 'idle' || this.state === 'ready'))
      this.state = choices.some((c) => c.installed && c.size === this.size) ? 'ready' : 'idle';
    return this.status();
  }

  /** At the start of Nightport: goes on with what was not finished, or runs the copy it got. */
  async boot(): Promise<void> {
    let copy: Copy | null = null;
    try {
      await this.server.endLeftOver();
      if (this.closed || this.working) return;
      if (this.job && !this.job.paused) return this.go();
      copy = await this.copy();
      if (copy && !(await this.answers())) await this.startCopy(copy);
    } catch (e) {
      this.deps.log.warn('free_ai_boot_failed', { error: causes(e).slice(0, 300) });
      // Not when it was taken away or renewed while it was looked at.
      const same = copy !== null && (await this.copy())?.dir === copy.dir;
      if (e instanceof Stop && e.code === 'changed' && same && !this.working && this.state !== 'removing') this.fail(e);
    }
  }

  /** I pressed a size. */
  get(size: FreeAiSize): FreeAiStatus {
    if (this.state === 'removing') throw new UserError('It is being removed. Try again in a moment.');
    if (this.working) {
      if (this.job?.size === size) return this.status();
      throw new UserError('Another AI is being downloaded. Wait for it, or stop it first.');
    }
    const choice = this.choices.find((c) => c.size === size);
    if (choice?.fit === 'weak' && !choice.installed) throw new UserError(`${choice.why}.`);
    if (this.job?.size !== size)
      // Of another size that was not finished: cancelling this one takes its pieces along.
      this.job = newJob(size, this.job?.digests);
    return this.resume();
  }

  /** Stops for now. Everything stays, also over a restart. */
  async pause(): Promise<FreeAiStatus> {
    if (!this.job || !this.working) return this.status();
    this.job.paused = true;
    await this.end();
    // Done at the very moment it was pressed.
    if (!this.job) return this.status();
    this.keep();
    this.show('paused');
    return this.status();
  }

  /** Goes on after a pause or a problem, or tries again now instead of in some seconds. */
  resume(): FreeAiStatus {
    if (this.closed) return this.status();
    if (this.working) {
      this.nudge?.();
      return this.status();
    }
    // What was changed goes first. The model is here already, so after the program nothing more is fetched.
    const changed = this.problem?.code === 'changed';
    if (changed && !this.job && this.size) this.job = newJob(this.size);
    if (this.job) {
      this.job.paused = false;
      this.go(changed);
    } else if (changed)
      this.launch(async () => {
        await this.dropCopy();
        this.working = null;
        this.show('idle');
      });
    else if (this.newer) this.renewNow();
    else if (this.state === 'failed') this.show('idle');
    return this.status();
  }

  /** Stops it and deletes what was downloaded. A program that other models still need stays. */
  async cancel(): Promise<FreeAiStatus> {
    const digests = this.job?.digests ?? [];
    await this.end();
    // Done at the very moment it was pressed: then it stays, and can be removed.
    if (this.job) {
      this.job = null;
      this.keep();
      await dropPieces(digests, this.modelsAt).catch(() => undefined);
    }
    await rm(this.partDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    await this.dropUnusedCopy();
    this.show('idle');
    return this.look();
  }

  /** Deletes a model, and the copy of the program too when no model is left for it. */
  async remove(size: FreeAiSize): Promise<FreeAiStatus> {
    if (this.working) throw new UserError('An AI is being downloaded. Wait for it, or stop it first.');
    if (this.state === 'removing') return this.status();
    const { model } = this.models[size];
    this.show('removing');
    try {
      await this.reach();
      const res = await this.net.fetch(`${this.base}/api/delete`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model }),
        signal: AbortSignal.timeout(60_000),
      });
      await res.body?.cancel().catch(() => undefined);
      if (!res.ok && res.status !== 404) throw new Error(`answered ${res.status}`);
      if (this.size === size) this.size = null;
      this.keep();
      this.deps.onRemoved(model);
      await this.dropUnusedCopy();
      this.deps.log.info('free_ai_removed', { model });
      this.show('idle');
    } catch (e) {
      this.deps.log.warn('free_ai_remove_failed', { error: causes(e).slice(0, 300) });
      this.fail(e instanceof Stop && e.code === 'changed' ? e : new Stop('notRemoved'));
    }
    return this.look();
  }

  /** Whether there is a newer version of the copy Nightport got. An Ollama of my own updates itself. */
  async checkNewer(): Promise<FreeAiStatus> {
    const copy = await this.copy();
    if (copy && this.file && !this.working) {
      const latest = await this.latest(AbortSignal.timeout(15_000)).catch(() => null);
      this.newer = latest && isNewer(latest, copy.version) ? latest.slice(1) : null;
      this.tell(true);
    }
    return this.status();
  }

  /** Gets that newer version. The one that runs stays until the new one is checked. */
  update(): FreeAiStatus {
    if (this.working || this.job) throw new UserError('An AI is being downloaded. Wait for it, or stop it first.');
    if (this.newer) this.renewNow();
    return this.status();
  }

  close(): void {
    this.closed = true;
    this.working?.abort.abort();
    this.server.close();
  }

  // ---- The work ----

  private go(without = false): void {
    const job = this.job;
    if (!job) return;
    this.keep();
    this.launch(async (signal) => {
      for (let tries = 0; ; ) {
        const before = this.got();
        try {
          this.show('working');
          if (without) await this.dropCopy();
          without = false;
          await this.reach(signal, job);
          await this.getModel(job, signal);
          await this.wake(job, signal);
          return this.finished(job);
        } catch (e) {
          signal.throwIfAborted();
          if (isFull(e)) throw new Stop('room', 'full', (await this.shortNow(job)) ?? undefined);
          if (e instanceof Stop) {
            if (e.code === 'tooOld' && (await this.renew(signal))) continue;
            // The next try takes the newest release, not the one this went wrong with.
            job.version = null;
            throw e;
          }
          tries = this.got() > before ? 1 : tries + 1;
          const offline = isOffline(e);
          if (!offline && tries >= TRIES) throw new Stop('other', causes(e).slice(0, 300));
          this.deps.log.info('free_ai_try_again', { tries, offline, error: causes(e).slice(0, 200) });
          this.samples = [];
          if (offline) this.show('waiting');
          const waits = this.deps.waits ?? WAITS_MS;
          await this.wait(waits[Math.min(tries, waits.length) - 1]!, signal);
        }
      }
    });
  }

  private launch(work: (signal: AbortSignal) => Promise<void>): void {
    const abort = new AbortController();
    this.problem = null;
    this.samples = [];
    const done = work(abort.signal)
      .catch((e: unknown) => {
        if (abort.signal.aborted) return;
        const stop = e instanceof Stop ? e : new Stop('other', causes(e).slice(0, 300));
        this.deps.log.warn('free_ai_stopped', { code: stop.code, detail: stop.detail });
        this.keep();
        // Before it is told: the button can be pressed at once.
        this.working = null;
        this.fail(stop);
      })
      .finally(() => {
        if (this.working?.abort === abort) this.working = null;
        // What is here and what fits has changed.
        if (!this.closed && !abort.signal.aborted)
          this.look().then(
            () => this.tell(true),
            () => undefined,
          );
      });
    this.working = { abort, done };
  }

  private async end(): Promise<void> {
    const w = this.working;
    w?.abort.abort();
    await w?.done;
  }

  private answers() {
    return versionAt(this.base, this.net.fetch as typeof fetch);
  }

  /** Makes sure Ollama answers: the one that runs, the copy, one installed here, or for a download a new copy. */
  private async reach(signal?: AbortSignal, job?: Job): Promise<void> {
    const at = await this.answers();
    if (at === 'other') throw new Stop('portTaken');
    if (at) return;
    const copy = await this.copy();
    if (copy) return this.startCopy(copy, signal);
    const other = await (this.deps.installed ?? findInstalled)();
    if (other) return this.startAt(other, false, signal);
    if (!job || !signal) throw new Stop('wontStart', 'no program');
    if (!this.file || (!this.deps.program && !systemFits(process.platform, os.release()))) return this.byHand(signal);

    job.program ||= this.file.bytes;
    const short = await this.shortNow(job);
    if (short) throw new Stop('room', 'before', short);
    job.version ??= await this.latest(signal);
    this.keep();
    await this.getProgram(job.version, signal, (here, full) => {
      job.got.program = here;
      if (full) job.program = full;
      this.moved();
    });
    const fresh = await this.copy();
    if (!fresh) throw new Stop('wontStart', 'no copy');
    await this.startCopy(fresh, signal);
  }

  /** Nightport can't get it safely here: somebody installs it from the maker's page, and it goes on then. */
  private async byHand(signal: AbortSignal): Promise<void> {
    this.show('byHand');
    for (;;) {
      await this.wait(this.deps.waits?.[0] ?? 4000, signal);
      const at = await this.answers();
      if (at && at !== 'other') break;
    }
    this.show('working');
  }

  /** The newest release, as the maker's own "latest" address says. */
  private async latest(signal: AbortSignal): Promise<string> {
    const from = `${this.deps.releases ?? RELEASES}/latest/download/${this.file!.name}`;
    const res = await this.net.fetch(from, { redirect: 'manual', signal });
    await res.body?.cancel().catch(() => undefined);
    const version = /\/releases\/download\/([^/]+)\/[^/]+$/.exec(res.headers.get('location') ?? '')?.[1];
    if (version && VERSION.test(version)) return version;
    if (res.status >= 500 || res.status === 429) throw new Error(`answered ${res.status}`);
    throw new Stop('missing', `no release: ${res.status}`);
  }

  private get partDir() {
    return path.join(this.deps.root, 'download');
  }

  /** Downloads a release, checks it, unpacks it, checks what came out, and only then makes it the copy in use. */
  private async getProgram(
    version: string,
    signal: AbortSignal,
    onBytes: (here: number, full: number | null) => void,
  ): Promise<void> {
    const { name } = this.file!;
    const from = `${this.deps.releases ?? RELEASES}/download/${version}`;
    const part = path.join(this.partDir, `${version}-${name}`);
    await mkdir(this.partDir, { recursive: true });
    this.stepTo('program');
    const wanted = checksumOf(await fetchText(`${from}/sha256sum.txt`, this.net, signal), name);
    if (!wanted) throw new Stop('notSigned', 'the release names no checksum for it');
    await fetchFile(`${from}/${name}`, part, this.net, signal, onBytes);

    this.stepTo('check');
    const dir = path.join(this.deps.root, 'program', `${version}-${Date.now().toString(36)}`);
    try {
      if ((await sha256(part, signal)) !== wanted) throw new Stop('damaged', 'checksum');
      await mkdir(dir, { recursive: true });
      // A newer version may be larger than the one these sizes are from.
      await unpack(part, name, dir, signal, this.file!.unpacked * 2);
      const exe = await programIn(dir);
      if (!exe) throw new Stop('damaged', 'no program in it');
      // First this, then the check: whatever changes after it is seen when it is started.
      const seal = await this.sealed(dir);
      await this.check(dir);
      signal.throwIfAborted();
      const runs = this.deps.tryOut ? await this.deps.tryOut(exe) : (await this.run(exe, ['--version'])).ok;
      if (!runs) throw new Stop('wontStart', 'it does not run here');
      signal.throwIfAborted();
      const old = await this.copy();
      const note = path.join(this.deps.root, 'copy.json');
      await writeFile(`${note}.new`, JSON.stringify({ version, dir: path.basename(dir) }));
      await rename(`${note}.new`, note);
      this.seal = seal;
      this.keep();
      if (old) {
        this.server.stop();
        await this.dropDir(old.dir);
      }
      this.deps.log.info('free_ai_program_ready', { version });
    } catch (e) {
      await this.dropDir(dir);
      if (e instanceof Stop && (e.code === 'damaged' || e.code === 'notSigned')) {
        onBytes(0, null);
        await rm(this.partDir, { recursive: true, force: true }).catch(() => undefined);
      }
      throw e;
    }
    await rm(this.partDir, { recursive: true, force: true }).catch(() => undefined);
  }

  private async check(dir: string): Promise<void> {
    if (this.deps.check) await this.deps.check(dir);
    else if (process.platform === 'win32') await checkWindows(dir, WINDOWS_SIGNER, this.run);
    else if (process.platform === 'darwin') await checkMac(dir, APPLE_TEAM, this.run);
  }

  /** A newer copy in place of an old one. False when there is none, or the program isn't Nightport's. */
  private async renew(signal: AbortSignal): Promise<boolean> {
    const copy = await this.copy();
    if (!copy || !this.file) return false;
    const latest = await this.latest(signal);
    if (!isNewer(latest, copy.version)) return false;
    await this.getProgram(latest, signal, () => undefined);
    this.newer = null;
    return true;
  }

  private renewNow(): void {
    this.launch(async (signal) => {
      this.show('working');
      await this.renew(signal);
      await this.reach(signal);
      this.working = null;
      this.show('ready');
    });
  }

  private async dropDir(dir: string): Promise<void> {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  }

  /** The copy Nightport got, when it is whole. Its note is written last. */
  private async copy(): Promise<Copy | null> {
    try {
      const raw = JSON.parse(await readFile(path.join(this.deps.root, 'copy.json'), 'utf8')) as Record<string, unknown>;
      if (typeof raw.version !== 'string' || typeof raw.dir !== 'string' || !VERSION.test(raw.version)) return null;
      const dir = path.join(this.deps.root, 'program', path.basename(raw.dir));
      await stat(dir);
      return { version: raw.version, dir };
    } catch {
      return null;
    }
  }

  private async startCopy(copy: Copy, signal?: AbortSignal): Promise<void> {
    const exe = await programIn(copy.dir);
    if (!exe) throw new Stop('changed', 'the program is gone');
    await this.stillChecked(copy.dir);
    signal?.throwIfAborted();
    await this.startAt(exe, true, signal);
  }

  private async sealed(dir: string): Promise<string> {
    return `${path.basename(dir)} ${await sealOf(dir)}`;
  }

  /** Before each start: is it, to the last file, what was checked when it was installed? */
  private async stillChecked(dir: string): Promise<void> {
    const began = Date.now();
    try {
      const seal = await this.sealed(dir);
      if (this.seal?.startsWith(`${path.basename(dir)} `)) {
        if (seal !== this.seal) throw new Stop('changed', 'not the files that were checked');
      } else {
        // From before this was kept: checked as a new one is, once. Linux has no signatures, so there it is believed.
        await this.check(dir);
        this.seal = seal;
        this.keep();
      }
    } catch (e) {
      if (!(e instanceof Stop) || e.code !== 'notSigned') throw e;
      if (e.detail.startsWith(UNREAD)) throw new Stop('wontStart', e.detail);
      throw new Stop('changed', e.detail);
    }
    this.deps.log.info('free_ai_still_checked', { ms: Date.now() - began });
  }

  private async startAt(exe: string, own: boolean, signal?: AbortSignal): Promise<void> {
    if (this.working) this.stepTo('start');
    this.server.start(exe, new URL(this.base).host, own);
    for (const end = Date.now() + (this.deps.startMs ?? 60_000); Date.now() < end; ) {
      await this.wait(300, signal);
      const at = await this.answers();
      if (at && at !== 'other') return;
    }
    this.server.stop();
    throw new Stop('wontStart', 'no answer');
  }

  private serverGone(): void {
    this.restarts = [...this.restarts.filter((t) => Date.now() - t < 600_000), Date.now()];
    if (this.restarts.length > 3) return;
    setTimeout(() => {
      if (!this.closed && !this.working && !this.server.running) void this.boot();
    }, 3000).unref();
  }

  /** The models Ollama has, or null when it doesn't say. */
  private async tags(): Promise<string[] | null> {
    try {
      const res = await this.net.fetch(`${this.base}/api/tags`, { signal: AbortSignal.timeout(4000) });
      const body = (await res.json()) as { models?: { name?: unknown }[] };
      return res.ok ? (body.models ?? []).map((m) => String(m.name)) : null;
    } catch {
      return null;
    }
  }

  /** Ollama gets the model, checks it, and goes on by itself where it stopped. */
  private async getModel(job: Job, signal: AbortSignal): Promise<void> {
    const { model, bytes } = this.models[job.size];
    if ((await this.tags())?.includes(model)) return;
    const short = await this.shortNow(job);
    if (short) throw new Stop('room', 'model', short);
    this.stepTo('model');
    const stall = new AbortController();
    const both = AbortSignal.any([signal, stall.signal]);
    let timer: NodeJS.Timeout | undefined;
    const moving = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stall.abort(), this.net.stallMs ?? 60_000);
    };
    moving();
    const seen = new Map<string, number>();
    try {
      const res = await this.net.fetch(`${this.base}/api/pull`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, stream: true }),
        signal: both,
      });
      if (!res.ok || !res.body) throw pullError(await res.text().catch(() => `answered ${res.status}`));
      let done = false;
      for await (const line of lines(res.body)) {
        const at = line as { status?: string; error?: string; digest?: string; completed?: number };
        if (at.error) throw pullError(at.error);
        if (at.status === 'success') done = true;
        if (at.digest && !job.digests.includes(at.digest)) {
          job.digests.push(at.digest);
          this.keep();
        }
        const before = at.digest ? (seen.get(at.digest) ?? -1) : 0;
        if (at.digest) seen.set(at.digest, Math.max(before, at.completed ?? 0));
        // It repeats the same number while nothing arrives: that is no progress. Lines without a piece are its checks.
        if (!at.digest || (at.completed ?? 0) > before) moving();
        const here = [...seen.values()].reduce((a, b) => a + b, 0);
        if (here > job.got.model) job.got.model = Math.min(bytes, here);
        this.moved();
      }
      if (!done) throw new Error('cut off');
    } catch (e) {
      if (stall.signal.aborted && !signal.aborted) throw new Error('no data for a while', { cause: e });
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The first answer of a fresh copy can take over a minute: its files are read and checked for the first time. That
   * happens here, so that "ready" means it answers. When it fails, the first hello says what is wrong.
   */
  private async wake(job: Job, signal: AbortSignal): Promise<void> {
    const { model } = this.models[job.size];
    this.stepTo('wake');
    const began = Date.now();
    try {
      const res = await this.net.fetch(`${this.base}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          think: false,
          options: { num_predict: 1 },
          messages: [{ role: 'user', content: 'Hello' }],
        }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(WAKE_MS)]),
      });
      await res.text();
      this.deps.log.info('free_ai_awake', { ok: res.ok, ms: Date.now() - began });
    } catch (e) {
      signal.throwIfAborted();
      this.deps.log.info('free_ai_awake', { ok: false, ms: Date.now() - began, error: causes(e).slice(0, 200) });
    }
  }

  private finished(job: Job): void {
    const { model } = this.models[job.size];
    this.size = job.size;
    this.job = null;
    this.working = null;
    this.keep();
    this.deps.log.info('free_ai_ready', { model });
    this.show('ready');
    this.deps.onReady(model);
  }

  /** Takes the copy of the program away once no model needs it. */
  private async dropUnusedCopy(): Promise<void> {
    if (!(await this.copy())) return;
    const tags = await this.tags();
    if (tags ? tags.length : await anyModel(this.modelsAt)) return;
    await this.dropCopy();
  }

  private async dropCopy(): Promise<void> {
    this.server.stop();
    this.seal = null;
    this.keep();
    await rm(path.join(this.deps.root, 'copy.json'), { force: true });
    await this.dropDir(path.join(this.deps.root, 'program'));
  }

  // ---- Room ----

  /** What is missing for so much of a model, and for the program when it isn't here. Null: there is enough. */
  private async shortOf(model: number, withProgram: boolean, gotProgram = 0): Promise<Short | null> {
    const space = this.deps.space ?? spaceAt;
    const [here, models] = [await space(this.deps.root), await space(this.modelsAt)];
    const p = withProgram && this.file ? Math.max(0, this.file.bytes - gotProgram) + this.file.unpacked : 0;
    const together = here?.disk === models?.disk;
    for (const [at, needs] of [
      [models, model + (together ? p : 0)],
      [here, together ? 0 : p],
    ] as const)
      if (at && needs > 0 && at.free < needs + SPARE) return { needs: needs + SPARE, free: at.free };
    return null;
  }

  private async shortNow(job: Job): Promise<Short | null> {
    const missing = !(await this.copy()) && !(await this.answers());
    return this.shortOf(this.models[job.size].bytes - job.got.model, missing, job.got.program);
  }

  // ---- Telling ----

  private got(): number {
    return this.job ? this.job.got.program + this.job.got.model : 0;
  }

  private secondsLeft(left: number): number | null {
    const [first, last] = [this.samples[0], this.samples.at(-1)];
    if (this.state !== 'working' || !first || !last || last.at - first.at < 4000 || last.got <= first.got) return null;
    return Math.round(left / ((last.got - first.got) / (last.at - first.at)) / 1000);
  }

  private stepTo(step: FreeAiStep): void {
    this.step = step;
    this.samples = [];
    this.show('working');
  }

  private moved(): void {
    const now = Date.now();
    const last = this.samples.at(-1);
    if (!last || now - last.at >= 1000)
      this.samples = [...this.samples.filter((s) => now - s.at < 30_000), { at: now, got: this.got() }];
    if (now - this.keptAt >= KEEP_EVERY_MS) this.keep();
    this.tell(false);
  }

  private fail(stop: Stop): void {
    this.show('failed');
    this.problem = problemOf(stop);
    this.tell(true);
  }

  private show(state: FreeAiState): void {
    this.state = state;
    this.problem = null;
    if (!['working', 'waiting', 'paused', 'failed'].includes(state)) this.step = null;
    this.tell(true);
  }

  private tell(now: boolean): void {
    if (this.closed || (!now && Date.now() - this.told < 500)) return;
    this.told = Date.now();
    this.deps.onChange(this.status());
  }

  private keep(): void {
    if (this.closed) return;
    this.keptAt = Date.now();
    this.deps.set({ job: this.job, size: this.size, seal: this.seal });
  }

  private wait(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const end = (then: () => void) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', off);
        this.nudge = null;
        then();
      };
      const off = () => end(() => reject(signal?.reason as Error));
      const timer = setTimeout(() => end(resolve), ms);
      if (signal?.aborted) return off();
      signal?.addEventListener('abort', off);
      this.nudge = () => end(resolve);
    });
  }
}

const newJob = (size: FreeAiSize, digests: string[] = []): Job => ({
  size,
  paused: false,
  version: null,
  program: 0,
  got: { program: 0, model: 0 },
  digests,
});

/** The chip itself: a build for x64 on an ARM computer would say x64. */
function hardware(): string {
  const m = os.machine().toLowerCase();
  if (m === 'x86_64' || m === 'amd64') return 'x64';
  return m === 'aarch64' ? 'arm64' : m;
}

export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.replace(/^v/, '').split('.').map(Number)) as [number[], number[]];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/** What Ollama says went wrong, which comes as a sentence or as JSON. */
function pullError(text: string): Error {
  let said = text;
  try {
    said = String((JSON.parse(text) as { error?: unknown }).error ?? text);
  } catch {
    // A sentence already.
  }
  if (/newer version of ollama|requires a newer/i.test(said)) return new Stop('tooOld', said.slice(0, 200));
  if (/file does not exist|manifest.*not found/i.test(said)) return new Stop('missing', said.slice(0, 200));
  return new Error(said.slice(0, 400));
}

async function* lines(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    rest += decoder.decode(chunk, { stream: true });
    const whole = rest.split('\n');
    rest = whole.pop()!;
    for (const l of whole) if (l.trim()) yield JSON.parse(l);
  }
  // Every line of it ends with a line break: a rest is a line that was cut off.
}

/** What was kept, unless something broke it: then nothing was. */
export function keptFrom(raw: unknown): Kept {
  const size = (v: unknown): FreeAiSize | null => FREE_AI_SIZES.find((s) => s === v) ?? null;
  const o = (raw && typeof raw === 'object' ? raw : {}) as {
    job?: Partial<Job> | null;
    size?: unknown;
    seal?: unknown;
  };
  const j = o.job;
  const jobSize = size(j?.size);
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  return {
    size: size(o.size),
    seal: typeof o.seal === 'string' && /^\S+ [0-9a-f]{64}$/.test(o.seal) ? o.seal : null,
    job:
      j && jobSize
        ? {
            size: jobSize,
            paused: j.paused === true,
            version: typeof j.version === 'string' && VERSION.test(j.version) ? j.version : null,
            program: num(j.program),
            got: { program: num(j.got?.program), model: num(j.got?.model) },
            digests: Array.isArray(j.digests) ? j.digests.filter((d): d is string => typeof d === 'string') : [],
          }
        : null,
  };
}

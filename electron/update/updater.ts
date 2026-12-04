// The public edition's updater: asks for the signed manifest (electron/update/manifest.ts) at most
// once a day and when I ask in Settings, downloads a newer release's file to a temporary folder,
// and offers to run it only once its size and SHA-256 are the ones the signed manifest names. No
// Electron imports: running the file is the caller's (`launch`), so this is tested on plain Node.
//
// Nothing about the computer is sent: plain GET requests with no headers of ours, no version, no
// id. https only, and a redirect is followed only to the same host.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Edition } from '../shared/profiles';
import type { UpdateStatus } from '../shared/types';
import {
  MANIFEST_MAX_BYTES,
  UPDATE_HOST,
  UPDATE_MANIFEST_URL,
  UPDATE_PUBLIC_KEY,
  isNewer,
  parseManifest,
  platformOf,
  updateKeySet,
  type ManifestProblem,
  type UpdatePackage,
  type UpdatePlatform,
} from './manifest';

/** When the last check was made (ms since epoch), in the settings table. */
export const LAST_CHECK_KEY = 'update.lastCheck';
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
const MANIFEST_TIMEOUT_MS = 10_000;
const DOWNLOAD_TIMEOUT_MS = 30 * 60_000;
const MAX_REDIRECTS = 3;

/** A refusal or a failure with a sentence fit to show. */
export class UpdateError extends Error {}

type Fetch = (url: string, init: { redirect: 'manual'; signal: AbortSignal }) => Promise<Response>;

export interface UpdaterDeps {
  edition: Edition;
  /** False for a development build, which never updates itself. */
  packaged: boolean;
  currentVersion: string;
  /** The running build number, where the build knows it. */
  currentBuild?: number | null;
  platform: string;
  arch: string;
  /** Defaults to UPDATE_PUBLIC_KEY. Tests give a throwaway key. */
  publicKey?: string;
  manifestUrl?: string;
  host?: string;
  fetch: Fetch;
  settings: { getSetting<T>(key: string, fallback: T): T; setSetting(key: string, value: unknown): void };
  /** Where download folders are made (the OS's temporary folder). */
  tempRoot: string;
  /** Runs (or opens) a verified file. Only ever called with a file checked a moment before. */
  launch(file: string, platform: UpdatePlatform): Promise<void>;
  log: {
    info(event: string, data?: Record<string, unknown>): void;
    warn(event: string, data?: Record<string, unknown>): void;
  };
  now?: () => number;
}

const PROBLEM_TEXT: Record<ManifestProblem, string> = {
  'too-large': 'The update information was too large.',
  'not-json': 'The update information could not be read.',
  unsigned: 'The update information is not signed.',
  'bad-signature': "The update information's signature does not match Nightport's release key.",
  'bad-shape': 'The update information is not in the expected form.',
};

/** The status of a build that never checks (the private edition, a missing updater). */
export function unavailableStatus(version: string, reason: string): UpdateStatus {
  return {
    available: false,
    reason,
    version,
    lastCheck: null,
    state: 'idle',
    offer: null,
    progress: null,
    error: null,
    platform: null,
  };
}

interface Ready {
  version: string;
  pkg: UpdatePackage;
  file: string;
  dir: string;
}

export class Updater {
  private readonly key: string;
  private readonly host: string;
  private readonly manifestUrl: string;
  private readonly now: () => number;
  private readonly platform: UpdatePlatform | null;
  private state: UpdateStatus['state'] = 'idle';
  private offer: UpdateStatus['offer'] = null;
  private progress: UpdateStatus['progress'] = null;
  private error: string | null = null;
  private ready: Ready | null = null;
  private inFlight: Promise<UpdateStatus> | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor(private readonly deps: UpdaterDeps) {
    this.key = deps.publicKey ?? UPDATE_PUBLIC_KEY;
    this.host = deps.host ?? UPDATE_HOST;
    this.manifestUrl = deps.manifestUrl ?? UPDATE_MANIFEST_URL;
    this.now = deps.now ?? Date.now;
    this.platform = platformOf(deps.platform, deps.arch);
  }

  /** Why this build does not check, or null where it does. */
  refusal(): string | null {
    if (this.deps.edition !== 'public') return 'Updates are checked in the public edition only.';
    if (!updateKeySet(this.key)) return 'This build has no release key, so it does not check for updates.';
    if (!this.deps.packaged) return 'A development build does not update itself.';
    if (!this.platform) return 'Nightport has no updates for this kind of computer.';
    if (!isHttpsOn(this.manifestUrl, this.host)) return 'The update address is not https on the release host.';
    return null;
  }

  status(): UpdateStatus {
    const reason = this.refusal();
    if (reason) return unavailableStatus(this.deps.currentVersion, reason);
    const last = this.deps.settings.getSetting<number | null>(LAST_CHECK_KEY, null);
    return {
      available: true,
      reason: null,
      version: this.deps.currentVersion,
      lastCheck: typeof last === 'number' ? last : null,
      state: this.state,
      offer: this.offer,
      progress: this.progress,
      error: this.error,
      platform: this.platform,
    };
  }

  /** Checks once a minute after start and then every hour whether a day has passed since the last check. */
  start(): void {
    if (this.refusal()) return;
    const tick = () => void this.checkIfDue();
    const first = setTimeout(tick, 60_000);
    const every = setInterval(tick, 60 * 60_000);
    first.unref?.();
    every.unref?.();
    this.timers.push(first, every);
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  /** The automatic check: at most once a day, and quiet when it fails. */
  async checkIfDue(): Promise<UpdateStatus> {
    if (this.refusal()) return this.status();
    const last = this.deps.settings.getSetting<number | null>(LAST_CHECK_KEY, null);
    if (typeof last === 'number' && this.now() - last < CHECK_EVERY_MS && this.now() >= last) return this.status();
    return this.check(false);
  }

  /** A check (and, for a newer release, its download). Asked for by hand, a failure is shown. */
  check(manual = true): Promise<UpdateStatus> {
    const reason = this.refusal();
    if (reason) return Promise.resolve(this.status());
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.run(manual).finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  /** Runs the downloaded file, after checking its size and SHA-256 once more. */
  async install(): Promise<UpdateStatus> {
    const reason = this.refusal();
    if (reason) throw new UpdateError(reason);
    const ready = this.ready;
    if (!ready || this.state !== 'ready' || !this.platform) throw new UpdateError('No verified update is ready.');
    const ok = await fileMatches(ready.file, ready.pkg).catch(() => false);
    if (!ok) {
      await this.discard();
      this.state = 'error';
      this.error = 'The downloaded update changed on disk, so it was deleted. Check again to download it anew.';
      this.deps.log.warn('update_file_changed', { version: ready.version });
      throw new UpdateError(this.error);
    }
    this.deps.log.info('update_install', { version: ready.version });
    await this.deps.launch(ready.file, this.platform);
    return this.status();
  }

  private async run(manual: boolean): Promise<UpdateStatus> {
    const before = { state: this.state, error: this.error };
    this.deps.settings.setSetting(LAST_CHECK_KEY, this.now());
    this.state = 'checking';
    this.error = null;
    try {
      const text = await this.readManifest();
      const parsed = parseManifest(text, this.key, this.host);
      if (!parsed.ok) throw new UpdateError(PROBLEM_TEXT[parsed.problem]);
      const m = parsed.manifest;
      if (!isNewer(m, this.deps.currentVersion, this.deps.currentBuild ?? null)) {
        await this.discard();
        this.offer = null;
        this.state = 'up-to-date';
        return this.status();
      }
      const pkg = this.platform ? m.platforms[this.platform] : undefined;
      if (!pkg) throw new UpdateError(`Version ${m.version} is out, but not yet for this kind of computer.`);
      this.offer = { version: m.version, notes: m.notes, critical: m.critical, size: pkg.size, page: m.url };
      if (this.ready && this.ready.version === m.version && this.ready.pkg.sha256 === pkg.sha256) {
        this.state = 'ready';
        return this.status();
      }
      await this.discard();
      this.state = 'downloading';
      this.progress = { received: 0, total: pkg.size };
      this.ready = await this.download(m.version, pkg);
      this.progress = null;
      this.state = 'ready';
      this.deps.log.info('update_ready', { version: m.version });
      return this.status();
    } catch (e) {
      this.progress = null;
      const message = e instanceof UpdateError ? e.message : 'Could not reach the update server.';
      this.deps.log.warn('update_check_failed', { manual, error: e instanceof Error ? e.message : String(e) });
      if (manual) {
        this.state = 'error';
        this.error = message;
      } else {
        // The automatic check says nothing when it fails.
        this.state = before.state === 'checking' || before.state === 'downloading' ? 'idle' : before.state;
        this.error = before.error;
        if (this.state === 'ready' && !this.ready) this.state = 'idle';
      }
      return this.status();
    }
  }

  private async readManifest(): Promise<string> {
    const res = await this.get(this.manifestUrl, AbortSignal.timeout(MANIFEST_TIMEOUT_MS));
    const declared = Number(res.headers.get('content-length') ?? '0');
    if (declared > MANIFEST_MAX_BYTES) throw new UpdateError(PROBLEM_TEXT['too-large']);
    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const chunk of readBody(res)) {
      total += chunk.byteLength;
      if (total > MANIFEST_MAX_BYTES) throw new UpdateError(PROBLEM_TEXT['too-large']);
      chunks.push(chunk);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks));
  }

  /** Downloads [pkg] to a new temporary folder, never past its size, and checks size and hash. */
  private async download(version: string, pkg: UpdatePackage): Promise<Ready> {
    const res = await this.get(pkg.url, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS));
    const declared = res.headers.get('content-length');
    if (declared !== null && Number(declared) !== pkg.size)
      throw new UpdateError('The update download is not the size the release names.');
    const dir = await mkdtemp(path.join(this.deps.tempRoot, 'nightport-update-'));
    const file = path.join(dir, pkg.fileName);
    const hash = createHash('sha256');
    let received = 0;
    try {
      const fh = await open(file, 'wx', 0o600);
      try {
        for await (const chunk of readBody(res)) {
          received += chunk.byteLength;
          if (received > pkg.size) throw new UpdateError('The update download is larger than the release names.');
          hash.update(chunk);
          await fh.write(chunk);
          this.progress = { received, total: pkg.size };
        }
      } finally {
        await fh.close();
      }
      if (received !== pkg.size) throw new UpdateError('The update download is not the size the release names.');
      if (hash.digest('hex') !== pkg.sha256)
        throw new UpdateError("The update download's SHA-256 is not the one the release names.");
      return { version, pkg, file, dir };
    } catch (e) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      throw e;
    }
  }

  /** A GET that follows a redirect only to https on the same host, and answers only with 200. */
  private async get(url: string, signal: AbortSignal): Promise<Response> {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isHttpsOn(current, this.host)) throw new UpdateError('The update server sent Nightport to another host.');
      const res = await this.deps.fetch(current, { redirect: 'manual', signal });
      if (res.status >= 300 && res.status < 400) {
        const to = res.headers.get('location');
        await res.body?.cancel().catch(() => undefined);
        if (!to) throw new UpdateError('The update server answered with an empty redirect.');
        current = new URL(to, current).toString();
        continue;
      }
      if (res.status !== 200) {
        await res.body?.cancel().catch(() => undefined);
        throw new UpdateError(`The update server answered ${res.status}.`);
      }
      return res;
    }
    throw new UpdateError('The update server redirected too many times.');
  }

  private async discard(): Promise<void> {
    const ready = this.ready;
    this.ready = null;
    if (this.state === 'ready') this.state = 'idle';
    if (ready) await rm(ready.dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Whether [url] is https on [host] with no user and no port but 443. */
function isHttpsOn(url: string, host: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      u.hostname.toLowerCase() === host &&
      !u.username &&
      !u.password &&
      (u.port === '' || u.port === '443')
    );
  } catch {
    return false;
  }
}

async function* readBody(res: Response): AsyncGenerator<Uint8Array> {
  if (!res.body) return;
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value) yield value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** Whether the file at [file] is [pkg]'s size and SHA-256. */
async function fileMatches(file: string, pkg: UpdatePackage): Promise<boolean> {
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(file, { highWaterMark: 1024 * 1024 })) {
    const buf = chunk as Buffer;
    size += buf.byteLength;
    if (size > pkg.size) return false;
    hash.update(buf);
  }
  return size === pkg.size && hash.digest('hex') === pkg.sha256;
}

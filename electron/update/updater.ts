// The public edition's updater: asks for the signed manifest (electron/update/manifest.ts) once a
// day, when I ask in Settings, and a minute after each start while an update waits. It downloads a
// newer release's file to a folder of its own, and offers to run it only once its size and SHA-256
// are the ones the signed manifest names. No Electron imports: running the file is the caller's
// (`launch`), so this is tested on plain Node.
//
// A verified download is kept across restarts, so putting off Install doesn't download it again. The
// settings only say which folder it is in: it is offered again only once a newly fetched signed
// manifest names its version, size and SHA-256.
//
// Nothing about the computer is sent: plain GET requests with no headers of ours, no version, no
// id. https only, and a redirect is followed only to the same host.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rm, stat, utimes } from 'node:fs/promises';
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
  parseVersion,
  platformOf,
  updateKeySet,
  type ManifestProblem,
  type UpdatePackage,
  type UpdatePlatform,
} from './manifest';

/** When the last check was made (ms since epoch), in the settings table. */
export const LAST_CHECK_KEY = 'update.lastCheck';
/** The version last offered and not yet installed, so a restart offers it again. */
export const PENDING_KEY = 'update.pending';
/** The one download folder there is (see Kept), so a restart finds it again. */
export const KEPT_KEY = 'update.kept';
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
/** Shown in Settings for community and source builds (without NIGHTPORT_OFFICIAL=1). */
export const COMMUNITY_BUILD_UPDATE_REASON = 'This copy was built from source. Update it the way you built it.';
const MANIFEST_TIMEOUT_MS = 10_000;
const DOWNLOAD_TIMEOUT_MS = 30 * 60_000;
const MAX_REDIRECTS = 3;
/** Downloads by itself that may break off and be tried again within the hour. After that, once a day. */
const HOURLY_TRIES = 3;
/** The names mkdtemp gives the download folders. */
const FOLDER = /^nightport-update-\w{6}$/;

/** A refusal or a failure with a sentence fit to show. */
export class UpdateError extends Error {}

type Fetch = (url: string, init: { redirect: 'manual'; signal: AbortSignal }) => Promise<Response>;

export interface UpdaterDeps {
  edition: Edition;
  /** True only in official release builds (NIGHTPORT_OFFICIAL=1). Source builds never contact the update host. */
  officialBuild: boolean;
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
  /**
   * Where download folders are made: a folder of Nightport's own, made when it is needed. Not the
   * computer's temporary folder, where a program held to a sandbox may often write too.
   */
  downloadRoot: string;
  /** The temporary folder, where versions before 1.2.95 put them: only cleared of those. */
  oldRoot?: string;
  /** The AppImage this Nightport runs from, if it does. The folder it is in is never deleted. */
  runningFrom?: string | null;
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

/** A download folder, as the settings remember it. */
interface Kept {
  version: string;
  /** Its name in the folder for downloads. */
  folder: string;
  /** False until the whole file is there and was checked: one cut off half way is never used. */
  whole: boolean;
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
  /** Automatic downloads that broke off since the last whole one. */
  private brokenOff = 0;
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
    if (!this.deps.officialBuild) return COMMUNITY_BUILD_UPDATE_REASON;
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
    void this.sweep();
    const first = setTimeout(tick, 60_000);
    const every = setInterval(tick, 60 * 60_000);
    first.unref?.();
    every.unref?.();
    this.timers.push(first, every);
  }

  /**
   * Downloads of earlier runs. A whole one of a newer version stays for the next check. One cut off
   * half way, or older than this version, goes now, any other after a day.
   */
  private async sweep(): Promise<void> {
    const kept = this.kept();
    if (kept && !(kept.whole && isNewer({ version: kept.version, build: 0 }, this.deps.currentVersion, null)))
      await this.discard();
    for (const root of [this.deps.downloadRoot, this.deps.oldRoot]) {
      if (!root) continue;
      for (const name of await readdir(root).catch(() => [])) {
        const dir = path.join(root, name);
        if (!FOLDER.test(name) || (await this.runsFrom(dir))) continue;
        if (root === this.deps.downloadRoot && name === this.kept()?.folder) continue;
        try {
          if (this.now() - (await stat(dir)).mtimeMs > CHECK_EVERY_MS) await rm(dir, { recursive: true, force: true });
        } catch {
          // In use, or gone by now: another day.
        }
      }
    }
  }

  /** Whether this Nightport is an AppImage in [dir], by whatever links either was reached. */
  private async runsFrom(dir: string): Promise<boolean> {
    const file = this.deps.runningFrom;
    if (!file) return false;
    try {
      return path.dirname(await realpath(file)) === (await realpath(dir));
    } catch {
      // Where it runs from can't be told: no folder goes on a guess.
      return true;
    }
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  /** The automatic check: at most once a day, and quiet when it fails. */
  async checkIfDue(): Promise<UpdateStatus> {
    if (this.refusal()) return this.status();
    // An update found before Nightport was closed is offered again, not forgotten until tomorrow.
    const pending = this.deps.settings.getSetting<string | null>(PENDING_KEY, null);
    if (pending && pending !== this.deps.currentVersion && this.state === 'idle' && !this.offer)
      return this.check(false);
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
    const ok = await isOwn(ready.dir, ready.file)
      .then((own) => own && fileMatches(ready.file, ready.pkg))
      .catch(() => false);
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
    let newer = false;
    this.state = 'checking';
    this.error = null;
    try {
      const text = await this.readManifest();
      const parsed = parseManifest(text, this.key, this.host);
      if (!parsed.ok) throw new UpdateError(PROBLEM_TEXT[parsed.problem]);
      const m = parsed.manifest;
      // Only a check that got an answer counts: one made offline is tried again within the hour.
      this.deps.settings.setSetting(LAST_CHECK_KEY, this.now());
      if (!isNewer(m, this.deps.currentVersion, this.deps.currentBuild ?? null)) {
        await this.discard();
        this.offer = null;
        this.deps.settings.setSetting(PENDING_KEY, null);
        this.state = 'up-to-date';
        return this.status();
      }
      newer = true;
      const pkg = this.platform ? m.platforms[this.platform] : undefined;
      if (!pkg) {
        // One kept from an earlier run has no signed manifest naming it any more, and an offer without a
        // download is no longer the newest: nothing is pending, so the next look is tomorrow's.
        if (!this.ready) {
          this.offer = null;
          this.deps.settings.setSetting(PENDING_KEY, null);
          await this.discard();
        }
        throw new UpdateError(`Version ${m.version} is out, but not yet for this kind of computer.`);
      }
      this.offer = { version: m.version, notes: m.notes, critical: m.critical, size: pkg.size, page: m.url };
      this.deps.settings.setSetting(PENDING_KEY, m.version);
      if (this.ready && this.ready.version === m.version && this.ready.pkg.sha256 === pkg.sha256) {
        this.state = 'ready';
        return this.status();
      }
      const kept = await this.reuse(m.version, pkg);
      if (kept) this.ready = kept;
      else {
        await this.discard();
        this.state = 'downloading';
        this.progress = { received: 0, total: pkg.size };
        this.ready = await this.download(m.version, pkg);
        this.progress = null;
        this.brokenOff = 0;
      }
      this.state = 'ready';
      this.deps.log.info('update_ready', { version: m.version });
      return this.status();
    } catch (e) {
      this.progress = null;
      const message = e instanceof UpdateError ? e.message : 'Could not reach the update server.';
      this.deps.log.warn('update_check_failed', { manual, error: e instanceof Error ? e.message : String(e) });
      if (this.ready) {
        // A checked download can be installed whatever this check ran into.
        this.state = 'ready';
        this.error = manual ? message : null;
      } else if (manual) {
        this.state = 'error';
        this.error = message;
      } else {
        const broke = this.state === 'downloading';
        // The line dropped half way through the download. With no offer standing, the next hourly look
        // tries again (see checkIfDue).
        if (broke && !(e instanceof UpdateError) && ++this.brokenOff <= HOURLY_TRIES) this.offer = null;
        // The automatic check says nothing when it fails: what stood before stands. Not once a newer version
        // was found, though: this one isn't the newest then, whatever the last check said.
        const stale = broke || newer;
        this.state = stale || !['up-to-date', 'error'].includes(before.state) ? 'idle' : before.state;
        this.error = stale ? null : before.error;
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

  /** Downloads [pkg] to a new folder, never past its size, and checks size and hash. */
  private async download(version: string, pkg: UpdatePackage): Promise<Ready> {
    const res = await this.get(pkg.url, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS));
    const declared = res.headers.get('content-length');
    if (declared !== null && Number(declared) !== pkg.size)
      throw new UpdateError('The update download is not the size the release names.');
    await mkdir(this.deps.downloadRoot, { recursive: true });
    const dir = await mkdtemp(path.join(this.deps.downloadRoot, 'nightport-update-'));
    const file = path.join(dir, pkg.fileName);
    const hash = createHash('sha256');
    let received = 0;
    try {
      this.keep({ version, folder: path.basename(dir), whole: false });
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
      this.keep({ version, folder: path.basename(dir), whole: true });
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

  /** The download kept from an earlier run, if it is still the very file the signed manifest names. */
  private async reuse(version: string, pkg: UpdatePackage): Promise<Ready | null> {
    const kept = this.kept();
    if (!kept?.whole || kept.version !== version) return null;
    const dir = path.join(this.deps.downloadRoot, kept.folder);
    const file = path.join(dir, pkg.fileName);
    const ok = await isOwn(dir, file)
      .then((own) => own && fileMatches(file, pkg))
      .catch(() => false);
    return ok ? { version, pkg, file, dir } : null;
  }

  /** Forgets and deletes the download, whether it is ready or was kept from an earlier run. */
  private async discard(): Promise<void> {
    this.ready = null;
    if (this.state === 'ready') this.state = 'idle';
    const kept = this.kept();
    if (!kept) return;
    try {
      this.keep(null);
    } catch {
      // A full disk can't note it. The folder goes all the same, and a name with no folder is no download.
    }
    const dir = path.join(this.deps.downloadRoot, kept.folder);
    if (kept.whole && kept.version === this.deps.currentVersion) {
      // This version was just installed from it, and its installer may still be closing: it has a day
      // from now before sweep() takes it.
      const now = new Date(this.now());
      await utimes(dir, now, now).catch(() => undefined);
    } else await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }

  private keep(kept: Kept | null): void {
    this.deps.settings.setSetting(KEPT_KEY, kept);
  }

  /** What the settings remember, or null where it is not a folder name and version of ours. */
  private kept(): Kept | null {
    const k = this.deps.settings.getSetting<Partial<Kept> | null>(KEPT_KEY, null);
    if (typeof k?.folder !== 'string' || !FOLDER.test(k.folder)) return null;
    if (typeof k.version !== 'string' || !parseVersion(k.version)) return null;
    return { version: k.version, folder: k.folder, whole: k.whole === true };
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

/**
 * Whether [dir] is a folder and [file] a file, neither a link to one, in a folder that on macOS and
 * Linux only I can write. That is how they were made. Asked again before the file is used or run,
 * because a link could be pointed at something else between the check and the start.
 */
async function isOwn(dir: string, file: string): Promise<boolean> {
  const s = await lstat(dir);
  if (!s.isDirectory() || !(await lstat(file)).isFile()) return false;
  return !process.getuid || (s.uid === process.getuid() && (s.mode & 0o022) === 0);
}

/** Whether the file at [file] is [pkg]'s size and SHA-256. Read in pieces, so the window never waits. */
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

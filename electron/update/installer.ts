// Putting a checked update in place. On Windows the Inno Setup installer does it (installer/nightport.iss
// says what each side leaves for the other); an AppImage is swapped for the new one. No Electron
// imports: electron/main.ts quits the app.
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import type { UpdatePackage } from './manifest';

/** A refusal or a failure with a sentence fit to show. */
export class UpdateError extends Error {}

/** Setup's log, in the folder for downloads. */
export const SETUP_LOG = 'setup.log';
/** Setup holds this open in Nightport's folder while it replaces files there. */
export const UPDATING_MARK = '.updating';
/** Left beside it by a Nightport started meanwhile: Setup opens it when it is done. */
export const OPEN_AFTER = '.open-after';
/** How long Windows may take to let Setup run: its question can wait behind another window. */
const ALLOW_MS = 120_000;

export type HowToInstall = 'restart' | 'quit';

/**
 * What Setup is run with. /SILENT keeps its small progress window, so I see why Nightport isn't open.
 * At quit it never closes a Nightport that is open again.
 */
export function setupArgs(how: HowToInstall, pid: number, log: string): string[] {
  const always = ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART', `/LOG=${log}`];
  return how === 'restart'
    ? [...always, '/CLOSEAPPLICATIONS', '/RELAUNCH=1', `/WAITPID=${pid}`]
    : [...always, '/NOCLOSEAPPLICATIONS', `/ONQUIT=${pid}`];
}

/** What an earlier run of Setup left behind. */
function clearLog(log: string): void {
  mkdirSync(path.dirname(log), { recursive: true });
  for (const f of [log, `${log}.cancelled`, `${log}.skipped`]) rmSync(f, { force: true });
}

type Spawn = (file: string, args: string[]) => ChildProcess;
const detached: Spawn = (file, args) => spawn(file, args, { detached: true, stdio: 'ignore' });

/**
 * Starts Setup for a restart and comes back once it runs (its log is there), so Nightport never closes
 * for a Setup that Windows, an antivirus or I stopped. Throws the reason otherwise.
 */
export async function startSetup(
  file: string,
  pid: number,
  log: string,
  o: { run?: Spawn; allowMs?: number; settleMs?: number } = {},
): Promise<void> {
  clearLog(log);
  const child = (o.run ?? detached)(file, setupArgs('restart', pid, log));
  let failed: Error | null = null;
  let code: number | null | undefined;
  child.once('error', (e) => (failed = e));
  child.once('exit', (c) => (code = c));
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const check = () => {
    if (failed)
      throw new UpdateError("Windows didn't let the update start. Download it from the Nightport site instead.");
    if (code === undefined) return;
    // 2: the question Windows asks was answered No (or Setup was cancelled before it began).
    if (code === 2) throw new UpdateError("Windows wasn't allowed to install it, so nothing changed.");
    throw new UpdateError(`The installer stopped before it began (code ${code ?? 'none'}), so nothing changed.`);
  };
  const until = Date.now() + (o.allowMs ?? ALLOW_MS);
  while (!existsSync(log)) {
    check();
    if (Date.now() > until) {
      // A Yes that comes now installs nothing: Setup looks for this first.
      writeFileSync(`${log}.cancelled`, '');
      child.kill();
      throw new UpdateError("Windows didn't start the update in two minutes, so nothing changed. Try it again.");
    }
    await wait(100);
  }
  await wait(o.settleMs ?? 1000);
  check();
  child.unref();
}

/** Starts Setup as Nightport quits. Nothing is waited for: the next start reads how it went. */
export function startSetupAtQuit(file: string, pid: number, log: string, run: Spawn = detached): void {
  clearLog(log);
  const child = run(file, setupArgs('quit', pid, log));
  // The app is on its way out: with no listener an error here would be thrown.
  child.once('error', () => undefined);
  child.unref();
}

/** Whether Setup put the last install at quit off (Nightport was open again). */
export const wasPutOff = (log: string) => existsSync(`${log}.skipped`);

/** Whether this is a copy Setup installed: its uninstaller stands beside it, and I may write there without being asked. */
export function setupInstalled(exe: string): boolean {
  const dir = path.dirname(exe);
  try {
    return readdirSync(dir).some((f) => /^unins\d{3}\.exe$/i.test(f)) && canWrite(dir);
  } catch {
    return false;
  }
}

/** Asked by writing: on Windows a folder's access list isn't in what access() reads. */
function canWrite(dir: string): boolean {
  const probe = path.join(dir, `.write-${process.pid}`);
  try {
    closeSync(openSync(probe, 'wx'));
    unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether Setup is replacing this Nightport's files right now. It holds its mark open to itself, so
 * a mark that opens is one a power cut left behind, and goes.
 */
export function beingReplaced(exe: string): boolean {
  const mark = path.join(path.dirname(exe), UPDATING_MARK);
  if (!existsSync(mark)) return false;
  try {
    closeSync(openSync(mark, 'r'));
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ENOENT';
  }
  try {
    unlinkSync(mark);
  } catch {
    // Not mine to delete: it still holds nobody up.
  }
  return false;
}

/** Asks Setup to open Nightport once it is done with it. */
export function openAfter(exe: string): void {
  try {
    writeFileSync(path.join(path.dirname(exe), OPEN_AFTER), '');
  } catch {
    // Its folder is an administrator's: I open it myself.
  }
}

/** The AppImage this Nightport runs from, when it can be swapped for a new one where it is. */
export function swappable(appImage: string | null | undefined): string | null {
  if (!appImage) return null;
  try {
    const file = realpathSync(appImage);
    accessSync(path.dirname(file), constants.W_OK);
    return lstatSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

function sha256Of(file: string): string {
  const hash = createHash('sha256');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  const fd = openSync(file, 'r');
  try {
    for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0; ) hash.update(buf.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

/** Whether a file is the signed manifest's, read at once: for the moment Nightport quits. */
export function isPackage(file: string, pkg: Pick<UpdatePackage, 'size' | 'sha256'>): boolean {
  try {
    const s = lstatSync(file);
    return s.isFile() && s.size === pkg.size && sha256Of(file) === pkg.sha256;
  } catch {
    return false;
  }
}

/**
 * Puts the new AppImage in the old one's place, under its name, so every shortcut still opens it.
 * Copied beside it, checked there, then renamed over it: it is one or the other, never half of
 * one, and the running Nightport keeps the file it has open.
 */
export function swapAppImage(file: string, target: string, pkg: Pick<UpdatePackage, 'size' | 'sha256'>): void {
  const next = path.join(path.dirname(target), `.${path.basename(target)}.new`);
  try {
    rmSync(next, { force: true });
    copyFileSync(file, next, constants.COPYFILE_EXCL);
    chmodSync(next, 0o755);
    if (!isPackage(next, pkg)) throw new Error('The copy is not the same file.');
    renameSync(next, target);
  } catch (e) {
    rmSync(next, { force: true });
    throw new UpdateError(
      `The new version couldn't be put at ${target}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

/** Opens a program once this one is gone (a minute at most), so the two never run at once. */
export function openOnceClosed(program: string, pid: number): void {
  const wait = 'n=0; while kill -0 "$1" 2>/dev/null && [ $n -lt 300 ]; do sleep 0.2; n=$((n+1)); done; exec "$2"';
  // What the old AppImage told its own program is not for the new one.
  const { APPIMAGE: _a, APPDIR: _d, ARGV0: _v, OWD: _o, ...env } = process.env;
  spawn('/bin/sh', ['-c', wait, 'sh', String(pid), program], { detached: true, stdio: 'ignore', env }).unref();
}

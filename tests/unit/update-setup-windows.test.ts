import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  OPEN_AFTER,
  SETUP_LOG,
  beingReplaced,
  openAfter,
  setupInstalled,
  startSetup,
  startSetupAtQuit,
  wasPutOff,
} from '../../electron/update/installer';

// An update put in place on Windows, for real: setups of a stand-in program made from
// installer/nightport.iss itself, with another name, id and program, no shortcuts, and a folder of
// their own in the temporary folder. They are uninstalled at the end and never touch an installed
// Nightport. Runs only when asked: NIGHTPORT_SETUP_TEST=1, with Inno Setup 6 (about a minute).

const ISCC = path.join(process.env.LOCALAPPDATA ?? homedir(), 'Programs', 'Inno Setup 6', 'ISCC.exe');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const on = process.platform === 'win32' && process.env.NIGHTPORT_SETUP_TEST === '1' && existsSync(ISCC);
const EXE = 'NpStandIn.exe';

/**
 * Notes each start, with the version installed, and stays until told to quit. It reads the setup's
 * mark as Nightport does (beingReplaced), and `--type=` starts it as a helper process.
 */
const PROGRAM = `
using System; using System.IO; using System.Threading; using System.Diagnostics;
class P { static void Main(string[] a) {
  string dir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\\\'); string up = Path.GetDirectoryName(dir);
  int pid = Process.GetCurrentProcess().Id;
  string kind = a.Length > 0 && a[0].StartsWith("--type=") ? "helper" : "app";
  if (kind == "app") try { using (File.Open(Path.Combine(dir, ".updating"), FileMode.Open)) {} }
    catch (FileNotFoundException) {} catch (IOException) {
      File.WriteAllText(Path.Combine(dir, ".open-after"), ""); File.AppendAllText(Path.Combine(up, "turned-away.log"), pid + "\\n"); return; }
  File.AppendAllText(Path.Combine(up, "starts.log"), pid + " " + kind + " " + File.ReadAllText(Path.Combine(dir, "version.txt")) + "\\n");
  for (int i = 0; i < 1200 && !File.Exists(Path.Combine(up, "quit-" + pid)); i++) Thread.Sleep(100);
} }`;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => boolean, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`Waited too long for ${what}`);
    await wait(50);
  }
}

describe.skipIf(!on)('an update put in place by the real setup script', () => {
  let t: string;
  let app: string;
  let exe: string;
  let log: string;
  const setups = new Map<string, string>();

  const version = () => readFileSync(path.join(app, 'version.txt'), 'utf8');
  const starts = () => {
    const f = path.join(t, 'starts.log');
    if (!existsSync(f)) return [];
    return readFileSync(f, 'utf8')
      .trim()
      .split('\n')
      .map((l) => ({ pid: Number(l.split(' ')[0]), kind: l.split(' ')[1]!, version: l.split(' ')[2]! }));
  };
  async function start(...args: string[]): Promise<number> {
    const n = starts().length;
    spawn(exe, args, { detached: true, stdio: 'ignore' }).unref();
    await until('the stand-in to start', () => starts().length > n);
    return starts().at(-1)!.pid;
  }
  const quit = (pid: number) => writeFileSync(path.join(t, `quit-${pid}`), '');
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  /** Setup and the copy of itself it runs from the temporary folder, both gone. */
  const setupRuns = () => /-Setup-x64/i.test(spawnSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' }).stdout);
  const setupDone = () => until('Setup to end', () => !setupRuns());
  const logText = () => readFileSync(log, 'utf8');

  beforeAll(async () => {
    t = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'np-setup-test-')));
    app = path.join(t, 'Stand In');
    exe = path.join(app, EXE);
    log = path.join(t, 'data folder', 'updates', SETUP_LOG);
    const cs = path.join(t, 'p.cs');
    writeFileSync(cs, PROGRAM);
    execFileSync(CSC, ['/nologo', '/target:winexe', `/out:${path.join(t, EXE)}`, cs]);
    const installer = path.resolve('installer');
    for (const v of ['1.0.0', '2.0.0', '3.0.0', '4.0.0']) {
      const build = path.join(t, `build-${v}`);
      mkdirSync(build);
      writeFileSync(path.join(build, EXE), readFileSync(path.join(t, EXE)));
      writeFileSync(path.join(build, 'version.txt'), v);
      // Something to copy for a moment, so a start in the middle of it can be tried.
      if (v === '3.0.0') writeFileSync(path.join(build, 'large.bin'), Buffer.alloc(600 * 1024 * 1024, 7));
      let s = readFileSync('installer/nightport.iss', 'utf8').replace(/\r\n/g, '\n');
      const swap = (from: string, to: string) => {
        expect(s.split(from).length, `one "${from}" in the script`).toBe(2);
        s = s.replace(from, () => to);
      };
      swap('#define AppName "Nightport"', '#define AppName "NpUpdateStandIn"');
      swap('#define AppExeName "Nightport.exe"', `#define AppExeName "${EXE}"`);
      swap('AppId={{6E2C1B9A-4F7D-4C3E-9A51-2D8B7E0F3C64}', 'AppId={{A7D0C5E2-3B19-4E6B-8F52-6C1E9B7D4A03}');
      swap('OutputBaseFilename=Nightport-', 'OutputBaseFilename=NpStandIn-');
      swap('Compression=lzma2/ultra64', 'Compression=none');
      swap('SolidCompression=yes', 'SolidCompression=no');
      for (const f of ['..\\assets\\icon.ico', 'images\\wizard_back_*.png'])
        swap(`=${f}\n`, `=${path.join(installer, f)}\n`);
      // No shortcut: this is nobody's program.
      s = s.slice(0, s.indexOf('[Icons]')) + s.slice(s.indexOf('[Run]'));
      expect(s).toContain('function PrepareToInstall');
      const iss = path.join(t, `s-${v}.iss`);
      writeFileSync(iss, `\ufeff${s}`);
      execFileSync(
        ISCC,
        ['/Qp', `/DAppVersion=${v}`, `/DBuildDir=${build}`, `/DOutputDir=${path.join(t, 'out')}`, iss],
        {
          encoding: 'utf8',
        },
      );
      setups.set(v, path.join(t, 'out', `NpStandIn-${v}-Setup-x64.exe`));
    }
    // The first install, as I would do it but without its pages.
    execFileSync(setups.get('1.0.0')!, [
      '/VERYSILENT',
      '/SUPPRESSMSGBOXES',
      '/NORESTART',
      '/CURRENTUSER',
      `/DIR=${app}`,
    ]);
  }, 240_000);

  afterAll(async () => {
    if (!t) return;
    for (const s of starts()) quit(s.pid);
    await wait(500);
    const un = path.join(app, 'unins000.exe');
    if (existsSync(un)) spawnSync(un, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART']);
    await until('the uninstaller', () => !existsSync(un), 30_000).catch(() => undefined);
    rmSync(t, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  }, 60_000);

  it('knows an installed copy from one that was only unpacked', () => {
    expect(version()).toBe('1.0.0');
    expect(setupInstalled(exe)).toBe(true);
    expect(setupInstalled(path.join(t, 'build-1.0.0', EXE))).toBe(false);
    expect(readdirSync(app).some((f) => f.startsWith('.'))).toBe(false);
  });

  it('at quit: waits for it to close, ends the helper it left behind, installs, and opens nothing', async () => {
    const pid = await start();
    const helper = await start('--type=renderer');
    startSetupAtQuit(setups.get('2.0.0')!, pid, log);
    await until('the log', () => existsSync(log));
    await wait(1500);
    expect(version()).toBe('1.0.0');
    quit(pid);
    await until('the new version', () => version() === '2.0.0');
    await setupDone();
    expect(alive(helper)).toBe(false);
    expect(logText()).toContain('was left behind by Nightport and was ended');
    expect(starts()).toHaveLength(2);
    expect(wasPutOff(log)).toBe(false);
    expect(beingReplaced(exe)).toBe(false);
    // It went to where the copy is, not to the default folder.
    expect(readFileSync(log, 'utf8')).toContain(`Dest filename: ${path.join(app, 'version.txt')}`);
  }, 90_000);

  it('at quit, open again by then: installs nothing, closes nothing, and says it was put off', async () => {
    const pid = await start();
    const again = await start();
    startSetupAtQuit(setups.get('3.0.0')!, pid, log);
    await until('the log', () => existsSync(log));
    quit(pid);
    await until('the word that it was put off', () => wasPutOff(log));
    await setupDone();
    expect(version()).toBe('2.0.0');
    expect(alive(again)).toBe(true);
    quit(again);
    await until('it to close', () => !alive(again));
  }, 90_000);

  it('opened while files are replaced: it steps aside, and Setup opens the new version after', async () => {
    const pid = await start();
    const before = starts().length;
    startSetupAtQuit(setups.get('3.0.0')!, pid, log);
    await until('the log', () => existsSync(log));
    quit(pid);
    await until('the mark', () => beingReplaced(exe));
    // What Nightport does then (electron/main.ts).
    openAfter(exe);
    spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
    await until('the new version to open', () => starts().length > before);
    await setupDone();
    expect(version()).toBe('3.0.0');
    expect(starts().at(-1)).toMatchObject({ kind: 'app', version: '3.0.0' });
    expect(existsSync(path.join(app, OPEN_AFTER))).toBe(false);
    expect(beingReplaced(exe)).toBe(false);
    quit(starts().at(-1)!.pid);
  }, 90_000);

  it('Restart to update: says so once Setup runs, waits for it to close, installs and opens the new version', async () => {
    const pid = await start();
    const before = starts().length;
    await startSetup(setups.get('4.0.0')!, pid, log);
    expect(version()).toBe('3.0.0');
    quit(pid);
    await until('the new version to open', () => starts().length > before);
    await setupDone();
    expect(starts().slice(before)).toEqual([expect.objectContaining({ kind: 'app', version: '4.0.0' })]);
    quit(starts().at(-1)!.pid);
  }, 90_000);

  it('still does what versions before 1.2.98 ask of it: /RELAUNCH=1 alone', async () => {
    const pid = await start();
    const before = starts().length;
    spawn(setups.get('2.0.0')!, ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/CLOSEAPPLICATIONS', '/RELAUNCH=1'], {
      detached: true,
      stdio: 'ignore',
    }).unref();
    await wait(1500);
    quit(pid);
    await until('it to open again', () => starts().length > before);
    await setupDone();
    expect(starts().at(-1)).toMatchObject({ version: '2.0.0' });
    quit(starts().at(-1)!.pid);
  }, 90_000);

  it('one I stopped waiting for installs nothing, whenever it gets to run', async () => {
    const was = createHash('sha256')
      .update(readFileSync(path.join(app, 'version.txt')))
      .digest('hex');
    writeFileSync(`${log}.cancelled`, '');
    const r = spawnSync(setups.get('4.0.0')!, [
      '/SILENT',
      '/SUPPRESSMSGBOXES',
      `/LOG=${log}`,
      '/RELAUNCH=1',
      '/WAITPID=1',
    ]);
    expect(r.status).not.toBe(0);
    expect(
      createHash('sha256')
        .update(readFileSync(path.join(app, 'version.txt')))
        .digest('hex'),
    ).toBe(was);
    expect(logText()).toContain('stopped waiting');
  }, 60_000);
});

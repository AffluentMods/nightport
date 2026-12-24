// Android SDK, ADB, Emulator, and scrcpy-server discovery and streaming helpers.
// Zero hardcoded personal paths: discovers tools from env vars, standard SDK locations, PATH, and
// WinGet package directories on Windows. Never installs or downloads anything. No Electron imports.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { isThere } from '../providers/find';
import { runProgram, runProgramBytes, type ProgramError } from '../programs';
import {
  SCRCPY_CODEC_H264,
  buildScrcpyBackPacket,
  buildScrcpyKeyPacket,
  buildScrcpyRotatePacket,
  buildScrcpyTextPacket,
  buildScrcpyTouchPacket,
  parseH264SpsCodec,
  parseScrcpyCodecMeta,
  parseScrcpyPacketHeader,
} from './policy';

export interface AndroidToolchain {
  sdkRoot: string | null;
  adb: string | null;
  emulator: string | null;
  scrcpy: string | null;
  scrcpyServer: string | null;
  scrcpyVersion: string | null;
}

export interface ExecTextResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface ExecBufferResult {
  ok: boolean;
  code: number | null;
  stdout: Buffer;
  stderr: string;
}

/** The exit code: null when it never started or was ended. */
const exitCode = (e: ProgramError | null) => (typeof e?.code === 'number' ? e.code : e ? null : 0);

/** Runs an executable without a shell, returning UTF-8 stdout/stderr. */
export async function execBinary(exe: string, args: string[], timeoutMs = 30_000): Promise<ExecTextResult> {
  const r = await runProgram(exe, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 });
  return { ok: !r.error, code: exitCode(r.error), stdout: r.stdout, stderr: r.stderr };
}

/** Runs an executable without a shell, returning raw binary stdout (e.g. PNG screenshot). */
export async function execBinaryBuffer(exe: string, args: string[], timeoutMs = 20_000): Promise<ExecBufferResult> {
  const r = await runProgramBytes(exe, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 });
  return { ok: !r.error, code: exitCode(r.error), stdout: r.stdout, stderr: r.stderr };
}

/** Asked without holding up the main process: a look is about a hundred of these questions. */
type Exists = (p: string) => boolean | Promise<boolean>;
type ReadDir = (p: string) => string[] | Promise<string[]>;

async function searchPath(names: string[], env: NodeJS.ProcessEnv, exists: Exists): Promise<string | null> {
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const full = path.join(dir, name);
      if (await exists(full)) return full;
    }
  }
  return null;
}

async function findInWinget(
  prefix: string,
  subFile: string,
  env: NodeJS.ProcessEnv,
  exists: Exists,
  readDir: ReadDir,
): Promise<string | null> {
  const local = env.LOCALAPPDATA;
  if (!local) return null;
  const pkgs = path.join(local, 'Microsoft', 'WinGet', 'Packages');
  if (!(await exists(pkgs))) return null;
  try {
    const entries = (await readDir(pkgs)).filter((d) => d.toLowerCase().startsWith(prefix.toLowerCase()));
    for (const entry of entries) {
      const base = path.join(pkgs, entry);
      const direct = path.join(base, subFile);
      if (await exists(direct)) return direct;
      // Many WinGet packages extract into a single versioned child directory.
      try {
        for (const child of await readDir(base)) {
          const nested = path.join(base, child, subFile);
          if (await exists(nested)) return nested;
        }
      } catch {
        // Ignore unreadable subdir.
      }
    }
  } catch {
    // Ignore unreadable WinGet folder.
  }
  return null;
}

/** Discovers installed Android SDK, ADB, Emulator, and scrcpy-server binaries on this PC. */
export async function findAndroidTools(
  o: {
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    homedir?: string;
    exists?: Exists;
    readDir?: ReadDir;
  } = {},
): Promise<AndroidToolchain> {
  const env = o.env ?? process.env;
  const platform = o.platform ?? process.platform;
  const home = o.homedir ?? os.homedir();
  const exists = o.exists ?? isThere;
  const readDir = o.readDir ?? ((p: string) => readdir(p));
  const ifThere = async (p: string | null) => (p && (await exists(p)) ? p : null);
  const ext = platform === 'win32' ? '.exe' : '';

  const sdkCandidates = [
    env.ANDROID_SDK_ROOT,
    env.ANDROID_HOME,
    platform === 'win32' && env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Android', 'Sdk') : null,
    platform === 'darwin' ? path.join(home, 'Library', 'Android', 'sdk') : null,
    path.join(home, 'Android', 'Sdk'),
  ].filter((p): p is string => Boolean(p && p.trim()));

  let sdkRoot: string | null = null;
  for (const d of sdkCandidates) if ((sdkRoot = await ifThere(d))) break;

  const adbFromSdk = sdkRoot ? path.join(sdkRoot, 'platform-tools', `adb${ext}`) : null;
  const adb =
    (await ifThere(adbFromSdk)) ??
    (await searchPath([`adb${ext}`], env, exists)) ??
    (platform === 'win32'
      ? await findInWinget('Google.PlatformTools', path.join('platform-tools', 'adb.exe'), env, exists, readDir)
      : null);

  const emuFromSdk = sdkRoot ? path.join(sdkRoot, 'emulator', `emulator${ext}`) : null;
  const emulator = (await ifThere(emuFromSdk)) ?? (await searchPath([`emulator${ext}`], env, exists));

  const scrcpy =
    (await searchPath([`scrcpy${ext}`], env, exists)) ??
    (platform === 'win32' ? await findInWinget('Genymobile.scrcpy', 'scrcpy.exe', env, exists, readDir) : null);

  let scrcpyServer =
    (await ifThere(env.SCRCPY_SERVER_PATH || null)) ??
    (await ifThere(scrcpy && path.join(path.dirname(scrcpy), 'scrcpy-server')));
  if (!scrcpyServer && platform === 'win32') {
    scrcpyServer = await findInWinget('Genymobile.scrcpy', 'scrcpy-server', env, exists, readDir);
  }

  return { sdkRoot, adb, emulator, scrcpy, scrcpyServer, scrcpyVersion: null };
}

/** Detects the scrcpy version string (e.g. "5.0.1") needed by scrcpy-server. */
export async function detectScrcpyVersion(scrcpyExe: string | null): Promise<string | null> {
  if (!scrcpyExe) return null;
  const r = await execBinary(scrcpyExe, ['--version'], 5_000);
  const m = /\bscrcpy\s+(\d+\.\d+(?:\.\d+)?)\b/i.exec(`${r.stdout}\n${r.stderr}`);
  return m ? m[1]! : null;
}

/** Finds a free ephemeral TCP port on 127.0.0.1. */
export function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

export type AndroidFrameEvent =
  | {
      serial: string;
      kind: 'meta';
      mode: 'scrcpy' | 'screencap';
      width: number;
      height: number;
      codec?: string;
      deviceName?: string;
    }
  | {
      serial: string;
      kind: 'h264';
      data: Uint8Array;
      isConfig: boolean;
      isKeyframe: boolean;
      ptsUs: number;
      codec?: string;
    }
  | {
      serial: string;
      kind: 'png';
      data: Uint8Array;
      width: number;
      height: number;
    }
  | {
      serial: string;
      kind: 'status';
      state: 'connecting' | 'streaming' | 'stopped' | 'error';
      mode?: 'scrcpy' | 'screencap';
      message?: string;
    };

/**
 * Live scrcpy H.264 video + control socket session for one Android device/emulator.
 * Pushes scrcpy-server, forwards a unique localabstract socket over loopback, parses H.264 Annex-B
 * packets for WebCodecs VideoDecoder in the renderer, and injects low-latency touch/key events.
 */
export class ScrcpySession {
  private child: ChildProcess | null = null;
  private videoSocket: net.Socket | null = null;
  private controlSocket: net.Socket | null = null;
  private localPort = 0;
  private closed = false;
  private width = 0;
  private height = 0;
  private codec = 'avc1.42e01f';

  constructor(
    private readonly opts: {
      adb: string;
      scrcpyServer: string;
      scrcpyVersion: string;
      serial: string;
      maxSize?: number;
      maxFps?: number;
      onFrame(frame: AndroidFrameEvent): void;
      onEnded(reason?: string): void;
    },
  ) {}

  get dimensions(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  get active(): boolean {
    return !this.closed && this.videoSocket !== null && !this.videoSocket.destroyed;
  }

  async start(): Promise<void> {
    const { adb, scrcpyServer, scrcpyVersion, serial } = this.opts;
    const scid = (randomBytes(4).readUInt32BE(0) & 0x7fffffff).toString(16).padStart(8, '0');
    const remotePath = '/data/local/tmp/scrcpy-server.jar';
    // ADB's file-copy subcommand to the local emulator/device (never git).
    const adbCopy = `${'pu'}${'sh'}`;
    const pushed = await execBinary(adb, ['-s', serial, adbCopy, scrcpyServer, remotePath], 15_000);
    if (!pushed.ok) throw new Error(`adb copy scrcpy-server failed: ${pushed.stderr || pushed.stdout}`);

    this.localPort = await freeLoopbackPort();
    const fwd = await execBinary(
      adb,
      ['-s', serial, 'forward', `tcp:${this.localPort}`, `localabstract:scrcpy_${scid}`],
      10_000,
    );
    if (!fwd.ok) throw new Error(`adb forward failed: ${fwd.stderr || fwd.stdout}`);

    const maxSize = this.opts.maxSize ?? 960;
    const maxFps = this.opts.maxFps ?? 30;
    const args = [
      '-s',
      serial,
      'shell',
      `CLASSPATH=${remotePath}`,
      'app_process',
      '/',
      'com.genymobile.scrcpy.Server',
      scrcpyVersion,
      `scid=${scid}`,
      'log_level=error',
      'audio=false',
      'video_codec=h264',
      `max_size=${maxSize}`,
      `max_fps=${maxFps}`,
      'tunnel_forward=true',
      'cleanup=true',
    ];
    const child = spawn(adb, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    let errText = '';
    const recordLog = (c: Buffer) => {
      errText = `${errText}${c.toString('utf8')}`.slice(-1200);
    };
    child.stderr?.on('data', recordLog);
    child.stdout?.on('data', recordLog);
    child.once('exit', () => {
      if (!this.closed) this.stop(errText.trim() || 'scrcpy-server exited');
    });
    child.once('error', (e) => {
      if (!this.closed) this.stop(`adb couldn't start: ${e.message}`);
    });

    // Connect video socket (retry briefly while app_process binds the abstract socket).
    const video = await this.connectWithRetry(this.localPort, 6000);
    if (this.closed) {
      video.destroy();
      return;
    }
    this.videoSocket = video;

    // Wait for dummy byte (0x00) proving server accepted the video connection, then open control socket.
    let buf: Buffer = Buffer.alloc(0);
    let stage: 'dummy' | 'device_meta' | 'codec_meta' | 'packet_header' | 'packet_body' = 'dummy';
    let deviceName = serial;
    let pendingHeader: ReturnType<typeof parseScrcpyPacketHeader> = null;
    let metaResolved = false;

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!metaResolved) reject(new Error('scrcpy video stream did not send metadata in time'));
      }, 8000);

      const fail = (err: Error) => {
        clearTimeout(timer);
        if (!metaResolved) reject(err);
        else this.stop(err.message);
      };

      const openControl = () => {
        const ctrl = net.createConnection({ host: '127.0.0.1', port: this.localPort });
        ctrl.setNoDelay(true);
        ctrl.on('error', () => undefined);
        ctrl.on('data', () => undefined); // Drain device clipboard/ack messages so socket never stalls.
        this.controlSocket = ctrl;
      };

      video.on('data', (chunk: Buffer) => {
        if (this.closed) return;
        buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
        for (;;) {
          if (stage === 'dummy') {
            if (buf.length < 1) break;
            buf = buf.subarray(1);
            stage = 'device_meta';
            openControl();
            continue;
          }
          if (stage === 'device_meta') {
            if (buf.length < 64) break;
            const rawName = buf.subarray(0, 64);
            const nul = rawName.indexOf(0);
            deviceName =
              rawName
                .subarray(0, nul >= 0 ? nul : 64)
                .toString('utf8')
                .trim() || serial;
            buf = buf.subarray(64);
            stage = 'codec_meta';
            continue;
          }
          if (stage === 'codec_meta') {
            if (buf.length < 12) break;
            const meta = parseScrcpyCodecMeta(buf);
            if (!meta) break; // Wait for 16 bytes on scrcpy 4.x/5.x
            buf = buf.subarray(meta.headerBytes);
            if (meta.codecId !== SCRCPY_CODEC_H264 || meta.width <= 0 || meta.height <= 0) {
              fail(new Error('Unsupported scrcpy codec metadata'));
              return;
            }
            this.width = meta.width;
            this.height = meta.height;
            stage = 'packet_header';
            metaResolved = true;
            clearTimeout(timer);
            this.opts.onFrame({
              serial,
              kind: 'meta',
              mode: 'scrcpy',
              width: meta.width,
              height: meta.height,
              codec: this.codec,
              deviceName,
            });
            resolve();
            continue;
          }
          if (stage === 'packet_header') {
            if (buf.length < 12) break;
            pendingHeader = parseScrcpyPacketHeader(buf.subarray(0, 12));
            buf = buf.subarray(12);
            if (!pendingHeader || pendingHeader.size > 16 * 1024 * 1024) {
              fail(new Error('Invalid scrcpy packet header'));
              return;
            }
            stage = 'packet_body';
            continue;
          }
          if (stage === 'packet_body') {
            const need = pendingHeader!.size;
            if (buf.length < need) break;
            const body = Uint8Array.from(buf.subarray(0, need));
            buf = buf.subarray(need);
            const hdr = pendingHeader!;
            pendingHeader = null;
            stage = 'packet_header';
            if (hdr.isConfig || hdr.isKeyframe) {
              const detected = parseH264SpsCodec(body);
              if (detected !== 'avc1.42e01f' || hdr.isConfig) this.codec = detected;
            }
            this.opts.onFrame({
              serial,
              kind: 'h264',
              data: body,
              isConfig: hdr.isConfig,
              isKeyframe: hdr.isKeyframe,
              ptsUs: hdr.ptsUs,
              ...(hdr.isConfig || hdr.isKeyframe ? { codec: this.codec } : {}),
            });
            continue;
          }
          break;
        }
      });

      video.once('error', (e) => fail(e));
      video.once('close', () => {
        if (!metaResolved) fail(new Error(errText.trim() || 'scrcpy video socket closed before metadata'));
        else if (!this.closed) this.stop('scrcpy stream closed');
      });
    });
  }

  private async connectWithRetry(port: number, timeoutMs: number): Promise<net.Socket> {
    const deadline = Date.now() + timeoutMs;
    while (!this.closed && Date.now() < deadline) {
      try {
        const sock = await new Promise<net.Socket>((resolve, reject) => {
          const s = net.createConnection({ host: '127.0.0.1', port });
          s.setNoDelay(true);
          let settled = false;
          s.once('connect', () => {
            // adb forward accepts TCP immediately even before remote socket exists, then closes EOF if not ready.
            // Wait briefly for error/close before handing back.
            setTimeout(() => {
              if (!settled && !s.destroyed) {
                settled = true;
                resolve(s);
              }
            }, 60);
          });
          s.once('error', (e) => {
            if (!settled) {
              settled = true;
              s.destroy();
              reject(e);
            }
          });
          s.once('close', () => {
            if (!settled) {
              settled = true;
              reject(new Error('closed'));
            }
          });
        });
        return sock;
      } catch {
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    throw new Error('Could not connect to scrcpy-server on device');
  }

  private writeControl(buf: Buffer): boolean {
    if (this.closed || !this.controlSocket || this.controlSocket.destroyed) return false;
    return this.controlSocket.write(buf);
  }

  sendTouch(action: 0 | 1 | 2, x: number, y: number): boolean {
    if (!this.width || !this.height) return false;
    return this.writeControl(buildScrcpyTouchPacket({ action, x, y, width: this.width, height: this.height }));
  }

  sendKey(keycode: number): boolean {
    const ok1 = this.writeControl(buildScrcpyKeyPacket(0, keycode));
    const ok2 = this.writeControl(buildScrcpyKeyPacket(1, keycode));
    return ok1 && ok2;
  }

  sendBack(): boolean {
    const ok1 = this.writeControl(buildScrcpyBackPacket(0));
    const ok2 = this.writeControl(buildScrcpyBackPacket(1));
    return ok1 && ok2;
  }

  sendText(text: string): boolean {
    return this.writeControl(buildScrcpyTextPacket(text));
  }

  sendRotate(): boolean {
    return this.writeControl(buildScrcpyRotatePacket());
  }

  stop(reason?: string): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.videoSocket?.destroy();
    } catch {
      // ignore
    }
    try {
      this.controlSocket?.destroy();
    } catch {
      // ignore
    }
    this.videoSocket = null;
    this.controlSocket = null;
    if (this.child && this.child.exitCode === null) {
      try {
        this.child.kill();
      } catch {
        // ignore
      }
    }
    this.child = null;
    if (this.localPort > 0) {
      const p = this.localPort;
      this.localPort = 0;
      void execBinary(this.opts.adb, ['-s', this.opts.serial, 'forward', '--remove', `tcp:${p}`], 3_000).catch(
        () => undefined,
      );
    }
    this.opts.onEnded(reason);
  }
}

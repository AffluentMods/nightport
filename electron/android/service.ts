// Android emulator and device manager + built-in gated MCP server ("android_device").
// Manages headless AVD lifecycle, connected USB/Wi-Fi devices, scrcpy H.264 streaming (with
// automatic ADB screencap fallback), interactive touch/key controls, logcat, APK installs, and the
// gated loopback MCP server for Claude, Codex, and Gemini chats. No Electron imports.
import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { ResourceLockManager, ResourceLockSnapshot } from '../chat/resource-lock';
import type { Logger } from '../log';
import type { ResolvedMcpServer } from '../mcp/servers';
import { CHECK_MS, isThere, MISS_MS } from '../providers/find';
import {
  ANDROID_ACT_TOOLS,
  ANDROID_KEYCODES,
  ANDROID_LOCK,
  ANDROID_READ_TOOLS,
  ANDROID_SERVER,
  androidToolOf,
  classifyAndroidTool,
  describeAndroidCard,
  isValidActivityName,
  isValidAvdName,
  isValidPackageName,
  isValidSerial,
  parseAdbDevices,
  parseLogcatOutput,
  resolveAndroidKeycode,
  type LogcatEntry,
  type ParsedAdbDevice,
} from './policy';
import {
  ScrcpySession,
  detectScrcpyVersion,
  execBinary,
  execBinaryBuffer,
  findAndroidTools,
  type AndroidFrameEvent,
  type AndroidToolchain,
  type ExecBufferResult,
  type ExecTextResult,
} from './tools';

export const ANDROID_BRIDGE_KEY = 'androidBridgeEnabled';

/** Between two pictures of the screen without scrcpy: this at least, and as long as the last one took. */
const SCREENCAP_REST_MS = 220;
const SCREENCAP_REST_MAX_MS = 10_000;

export interface AndroidDeviceInfo extends ParsedAdbDevice {
  avdName: string | null;
  managed: boolean;
}

export interface AndroidStatus {
  sdkFound: boolean;
  adbFound: boolean;
  emulatorFound: boolean;
  scrcpyFound: boolean;
  scrcpyVersion: string | null;
  avds: string[];
  devices: AndroidDeviceInfo[];
  bridgeEnabled: boolean;
  streamingSerial: string | null;
  streamMode: 'scrcpy' | 'screencap' | null;
  lock: ResourceLockSnapshot;
  error: string | null;
}

export type AndroidGate =
  | { kind: 'read' }
  | {
      kind: 'card';
      description: string;
      decide(allow: boolean): void;
      /** The phone on USB this is about: off Auto it asks at every step; on Auto once per chat (manager.ts). */
      phone?: string;
    }
  | { kind: 'refuse'; reason: string };

export interface AndroidServiceDeps {
  log: Logger;
  version: string;
  locks: ResourceLockManager;
  chatInfo(chatId: number): { holderLabel: string; worktreePath: string } | null;
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
  onFrame?(frame: AndroidFrameEvent): void;
}

export interface AndroidServiceOptions {
  /** Deterministic fake Android device for E2E and unit tests (no real AVD booted). */
  fake?: boolean;
  /** Injectable runners for unit tests. */
  execText?: (exe: string, args: string[], timeoutMs?: number) => Promise<ExecTextResult>;
  execBuf?: (exe: string, args: string[], timeoutMs?: number) => Promise<ExecBufferResult>;
  findTools?: () => AndroidToolchain | Promise<AndroidToolchain>;
  now?: () => number;
}

type McpContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
interface McpResult {
  content: McpContent[];
  isError?: boolean;
}

interface ArmedCall {
  chatId: number;
  key: string;
  tool: string;
  generation: number;
  worktreePath: string;
  /** The device the card named (null: a step with no device, like starting an emulator). */
  serial: string | null;
  at: number;
}

const ARMED_MS = 10 * 60_000;

/** Minimal valid 1x1 dark PNG (used in fake test mode). */
const FAKE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const mcpText = (t: string, isError = false): McpResult => ({ content: [{ type: 'text', text: t }], isError });

function canonicalArgsKey(tool: string, args: Record<string, unknown>): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v as object)
              .sort()
              .map((k) => [k, sort((v as Record<string, unknown>)[k])]),
          )
        : v;
  return `${tool}:${JSON.stringify(sort(args))}`;
}

function parsePngDimensions(buf: Buffer): { width: number; height: number } {
  // PNG IHDR chunk starts at byte 16 (width: u32be, height: u32be).
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  return { width: 1080, height: 1920 };
}

function insideRoot(root: string, abs: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(abs));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

const TOOL_SPECS: Record<string, { description: string; inputSchema: Record<string, unknown> }> = {
  list_devices: {
    description: 'List connected Android emulators and USB devices, plus available AVDs.',
    inputSchema: { type: 'object', properties: {} },
  },
  screenshot: {
    description: 'Capture a PNG screenshot of the Android device screen.',
    inputSchema: {
      type: 'object',
      properties: {
        serial: { type: 'string', description: 'Optional ADB device serial (defaults to first online device).' },
      },
    },
  },
  get_logcat: {
    description: 'Read recent Android logcat warnings and errors.',
    inputSchema: {
      type: 'object',
      properties: {
        serial: { type: 'string' },
        level: { type: 'string', enum: ['V', 'D', 'I', 'W', 'E'] },
        filter: { type: 'string', description: 'Optional substring filter for tag or message.' },
      },
    },
  },
  get_ui_tree: {
    description: 'Dump the visible Android UI hierarchy XML via uiautomator.',
    inputSchema: { type: 'object', properties: { serial: { type: 'string' } } },
  },
  device_info: {
    description: 'Read screen size, Android API level, and foreground activity of the Android device.',
    inputSchema: { type: 'object', properties: { serial: { type: 'string' } } },
  },
  start_emulator: {
    description: 'Start a configured Android AVD headless inside Nightport.',
    inputSchema: {
      type: 'object',
      required: ['avd'],
      properties: {
        avd: { type: 'string', description: 'AVD name from list_devices.' },
        coldBoot: { type: 'boolean' },
      },
    },
  },
  stop_emulator: {
    description: 'Stop a running Android emulator.',
    inputSchema: { type: 'object', required: ['serial'], properties: { serial: { type: 'string' } } },
  },
  install_apk: {
    description: 'Install a local .apk from this chat project/worktree onto the Android device.',
    inputSchema: {
      type: 'object',
      required: ['apkPath'],
      properties: {
        serial: { type: 'string' },
        apkPath: { type: 'string', description: 'Relative or absolute path to a .apk inside this chat workspace.' },
      },
    },
  },
  launch_app: {
    description: 'Launch an installed Android app package (and optional activity).',
    inputSchema: {
      type: 'object',
      required: ['packageName'],
      properties: {
        serial: { type: 'string' },
        packageName: { type: 'string' },
        activity: { type: 'string' },
      },
    },
  },
  stop_app: {
    description: 'Force-stop an Android app package.',
    inputSchema: {
      type: 'object',
      required: ['packageName'],
      properties: { serial: { type: 'string' }, packageName: { type: 'string' } },
    },
  },
  tap: {
    description: 'Tap screen coordinates (x, y) on the Android device.',
    inputSchema: {
      type: 'object',
      required: ['x', 'y'],
      properties: { serial: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } },
    },
  },
  swipe: {
    description: 'Swipe from (x1, y1) to (x2, y2) on the Android device.',
    inputSchema: {
      type: 'object',
      required: ['x1', 'y1', 'x2', 'y2'],
      properties: {
        serial: { type: 'string' },
        x1: { type: 'number' },
        y1: { type: 'number' },
        x2: { type: 'number' },
        y2: { type: 'number' },
        durationMs: { type: 'number' },
      },
    },
  },
  press_key: {
    description: `Press an Android key (${Object.keys(ANDROID_KEYCODES).join(', ')}).`,
    inputSchema: {
      type: 'object',
      required: ['key'],
      properties: { serial: { type: 'string' }, key: { type: 'string' } },
    },
  },
  type_text: {
    description: 'Type text into the focused Android input field.',
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: { serial: { type: 'string' }, text: { type: 'string' } },
    },
  },
};

export class AndroidService {
  private toolchain: AndroidToolchain;
  /** When the tools were last looked for, and when the found ones' files were last asked for. */
  private lookedAt = 0;
  private checkedAt = 0;
  private looking: Promise<void> | null = null;
  /** The first look, begun as Nightport starts. */
  private readonly firstLook: Promise<void>;
  private versionProbed = false;
  private cachedScrcpyVersion: string | null = null;
  private avds: string[] = [];
  private devices: AndroidDeviceInfo[] = [];
  private lastError: string | null = null;
  private managedEmulators = new Map<string, ChildProcess>(); // avdName -> child
  private managedSerials = new Set<string>();
  private scrcpySession: ScrcpySession | null = null;
  private screencapTimer: ReturnType<typeof setTimeout> | null = null;
  private screencapStopped = true;
  private streamingSerial: string | null = null;
  /** Counts streams started and stopped: a fallback only goes on for the stream it belongs to. */
  private streamRun = 0;
  private streamMode: 'scrcpy' | 'screencap' | null = null;
  private httpServer: http.Server | null = null;
  private port = 0;
  private readonly mcpKey = randomBytes(32).toString('base64url');
  private armed: ArmedCall[] = [];
  private readonly execText: (exe: string, args: string[], timeoutMs?: number) => Promise<ExecTextResult>;
  private readonly execBuf: (exe: string, args: string[], timeoutMs?: number) => Promise<ExecBufferResult>;
  private readonly findToolsFn: () => AndroidToolchain | Promise<AndroidToolchain>;
  private readonly now: () => number;

  // Fake-mode state (for E2E/unit tests without booting real AVDs).
  private fakeRunning = new Map<string, { serial: string; avd: string; rotation: number }>();
  /** Tests: phones on USB, as adb would list them. */
  private fakePhones = new Map<string, string>();
  private fakeLogs: LogcatEntry[] = [];
  readonly fakeActions: { op: string; args: Record<string, unknown> }[] = [];

  constructor(
    private readonly d: AndroidServiceDeps,
    private readonly o: AndroidServiceOptions = {},
  ) {
    this.execText = o.execText ?? execBinary;
    this.execBuf = o.execBuf ?? execBinaryBuffer;
    this.findToolsFn = o.findTools ?? findAndroidTools;
    this.now = o.now ?? Date.now;
    this.toolchain = this.o.fake
      ? {
          sdkRoot: 'fake-sdk',
          adb: 'fake-adb',
          emulator: 'fake-emulator',
          scrcpy: 'fake-scrcpy',
          scrcpyServer: 'fake-scrcpy-server',
          scrcpyVersion: '5.0.1',
        }
      : { sdkRoot: null, adb: null, emulator: null, scrcpy: null, scrcpyServer: null, scrcpyVersion: null };
    this.firstLook = this.o.fake ? Promise.resolve() : this.look().catch(() => undefined);
    if (this.o.fake) {
      this.avds = ['nightport_phone', 'Pixel_3a_API_36'];
      this.fakeLogs = [
        {
          level: 'I',
          tag: 'ActivityManager',
          message: 'Fake Android device ready',
          raw: '12-09 08:00:00.000  1000  1000 I ActivityManager: Fake Android device ready',
        },
        {
          level: 'W',
          tag: 'GameEngine',
          message: 'Shader cache warmed in 12ms',
          raw: '12-09 08:00:01.000  2048  2048 W GameEngine: Shader cache warmed in 12ms',
        },
        {
          level: 'E',
          tag: 'GameEngine',
          message: 'Touch handler missing for the pause button',
          raw: '12-09 08:00:02.000  2048  2048 E GameEngine: Touch handler missing for the pause button',
        },
      ];
    }
  }

  private bridgeEnabled(): boolean {
    return this.d.getSetting<boolean>(ANDROID_BRIDGE_KEY, false) === true;
  }

  /** Looks for the tools; asked twice at the same time, it looks once. */
  private look(): Promise<void> {
    this.looking ??= (async () => {
      const found = await this.findToolsFn();
      this.toolchain = { ...found, scrcpyVersion: this.cachedScrcpyVersion };
      this.lookedAt = this.checkedAt = Date.now();
    })().finally(() => (this.looking = null));
    return this.looking;
  }

  /** Whether what was found can no longer be used as it is: a file is gone, or a missing tool may be there now. */
  private async outdated(): Promise<boolean> {
    const { sdkRoot, adb, emulator, scrcpyServer } = this.toolchain;
    const needed = [sdkRoot, adb, emulator, scrcpyServer];
    if (needed.includes(null) && Date.now() - this.lookedAt >= MISS_MS) return true;
    if (Date.now() - this.checkedAt < CHECK_MS) return false;
    this.checkedAt = Date.now();
    for (const f of needed) if (f && !(await isThere(f))) return true;
    return false;
  }

  /** The tools, remembered: this is asked at every step a chat takes on a device. */
  private async ensureTools(lookAgain = false): Promise<AndroidToolchain> {
    if (this.o.fake) return this.toolchain;
    // One already under way may have passed the place where something was just installed.
    if (lookAgain) await this.looking;
    if (lookAgain || (await this.outdated())) await this.look();
    if (!this.versionProbed && this.toolchain.scrcpy) {
      this.versionProbed = true;
      this.cachedScrcpyVersion = await detectScrcpyVersion(this.toolchain.scrcpy);
    }
    this.toolchain.scrcpyVersion = this.cachedScrcpyVersion;
    return this.toolchain;
  }

  private requireAdb(): string {
    if (!this.toolchain.adb) {
      throw new Error('ADB was not found. Install Android Platform Tools or set ANDROID_SDK_ROOT.');
    }
    return this.toolchain.adb;
  }

  private requireEmulator(): string {
    if (!this.toolchain.emulator) {
      throw new Error('Android Emulator was not found. Install the Android SDK Emulator or set ANDROID_SDK_ROOT.');
    }
    return this.toolchain.emulator;
  }

  // ---- Status, AVDs, devices ----

  /** The status, once the first look for the tools has ended. */
  async firstStatus(): Promise<AndroidStatus> {
    await this.firstLook;
    return this.status();
  }

  /** The Device pane, opened or told to look again: a tool installed a moment ago counts. */
  lookAgain(): Promise<AndroidStatus> {
    return this.refresh(false, true);
  }

  status(): AndroidStatus {
    return {
      sdkFound: Boolean(this.toolchain.sdkRoot),
      adbFound: Boolean(this.toolchain.adb),
      emulatorFound: Boolean(this.toolchain.emulator),
      scrcpyFound: Boolean(this.toolchain.scrcpyServer),
      scrcpyVersion: this.toolchain.scrcpyVersion,
      avds: [...this.avds],
      devices: [...this.devices],
      bridgeEnabled: this.bridgeEnabled(),
      streamingSerial: this.streamingSerial,
      streamMode: this.streamMode,
      lock: this.d.locks.get(ANDROID_LOCK),
      error: this.lastError,
    };
  }

  /**
   * Lists the emulators and devices. `quick` asks adb alone: what is plugged in and running is as fresh,
   * while the emulators that could be started stay as last listed, and a running one keeps its name.
   */
  async refresh(quick = false, lookAgain = false): Promise<AndroidStatus> {
    if (this.o.fake) {
      this.devices = [
        ...[...this.fakeRunning.values()].map((f) => ({
          serial: f.serial,
          state: 'device' as const,
          model: f.avd,
          product: 'sdk_gphone64_x86_64',
          isEmulator: true,
          avdName: f.avd,
          managed: true,
        })),
        ...[...this.fakePhones].map(([serial, model]) => ({
          serial,
          state: 'device' as const,
          model,
          product: 'phone',
          isEmulator: false,
          avdName: null,
          managed: false,
        })),
      ];
      this.lastError = null;
      return this.status();
    }
    try {
      const tools = await this.ensureTools(lookAgain);
      const [avdRes, devRes] = await Promise.all([
        tools.emulator && !quick ? this.execText(tools.emulator, ['-list-avds'], 10_000) : Promise.resolve(null),
        tools.adb ? this.execText(tools.adb, ['devices', '-l'], 10_000) : Promise.resolve(null),
      ]);
      if (avdRes?.ok) {
        this.avds = avdRes.stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => Boolean(l) && isValidAvdName(l));
      }
      // It didn't even start: it may be gone from there.
      if (devRes && devRes.code === null) this.checkedAt = 0;
      if (devRes?.ok) {
        const parsed = parseAdbDevices(devRes.stdout);
        const enriched: AndroidDeviceInfo[] = [];
        for (const dev of parsed) {
          const running = dev.isEmulator && dev.state === 'device';
          const known = quick && running ? this.devices.find((d) => d.serial === dev.serial)?.avdName : null;
          let avdName: string | null = known ?? null;
          if (running && !avdName && tools.adb) {
            const nameRes = await this.execText(tools.adb, ['-s', dev.serial, 'emu', 'avd', 'name'], 4_000);
            if (nameRes.ok) {
              const first = nameRes.stdout
                .split(/\r?\n/)
                .map((l) => l.trim())
                .find((l) => l && l !== 'OK');
              if (first && isValidAvdName(first)) avdName = first;
            }
          }
          enriched.push({
            ...dev,
            avdName,
            managed: this.managedSerials.has(dev.serial) || Boolean(avdName && this.managedEmulators.has(avdName)),
          });
        }
        this.devices = enriched;
      }
      this.lastError = null;
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e);
    }
    return this.status();
  }

  private async resolveSerial(given?: string | null): Promise<string> {
    if (given && given.trim()) {
      const s = given.trim();
      if (!isValidSerial(s)) throw new Error(`Invalid device serial: ${s}`);
      return s;
    }
    if (!this.devices.length) await this.refresh();
    const online = this.devices.find((d) => d.state === 'device');
    if (!online) throw new Error('No online Android device or emulator found. Start an AVD or connect a phone.');
    return online.serial;
  }

  /**
   * The device a chat's tool is about: the one it names, else a running emulator, else a phone on
   * USB. A phone holds my real apps and data, so every step on one, looking included, goes through its
   * own card (gate); on Auto the chat's first yes for that phone answers the later ones (manager.ts).
   * What is plugged in is looked up again for each step.
   */
  private async targetDevice(given: unknown, quick = true): Promise<{ serial: string; phone: boolean; label: string }> {
    await this.refresh(quick);
    const describe = (serial: string) => {
      const d = this.devices.find((x) => x.serial === serial);
      const phone = d ? !d.isEmulator : !serial.startsWith('emulator-');
      return { serial, phone, label: d?.model ? `${d.model} (${serial})` : serial };
    };
    if (typeof given === 'string' && given.trim()) {
      const s = given.trim();
      if (!isValidSerial(s)) throw new Error(`Invalid device serial: ${s}`);
      // adb also takes a description (model:Pixel_9) where a serial goes. Only a serial is sure to be the
      // one device the card names, and the one a yes on Auto was for.
      if (!this.devices.some((d) => d.serial === s))
        throw new Error(`No device with the serial ${s} is connected. list_devices shows them.`);
      return describe(s);
    }
    const online = this.devices.filter((d) => d.state === 'device');
    const pick = online.find((d) => d.isEmulator) ?? online[0];
    if (!pick) throw new Error('No online Android emulator or phone found. Start an emulator or connect a phone.');
    return describe(pick.serial);
  }

  /** Tests: plug in a made-up phone. */
  addFakePhone(serial: string, model: string): void {
    if (this.o.fake) this.fakePhones.set(serial, model);
  }

  async startEmulator(input: {
    avd: string;
    visible?: boolean;
    coldBoot?: boolean;
    gpu?: 'host' | 'auto' | 'swiftshader_indirect';
  }): Promise<{ serial: string | null; avd: string; status: AndroidStatus }> {
    const avd = input.avd.trim();
    if (!isValidAvdName(avd)) throw new Error('Invalid AVD name.');

    if (this.o.fake) {
      const existing = [...this.fakeRunning.values()].find((x) => x.avd === avd);
      if (existing) {
        const st = await this.refresh();
        return { serial: existing.serial, avd, status: st };
      }
      const port = 5554 + this.fakeRunning.size * 2;
      const serial = `emulator-${port}`;
      this.fakeRunning.set(serial, { serial, avd, rotation: 0 });
      this.fakeActions.push({ op: 'start_emulator', args: { avd, serial } });
      const st = await this.refresh();
      return { serial, avd, status: st };
    }

    // One that wasn't there a moment ago may be installed by now.
    await this.ensureTools(!this.toolchain.emulator);
    const emu = this.requireEmulator();
    const adb = this.requireAdb();
    await this.refresh();
    const already = this.devices.find((d) => d.avdName === avd && d.state === 'device');
    if (already) return { serial: already.serial, avd, status: this.status() };

    const beforeSerials = new Set(this.devices.map((d) => d.serial));
    const args = ['-avd', avd, '-no-boot-anim', '-gpu', input.gpu ?? 'host', '-no-audio'];
    if (!input.visible) args.push('-no-window');
    if (input.coldBoot) args.push('-no-snapshot-load');

    const child = spawn(emu, args, { windowsHide: true, stdio: 'ignore' });
    this.managedEmulators.set(avd, child);
    child.once('exit', () => {
      if (this.managedEmulators.get(avd) === child) this.managedEmulators.delete(avd);
    });
    let startError: string | null = null;
    child.once('error', (e) => {
      startError = `The emulator couldn't start: ${e.message}`;
      if (this.managedEmulators.get(avd) === child) this.managedEmulators.delete(avd);
    });
    this.d.log.info('android_emulator_started', { avd, visible: Boolean(input.visible) });

    // Wait up to 35s for the emulator to appear in ADB and report sys.boot_completed=1.
    let foundSerial: string | null = null;
    const deadline = Date.now() + 35_000;
    while (Date.now() < deadline) {
      if (startError !== null) {
        this.lastError = startError;
        break;
      }
      if (child.exitCode !== null) {
        this.lastError = `Emulator exited early (code ${child.exitCode}).`;
        break;
      }
      await new Promise((r) => setTimeout(r, 1000));
      await this.refresh();
      const match =
        this.devices.find((d) => d.avdName === avd && d.state === 'device') ??
        this.devices.find((d) => d.isEmulator && d.state === 'device' && !beforeSerials.has(d.serial));
      if (match) {
        foundSerial = match.serial;
        this.managedSerials.add(match.serial);
        const boot = await this.execText(adb, ['-s', match.serial, 'shell', 'getprop', 'sys.boot_completed'], 4_000);
        if (boot.ok && boot.stdout.trim() === '1') break;
      }
    }
    const st = await this.refresh();
    return { serial: foundSerial, avd, status: st };
  }

  async stopEmulator(serialInput: string): Promise<AndroidStatus> {
    const serial = serialInput.trim();
    if (!isValidSerial(serial)) throw new Error('Invalid device serial.');
    if (this.streamingSerial === serial) this.stopStream();

    if (this.o.fake) {
      this.fakeRunning.delete(serial);
      this.fakeActions.push({ op: 'stop_emulator', args: { serial } });
      return this.refresh();
    }

    await this.ensureTools();
    const adb = this.requireAdb();
    const dev = this.devices.find((d) => d.serial === serial);
    await this.execText(adb, ['-s', serial, 'emu', 'kill'], 10_000);
    if (dev?.avdName) {
      const child = this.managedEmulators.get(dev.avdName);
      if (child && child.exitCode === null) child.kill();
      this.managedEmulators.delete(dev.avdName);
    }
    this.managedSerials.delete(serial);
    this.d.log.info('android_emulator_stopped', { serial });
    return this.refresh();
  }

  // ---- Live Screen Stream (scrcpy H.264 -> WebCodecs, with automatic ADB screencap fallback) ----

  async startStream(serialInput?: string): Promise<AndroidStatus> {
    const serial = await this.resolveSerial(serialInput);
    if (this.streamingSerial === serial && (this.scrcpySession?.active || !this.screencapStopped)) {
      return this.status();
    }
    this.stopStream();
    const run = ++this.streamRun;
    this.streamingSerial = serial;
    this.d.onFrame?.({ serial, kind: 'status', state: 'connecting' });

    if (this.o.fake) {
      this.streamMode = 'screencap';
      this.screencapStopped = false;
      this.d.onFrame?.({ serial, kind: 'meta', mode: 'screencap', width: 1080, height: 1920, deviceName: serial });
      this.d.onFrame?.({ serial, kind: 'status', state: 'streaming', mode: 'screencap' });
      this.d.onFrame?.({ serial, kind: 'png', data: new Uint8Array(FAKE_PNG), width: 1080, height: 1920 });
      return this.status();
    }

    const tools = await this.ensureTools();
    // Stopped, or another stream started, while the tools were looked up.
    if (run !== this.streamRun) return this.status();
    const adb = this.requireAdb();

    if (tools.scrcpyServer && tools.scrcpyVersion) {
      try {
        const session = new ScrcpySession({
          adb,
          scrcpyServer: tools.scrcpyServer,
          scrcpyVersion: tools.scrcpyVersion,
          serial,
          maxSize: 960,
          maxFps: 30,
          onFrame: (f) => this.d.onFrame?.(f),
          onEnded: (reason) => {
            if (this.scrcpySession === session) {
              this.scrcpySession = null;
              if (this.streamingSerial === serial) {
                this.streamingSerial = null;
                this.streamMode = null;
                this.d.onFrame?.({ serial, kind: 'status', state: 'stopped', message: reason });
              }
            }
          },
        });
        this.scrcpySession = session;
        await session.start();
        if (run !== this.streamRun) {
          session.stop();
          return this.status();
        }
        this.streamMode = 'scrcpy';
        this.d.onFrame?.({ serial, kind: 'status', state: 'streaming', mode: 'scrcpy' });
        this.d.log.info('android_stream_started', { serial, mode: 'scrcpy' });
        return this.status();
      } catch (e) {
        this.d.log.warn('android_scrcpy_fallback', {
          serial,
          error: e instanceof Error ? e.message : String(e),
        });
        this.scrcpySession?.stop();
        this.scrcpySession = null;
        // Stopped, or another stream started, while this one was still trying.
        if (run !== this.streamRun) return this.status();
      }
    }

    // Fallback: ADB PNG screencap polling. The failed session cleared the serial as it ended.
    this.streamingSerial = serial;
    this.streamMode = 'screencap';
    this.screencapStopped = false;
    this.d.onFrame?.({ serial, kind: 'status', state: 'streaming', mode: 'screencap' });
    this.d.log.info('android_stream_started', { serial, mode: 'screencap' });
    void this.pollScreencap(serial);
    return this.status();
  }

  private async pollScreencap(serial: string): Promise<void> {
    let sentMeta = false;
    while (!this.screencapStopped && this.streamingSerial === serial) {
      const from = this.now();
      try {
        const adb = this.requireAdb();
        const r = await this.execBuf(adb, ['-s', serial, 'exec-out', 'screencap', '-p'], 8_000);
        if (this.screencapStopped || this.streamingSerial !== serial) break;
        if (r.ok && r.stdout.length > 24) {
          const { width, height } = parsePngDimensions(r.stdout);
          if (!sentMeta) {
            sentMeta = true;
            this.d.onFrame?.({ serial, kind: 'meta', mode: 'screencap', width, height, deviceName: serial });
          }
          this.d.onFrame?.({ serial, kind: 'png', data: new Uint8Array(r.stdout), width, height });
        }
      } catch {
        // Keep polling gently if one frame fails.
      }
      if (this.screencapStopped || this.streamingSerial !== serial) break;
      const rest = Math.min(Math.max(SCREENCAP_REST_MS, this.now() - from), SCREENCAP_REST_MAX_MS);
      await new Promise<void>((resolve) => {
        this.screencapTimer = setTimeout(resolve, rest);
      });
    }
  }

  stopStream(): void {
    this.streamRun++;
    const prev = this.streamingSerial;
    this.streamingSerial = null;
    this.streamMode = null;
    this.screencapStopped = true;
    if (this.screencapTimer) {
      clearTimeout(this.screencapTimer);
      this.screencapTimer = null;
    }
    if (this.scrcpySession) {
      this.scrcpySession.stop('Stopped by user');
      this.scrcpySession = null;
    }
    if (prev) this.d.onFrame?.({ serial: prev, kind: 'status', state: 'stopped' });
  }

  // ---- Interactive Controls (UI + gated MCP) ----

  async touch(input: { serial?: string; action: 'down' | 'move' | 'up'; x: number; y: number }): Promise<void> {
    const serial = await this.resolveSerial(input.serial);
    if (this.o.fake) {
      this.fakeActions.push({ op: 'touch', args: { serial, ...input } });
      return;
    }
    const code = input.action === 'down' ? 0 : input.action === 'up' ? 1 : 2;
    if (this.scrcpySession?.active && this.streamingSerial === serial) {
      if (this.scrcpySession.sendTouch(code, input.x, input.y)) return;
    }
    if (input.action === 'up') {
      const adb = this.requireAdb();
      await this.execText(
        adb,
        ['-s', serial, 'shell', 'input', 'tap', String(Math.round(input.x)), String(Math.round(input.y))],
        6_000,
      );
    }
  }

  async tap(serialInput: string | undefined, x: number, y: number): Promise<void> {
    const serial = await this.resolveSerial(serialInput);
    if (this.o.fake) {
      this.fakeActions.push({ op: 'tap', args: { serial, x, y } });
      return;
    }
    if (this.scrcpySession?.active && this.streamingSerial === serial) {
      this.scrcpySession.sendTouch(0, x, y);
      await new Promise((r) => setTimeout(r, 35));
      this.scrcpySession.sendTouch(1, x, y);
      return;
    }
    const adb = this.requireAdb();
    await this.execText(
      adb,
      ['-s', serial, 'shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))],
      8_000,
    );
  }

  async swipe(
    serialInput: string | undefined,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs = 250,
  ): Promise<void> {
    const serial = await this.resolveSerial(serialInput);
    const dur = Math.max(50, Math.min(3000, Math.round(durationMs)));
    if (this.o.fake) {
      this.fakeActions.push({ op: 'swipe', args: { serial, x1, y1, x2, y2, durationMs: dur } });
      return;
    }
    const adb = this.requireAdb();
    await this.execText(
      adb,
      [
        '-s',
        serial,
        'shell',
        'input',
        'swipe',
        String(Math.round(x1)),
        String(Math.round(y1)),
        String(Math.round(x2)),
        String(Math.round(y2)),
        String(dur),
      ],
      10_000,
    );
  }

  async pressKey(serialInput: string | undefined, key: string): Promise<void> {
    const keycode = resolveAndroidKeycode(key);
    if (keycode === null) {
      throw new Error(`Unsupported key "${key}". Allowed: ${Object.keys(ANDROID_KEYCODES).join(', ')}.`);
    }
    const serial = await this.resolveSerial(serialInput);
    if (this.o.fake) {
      this.fakeActions.push({ op: 'press_key', args: { serial, key, keycode } });
      return;
    }
    if (this.scrcpySession?.active && this.streamingSerial === serial) {
      if (keycode === ANDROID_KEYCODES.BACK && this.scrcpySession.sendBack()) return;
      if (this.scrcpySession.sendKey(keycode)) return;
    }
    const adb = this.requireAdb();
    await this.execText(adb, ['-s', serial, 'shell', 'input', 'keyevent', String(keycode)], 8_000);
  }

  async typeText(serialInput: string | undefined, text: string): Promise<void> {
    const clean = text.slice(0, 300);
    if (!clean) return;
    const serial = await this.resolveSerial(serialInput);
    if (this.o.fake) {
      this.fakeActions.push({ op: 'type_text', args: { serial, text: clean } });
      return;
    }
    if (this.scrcpySession?.active && this.streamingSerial === serial) {
      if (this.scrcpySession.sendText(clean)) return;
    }
    const adb = this.requireAdb();
    // Escape spaces for adb shell input text (safe alphanumeric/punctuation subset).
    const safe = clean.replace(/[^A-Za-z0-9 .,_\-:/@!?+=]/g, '').replace(/ /g, '%s');
    if (safe) await this.execText(adb, ['-s', serial, 'shell', 'input', 'text', safe], 8_000);
  }

  async rotate(serialInput?: string): Promise<void> {
    const serial = await this.resolveSerial(serialInput);
    if (this.o.fake) {
      const f = this.fakeRunning.get(serial);
      if (f) f.rotation = (f.rotation + 1) % 2;
      this.fakeActions.push({ op: 'rotate', args: { serial } });
      return;
    }
    if (this.scrcpySession?.active && this.streamingSerial === serial) {
      if (this.scrcpySession.sendRotate()) return;
    }
    const adb = this.requireAdb();
    await this.execText(
      adb,
      ['-s', serial, 'shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0'],
      5_000,
    );
    const cur = await this.execText(adb, ['-s', serial, 'shell', 'settings', 'get', 'system', 'user_rotation'], 5_000);
    const next = cur.stdout.trim() === '1' ? '0' : '1';
    await this.execText(adb, ['-s', serial, 'shell', 'settings', 'put', 'system', 'user_rotation', next], 5_000);
  }

  async screenshot(serialInput?: string): Promise<{ png: Buffer; dataUrl: string; width: number; height: number }> {
    const serial = await this.resolveSerial(serialInput);
    if (this.o.fake) {
      return {
        png: FAKE_PNG,
        dataUrl: `data:image/png;base64,${FAKE_PNG.toString('base64')}`,
        width: 1080,
        height: 1920,
      };
    }
    const adb = this.requireAdb();
    const r = await this.execBuf(adb, ['-s', serial, 'exec-out', 'screencap', '-p'], 15_000);
    if (!r.ok || r.stdout.length < 24) {
      throw new Error(`Screenshot failed: ${r.stderr || 'empty PNG output'}`);
    }
    const { width, height } = parsePngDimensions(r.stdout);
    return {
      png: r.stdout,
      dataUrl: `data:image/png;base64,${r.stdout.toString('base64')}`,
      width,
      height,
    };
  }

  async logcat(
    opts: {
      serial?: string;
      level?: 'V' | 'D' | 'I' | 'W' | 'E';
      filter?: string;
    } = {},
  ): Promise<{ entries: LogcatEntry[]; errors: number; warnings: number }> {
    const serial = await this.resolveSerial(opts.serial);
    const filter = opts.filter?.trim().toLowerCase() ?? '';
    if (this.o.fake) {
      const entries = filter
        ? this.fakeLogs.filter((e) => e.tag.toLowerCase().includes(filter) || e.message.toLowerCase().includes(filter))
        : [...this.fakeLogs];
      return {
        entries,
        errors: entries.filter((e) => e.level === 'E' || e.level === 'F').length,
        warnings: entries.filter((e) => e.level === 'W').length,
      };
    }
    const adb = this.requireAdb();
    const level = opts.level ?? 'W';
    const r = await this.execText(
      adb,
      ['-s', serial, 'logcat', '-d', '-t', '250', '-v', 'threadtime', `*:${level}`],
      10_000,
    );
    if (!r.ok) throw new Error(`logcat failed: ${r.stderr || r.stdout}`);
    const parsed = parseLogcatOutput(r.stdout, 200);
    if (!filter) return parsed;
    const entries = parsed.entries.filter(
      (e) => e.tag.toLowerCase().includes(filter) || e.message.toLowerCase().includes(filter),
    );
    return {
      entries,
      errors: entries.filter((e) => e.level === 'E' || e.level === 'F').length,
      warnings: entries.filter((e) => e.level === 'W').length,
    };
  }

  async clearLogcat(serialInput?: string): Promise<void> {
    const serial = await this.resolveSerial(serialInput);
    if (this.o.fake) {
      this.fakeLogs = [];
      return;
    }
    const adb = this.requireAdb();
    await this.execText(adb, ['-s', serial, 'logcat', '-c'], 5_000);
  }

  async getUiTree(serialInput?: string): Promise<string> {
    const serial = await this.resolveSerial(serialInput);
    if (this.o.fake) {
      return '<hierarchy rotation="0"><node text="Play" class="android.widget.Button" bounds="[400,900][680,1040]" /></hierarchy>';
    }
    const adb = this.requireAdb();
    const dump = await this.execText(
      adb,
      ['-s', serial, 'shell', 'uiautomator', 'dump', '/data/local/tmp/np-ui.xml'],
      15_000,
    );
    if (!dump.ok) throw new Error(`uiautomator dump failed: ${dump.stderr || dump.stdout}`);
    const cat = await this.execText(adb, ['-s', serial, 'shell', 'cat', '/data/local/tmp/np-ui.xml'], 10_000);
    if (!cat.ok) throw new Error(`Reading UI tree failed: ${cat.stderr}`);
    return cat.stdout.slice(0, 60_000);
  }

  async deviceInfo(serialInput?: string): Promise<Record<string, string | null>> {
    const serial = await this.resolveSerial(serialInput);
    if (this.o.fake) {
      return {
        serial,
        apiLevel: '36',
        screenSize: '1080x1920',
        model: 'nightport_phone',
        foreground: 'com.example.game/.MainActivity',
      };
    }
    const adb = this.requireAdb();
    const [api, size, model, focus] = await Promise.all([
      this.execText(adb, ['-s', serial, 'shell', 'getprop', 'ro.build.version.sdk'], 5_000),
      this.execText(adb, ['-s', serial, 'shell', 'wm', 'size'], 5_000),
      this.execText(adb, ['-s', serial, 'shell', 'getprop', 'ro.product.model'], 5_000),
      this.execText(adb, ['-s', serial, 'shell', 'dumpsys', 'window', 'windows'], 5_000),
    ]);
    const focusMatch = /mCurrentFocus=Window\{[^\n]*\s([A-Za-z0-9._/$]+)\}/.exec(focus.stdout);
    return {
      serial,
      apiLevel: api.stdout.trim() || null,
      screenSize: size.stdout.trim().replace(/^Physical size:\s*/i, '') || null,
      model: model.stdout.trim() || null,
      foreground: focusMatch?.[1] ?? null,
    };
  }

  async installApk(serialInput: string | undefined, apkPath: string): Promise<string> {
    const abs = path.resolve(apkPath);
    if (!abs.toLowerCase().endsWith('.apk')) throw new Error('Only .apk files can be installed.');
    if (!this.o.fake && (!existsSync(abs) || !statSync(abs).isFile())) {
      throw new Error(`APK file not found: ${abs}`);
    }
    const serial = await this.resolveSerial(serialInput);
    if (this.o.fake) {
      this.fakeActions.push({ op: 'install_apk', args: { serial, apkPath: abs } });
      return `Success (installed ${path.basename(abs)} on ${serial})`;
    }
    const adb = this.requireAdb();
    const r = await this.execText(adb, ['-s', serial, 'install', '-r', abs], 90_000);
    if (!r.ok || /failure/i.test(`${r.stdout}\n${r.stderr}`)) {
      throw new Error(`APK install failed: ${(r.stderr || r.stdout).trim()}`);
    }
    this.d.log.info('android_apk_installed', { serial, file: path.basename(abs) });
    return (r.stdout || 'Success').trim();
  }

  async launchApp(serialInput: string | undefined, packageName: string, activity?: string): Promise<string> {
    if (!isValidPackageName(packageName)) throw new Error(`Invalid package name: ${packageName}`);
    if (activity && !isValidActivityName(activity)) throw new Error(`Invalid activity name: ${activity}`);
    const serial = await this.resolveSerial(serialInput);
    if (this.o.fake) {
      this.fakeActions.push({ op: 'launch_app', args: { serial, packageName, activity: activity ?? null } });
      return `Launched ${packageName}`;
    }
    const adb = this.requireAdb();
    const args = activity
      ? ['-s', serial, 'shell', 'am', 'start', '-n', `${packageName}/${activity}`]
      : ['-s', serial, 'shell', 'monkey', '-p', packageName, '-c', 'android.intent.category.LAUNCHER', '1'];
    const r = await this.execText(adb, args, 15_000);
    if (!r.ok) throw new Error(`Launch failed: ${r.stderr || r.stdout}`);
    return `Launched ${packageName}${activity ? `/${activity}` : ''}`;
  }

  async stopApp(serialInput: string | undefined, packageName: string): Promise<string> {
    if (!isValidPackageName(packageName)) throw new Error(`Invalid package name: ${packageName}`);
    const serial = await this.resolveSerial(serialInput);
    if (this.o.fake) {
      this.fakeActions.push({ op: 'stop_app', args: { serial, packageName } });
      return `Stopped ${packageName}`;
    }
    const adb = this.requireAdb();
    const r = await this.execText(adb, ['-s', serial, 'shell', 'am', 'force-stop', packageName], 10_000);
    if (!r.ok) throw new Error(`Stop app failed: ${r.stderr || r.stdout}`);
    return `Stopped ${packageName}`;
  }

  // ---- Built-in Loopback MCP Server ("android_device") ----

  async start(): Promise<void> {
    if (!this.bridgeEnabled() || this.httpServer) return;
    const srv = http.createServer((req, res) => void this.serve(req, res));
    await new Promise<void>((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => resolve());
    });
    this.httpServer = srv;
    const addr = srv.address();
    this.port = addr && typeof addr === 'object' ? addr.port : 0;
    this.d.log.info('android_bridge_started', { port: this.port });
  }

  private async stopServer(): Promise<void> {
    const s = this.httpServer;
    this.httpServer = null;
    this.port = 0;
    this.armed = [];
    if (s) await new Promise<void>((r) => s.close(() => r()));
  }

  async setBridgeEnabled(on: boolean): Promise<AndroidStatus> {
    this.d.setSetting(ANDROID_BRIDGE_KEY, on);
    if (on) await this.start();
    else await this.stopServer();
    this.d.log.info('android_bridge_set', { on });
    return this.status();
  }

  server(): ResolvedMcpServer | null {
    if (!this.httpServer || !this.bridgeEnabled()) return null;
    return {
      name: ANDROID_SERVER,
      transport: 'http',
      command: null,
      args: [],
      url: `http://127.0.0.1:${this.port}/mcp`,
      env: {},
      headers: { Authorization: `Bearer ${this.mcpKey}` },
      // Nightport's own gate decides every tool, never readOnlyHint.
      trustReadOnly: false,
      projectIds: null,
    };
  }

  offered(): { name: string; description: string; inputSchema: Record<string, unknown>; readOnly: boolean }[] {
    return [...ANDROID_READ_TOOLS, ...ANDROID_ACT_TOOLS].map((name) => {
      const spec = TOOL_SPECS[name]!;
      const act = classifyAndroidTool(name) === 'act';
      return {
        name,
        description:
          spec.description +
          (act
            ? ' Acting: the user approves it on a card, unless the chat is on Auto. A phone on USB asks first, looking included (once per chat on Auto).'
            : ' Reading only: no card on an emulator. A phone on USB asks first (once per chat on Auto).'),
        inputSchema: spec.inputSchema,
        readOnly: !act,
      };
    });
  }

  private async serve(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.headers.host !== `127.0.0.1:${this.port}`) return void res.writeHead(421).end();
      if (url.pathname !== '/mcp') return void res.writeHead(404).end();
      if (req.headers.origin !== undefined) return void res.writeHead(403).end();
      const auth = req.headers.authorization ?? '';
      if (!same(auth.startsWith('Bearer ') ? auth.slice(7) : '', this.mcpKey)) return void res.writeHead(401).end();
      let raw = '';
      if (req.method === 'POST') {
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 1_000_000) return void res.writeHead(413).end();
        }
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const response = await this.mcp(
        new Request(`http://127.0.0.1:${this.port}/mcp`, {
          method: req.method,
          headers,
          body: req.method === 'POST' ? raw : undefined,
        }),
      );
      const out: Record<string, string> = {};
      response.headers.forEach((v, k) => (out[k] = v));
      res.writeHead(response.status, out);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      this.d.log.warn('android_bridge_error', { error: e instanceof Error ? e.message : String(e) });
      if (!res.headersSent) res.writeHead(500).end();
    }
  }

  private async mcp(req: Request): Promise<Response> {
    const server = new Server({ name: ANDROID_SERVER, version: this.d.version }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: this.offered().map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema as { type: 'object' },
        annotations: { readOnlyHint: t.readOnly, openWorldHint: !t.readOnly },
      })),
    }));
    server.setRequestHandler(CallToolRequestSchema, async (r) => {
      const args = (r.params.arguments ?? {}) as Record<string, unknown>;
      return (await this.dispatch(r.params.name, args)) as { content: McpContent[]; isError?: boolean };
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(req);
    } finally {
      void server.close();
    }
  }

  /** Gate for ChatManager permission events: returns null for non-Android tools. */
  act(chatId: number, tool: string, input: unknown): Promise<AndroidGate> | null {
    const name = androidToolOf(tool);
    if (name === null) return null;
    const args = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
    return this.gate(chatId, name, args);
  }

  private async gate(chatId: number, name: string, args: Record<string, unknown>): Promise<AndroidGate> {
    const cls = classifyAndroidTool(name);
    if (cls === 'blocked') {
      return {
        kind: 'refuse',
        reason: `Nightport does not offer ${name} on Android devices. Arbitrary shell, system uninstall, and store actions stay off.`,
      };
    }
    if (!this.bridgeEnabled()) return { kind: 'refuse', reason: 'The Android device bridge is turned off.' };
    if (name === 'list_devices') return { kind: 'read' };

    // Which device this step is about: an emulator, or a phone on USB (which always asks).
    let device: { serial: string; phone: boolean; label: string } | null = null;
    if (name !== 'start_emulator') {
      try {
        // Stopping an emulator ends the program started under its name, so that is read again.
        device = await this.targetDevice(args.serial, name !== 'stop_emulator');
      } catch (e) {
        return { kind: 'refuse', reason: `${e instanceof Error ? e.message : String(e)} Nothing ran.` };
      }
    }
    if (name === 'stop_emulator' && device?.phone)
      return { kind: 'refuse', reason: `${device.label} is a phone, not an emulator. Nothing ran.` };
    if (cls === 'read' && !device?.phone) return { kind: 'read' };

    const info = this.d.chatInfo(chatId);
    if (!info) return { kind: 'refuse', reason: 'That chat no longer exists.' };

    // Validate install_apk stays inside the chat's project/worktree before showing a card.
    if (name === 'install_apk') {
      const rawApk = typeof args.apkPath === 'string' ? args.apkPath.trim() : '';
      if (!rawApk) return { kind: 'refuse', reason: 'apkPath is required.' };
      const abs = path.resolve(info.worktreePath, rawApk);
      if (!insideRoot(info.worktreePath, abs)) {
        return { kind: 'refuse', reason: 'install_apk can only install .apk files inside this chat project folder.' };
      }
      if (!abs.toLowerCase().endsWith('.apk')) {
        return { kind: 'refuse', reason: 'install_apk only installs .apk files.' };
      }
    }

    const lease = this.d.locks.acquire(ANDROID_LOCK, {
      chatId,
      holderLabel: info.holderLabel,
      worktreePath: info.worktreePath,
      note: `${info.holderLabel}: ${name}`,
    });
    if (!lease.ok) {
      return { kind: 'refuse', reason: `${lease.reason}. Nothing ran; ask again when it is free.` };
    }

    const key = canonicalArgsKey(name, args);
    let entry: ArmedCall | null = null;
    const decide = (allow: boolean) => {
      if (allow) {
        if (entry) return;
        if (!this.d.locks.isLeaseValid(ANDROID_LOCK, chatId, lease.generation)) return;
        const t = this.now();
        this.armed = this.armed.filter((a) => t - a.at < ARMED_MS);
        entry = {
          chatId,
          key,
          tool: name,
          generation: lease.generation,
          worktreePath: info.worktreePath,
          serial: device?.serial ?? null,
          at: t,
        };
        this.armed.push(entry);
        return;
      }
      if (entry) {
        this.armed = this.armed.filter((a) => a !== entry);
        entry = null;
      } else {
        this.armed = this.armed.filter(
          (a) => !(a.chatId === chatId && a.key === key && a.generation === lease.generation),
        );
      }
      if (!this.d.locks.get(ANDROID_LOCK).holdingThroughCleanup) {
        this.d.locks.release(ANDROID_LOCK, chatId, lease.generation);
      }
    };

    return {
      kind: 'card',
      description: device?.phone
        ? `On your real phone, ${device.label}: ${describeAndroidCard(name, args).replace('Android steps that act ask each time unless the chat is on Auto.', 'A phone on USB asks at every step, looking included, unless the chat is on Auto.')}`
        : describeAndroidCard(name, args),
      decide,
      ...(device?.phone ? { phone: device.serial } : {}),
    };
  }

  async dispatch(name: string, args: Record<string, unknown>): Promise<McpResult> {
    if (!this.bridgeEnabled()) return mcpText('The Android device bridge is turned off.', true);
    const cls = classifyAndroidTool(name);
    if (cls === 'blocked') return mcpText(`Nightport does not offer ${name} on Android devices.`, true);
    if (cls === 'read') return this.dispatchRead(name, args);
    return this.dispatchAct(name, args);
  }

  private async dispatchRead(name: string, args: Record<string, unknown>): Promise<McpResult> {
    try {
      if (name === 'list_devices') {
        const st = await this.refresh();
        return mcpText(
          JSON.stringify({ avds: st.avds, devices: st.devices, streamingSerial: st.streamingSerial }, null, 2),
        );
      }
      const device = await this.targetDevice(args.serial);
      if (device.phone) {
        // Looking at a phone needs its own approved card, like acting does.
        const armed = this.takeArmed(name, args);
        if (typeof armed === 'string') return mcpText(armed, true);
        if (armed.serial !== device.serial)
          return mcpText('The device changed while the card was open. Nothing ran; ask again.', true);
      }
      const serial = device.serial;
      if (name === 'screenshot') {
        const shot = await this.screenshot(serial);
        return {
          content: [
            { type: 'image', data: shot.png.toString('base64'), mimeType: 'image/png' },
            { type: 'text', text: `Captured ${shot.width}x${shot.height} screenshot.` },
          ],
        };
      }
      if (name === 'get_logcat') {
        const level =
          args.level === 'V' || args.level === 'D' || args.level === 'I' || args.level === 'W' || args.level === 'E'
            ? args.level
            : 'W';
        const filter = typeof args.filter === 'string' ? args.filter : undefined;
        const r = await this.logcat({ serial, level, filter });
        const summary = `${r.errors} errors, ${r.warnings} warnings (${r.entries.length} lines)`;
        const body = r.entries.map((e) => e.raw).join('\n');
        return mcpText(body ? `${summary}\n${body}` : summary);
      }
      if (name === 'get_ui_tree') {
        return mcpText(await this.getUiTree(serial));
      }
      if (name === 'device_info') {
        return mcpText(JSON.stringify(await this.deviceInfo(serial), null, 2));
      }
      return mcpText(`Unknown read tool: ${name}`, true);
    } catch (e) {
      return mcpText(e instanceof Error ? e.message : String(e), true);
    }
  }

  /** The approval for this exact call, used up; or why there is none. */
  private takeArmed(name: string, args: Record<string, unknown>): ArmedCall | string {
    const key = canonicalArgsKey(name, args);
    const t = this.now();
    const idx = this.armed.findIndex((a) => a.key === key && t - a.at < ARMED_MS);
    if (idx < 0)
      return (
        `Nightport holds no approval for this exact ${name} call, so nothing ran. This is not a no from the user: ` +
        'the question never reached Nightport, or its yes was used up already or is older than 10 minutes. Every ' +
        'acting Android step, and every step on a phone, needs its own. Try the same step once more. If you read ' +
        "this again, stop trying and tell the user that this chat's Android steps run without asking Nightport first."
      );
    const armed = this.armed.splice(idx, 1)[0]!;
    if (!this.d.locks.isLeaseValid(ANDROID_LOCK, armed.chatId, armed.generation))
      return 'The Android device lock changed while the card was open. Nothing ran; ask again.';
    return armed;
  }

  private async dispatchAct(name: string, args: Record<string, unknown>): Promise<McpResult> {
    const armed = this.takeArmed(name, args);
    if (typeof armed === 'string') return mcpText(armed, true);
    try {
      if (name === 'start_emulator') {
        const res = await this.startEmulator({
          avd: String(args.avd ?? ''),
          coldBoot: args.coldBoot === true,
        });
        return mcpText(`Started AVD ${res.avd}${res.serial ? ` (${res.serial})` : ' (still booting)'}.`);
      }
      // The device the card named, whatever is plugged in or started since.
      const serial = armed.serial ?? (await this.targetDevice(args.serial)).serial;
      if (name === 'stop_emulator') {
        await this.stopEmulator(serial);
        return mcpText(`Stopped emulator ${serial}.`);
      }
      if (name === 'install_apk') {
        const abs = path.resolve(armed.worktreePath, String(args.apkPath ?? ''));
        if (!insideRoot(armed.worktreePath, abs)) {
          return mcpText('install_apk can only install .apk files inside this chat project folder.', true);
        }
        return mcpText(await this.installApk(serial, abs));
      }
      if (name === 'launch_app') {
        return mcpText(
          await this.launchApp(
            serial,
            String(args.packageName ?? ''),
            typeof args.activity === 'string' ? args.activity : undefined,
          ),
        );
      }
      if (name === 'stop_app') {
        return mcpText(await this.stopApp(serial, String(args.packageName ?? '')));
      }
      if (name === 'tap') {
        await this.tap(serial, Number(args.x), Number(args.y));
        return mcpText(`Tapped (${Number(args.x)}, ${Number(args.y)}).`);
      }
      if (name === 'swipe') {
        await this.swipe(
          serial,
          Number(args.x1),
          Number(args.y1),
          Number(args.x2),
          Number(args.y2),
          typeof args.durationMs === 'number' ? args.durationMs : 250,
        );
        return mcpText(
          `Swiped from (${Number(args.x1)}, ${Number(args.y1)}) to (${Number(args.x2)}, ${Number(args.y2)}).`,
        );
      }
      if (name === 'press_key') {
        await this.pressKey(serial, String(args.key ?? ''));
        return mcpText(`Pressed ${String(args.key ?? '')}.`);
      }
      if (name === 'type_text') {
        await this.typeText(serial, String(args.text ?? ''));
        return mcpText('Typed text into device.');
      }
      return mcpText(`Unknown acting tool: ${name}`, true);
    } catch (e) {
      return mcpText(e instanceof Error ? e.message : String(e), true);
    }
  }

  /** Stops streaming, shuts down the MCP server, and kills any emulators Nightport started. */
  async dispose(): Promise<void> {
    this.stopStream();
    // Nothing waits for this on the way out, so the emulators are told first, by programs of their
    // own that finish after Nightport is gone.
    if (!this.o.fake) {
      for (const serial of this.managedSerials) this.tellToQuit(this.toolchain.adb, ['-s', serial, 'emu', 'kill']);
      // One still starting has no serial to tell yet: its whole process tree goes.
      if (this.managedSerials.size < this.managedEmulators.size)
        for (const [avd, child] of this.managedEmulators) {
          const known = this.devices.some((d) => d.avdName === avd && this.managedSerials.has(d.serial));
          if (known || child.exitCode !== null || child.pid === undefined) continue;
          if (process.platform === 'win32') this.tellToQuit('taskkill', ['/PID', String(child.pid), '/T', '/F']);
          else child.kill();
        }
    }
    this.managedSerials.clear();
    this.managedEmulators.clear();
    await this.stopServer();
  }

  private tellToQuit(command: string | null | undefined, args: string[]): void {
    if (!command) return;
    try {
      const c = spawn(command, args, { windowsHide: true, detached: true, stdio: 'ignore' });
      c.once('error', () => undefined);
      c.unref();
    } catch {
      // It goes on running; there is nobody left to tell.
    }
  }
}

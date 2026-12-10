// Android emulator and device bridge policy, input validation, ADB parsers, and scrcpy binary
// framing helpers. Pure: no Electron, no child processes, no filesystem, no network.

/** Built-in MCP server name as chats see it (mcp__android_device__<tool>). */
export const ANDROID_SERVER = 'android_device';
/** Named singleton lock in ResourceLockManager so only one chat drives an Android device at a time. */
export const ANDROID_LOCK = 'android';

/** Read-only inspection tools: no card, no lock. */
export const ANDROID_READ_TOOLS = ['list_devices', 'screenshot', 'get_logcat', 'get_ui_tree', 'device_info'] as const;

/**
 * Acting tools: acquire the android lock and ask on a card, never remembered. A chat on Auto doesn't
 * see the card for an emulator; a phone on USB asks once per chat there (manager.ts).
 */
export const ANDROID_ACT_TOOLS = [
  'start_emulator',
  'stop_emulator',
  'install_apk',
  'launch_app',
  'stop_app',
  'tap',
  'swipe',
  'press_key',
  'type_text',
] as const;

export type AndroidToolClass = 'read' | 'act' | 'blocked';

/** Classify an Android MCP tool strictly by Nightport's own allowlists. */
export function classifyAndroidTool(name: string): AndroidToolClass {
  const n = name.trim();
  if ((ANDROID_READ_TOOLS as readonly string[]).includes(n)) return 'read';
  if ((ANDROID_ACT_TOOLS as readonly string[]).includes(n)) return 'act';
  return 'blocked';
}

/** Extract the tool name from mcp__android_device__<tool>, or null for any other tool. */
export function androidToolOf(tool: string): string | null {
  const prefix = `mcp__${ANDROID_SERVER}__`;
  return tool.startsWith(prefix) ? tool.slice(prefix.length) : null;
}

/** Safe allowlist of Android key names mapped to Android KeyEvent numeric codes. */
export const ANDROID_KEYCODES: Record<string, number> = {
  HOME: 3,
  BACK: 4,
  DPAD_UP: 19,
  DPAD_DOWN: 20,
  DPAD_LEFT: 21,
  DPAD_RIGHT: 22,
  DPAD_CENTER: 23,
  VOLUME_UP: 24,
  VOLUME_DOWN: 25,
  POWER: 26,
  TAB: 61,
  SPACE: 62,
  ENTER: 66,
  DEL: 67,
  ESCAPE: 111,
  APP_SWITCH: 187,
};

export function resolveAndroidKeycode(key: string): number | null {
  const norm = key
    .trim()
    .toUpperCase()
    .replace(/^KEYCODE_/, '');
  return Object.prototype.hasOwnProperty.call(ANDROID_KEYCODES, norm) ? ANDROID_KEYCODES[norm]! : null;
}

export function isValidAvdName(name: string): boolean {
  return /^[A-Za-z0-9._-]{1,100}$/.test(name.trim());
}

export function isValidSerial(serial: string): boolean {
  return /^[A-Za-z0-9._:-]{1,100}$/.test(serial.trim());
}

export function isValidPackageName(pkg: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(pkg.trim());
}

export function isValidActivityName(activity: string): boolean {
  return /^[A-Za-z0-9_.$]{1,200}$/.test(activity.trim());
}

export interface ParsedAdbDevice {
  serial: string;
  state: 'device' | 'offline' | 'unauthorized' | 'bootloader' | 'unknown';
  model: string | null;
  product: string | null;
  isEmulator: boolean;
}

/** Parses output of `adb devices -l`. */
export function parseAdbDevices(stdout: string): ParsedAdbDevice[] {
  const out: ParsedAdbDevice[] = [];
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('List of devices') || line.startsWith('*')) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const serial = parts[0]!;
    if (!isValidSerial(serial)) continue;
    const rawState = parts[1]!;
    const state: ParsedAdbDevice['state'] =
      rawState === 'device' || rawState === 'offline' || rawState === 'unauthorized' || rawState === 'bootloader'
        ? rawState
        : 'unknown';
    let model: string | null = null;
    let product: string | null = null;
    for (const token of parts.slice(2)) {
      if (token.startsWith('model:')) model = token.slice(6).replace(/_/g, ' ');
      else if (token.startsWith('product:')) product = token.slice(8);
    }
    out.push({
      serial,
      state,
      model,
      product,
      isEmulator: serial.startsWith('emulator-'),
    });
  }
  return out;
}

export interface LogcatEntry {
  level: 'V' | 'D' | 'I' | 'W' | 'E' | 'F' | 'S';
  tag: string;
  message: string;
  raw: string;
}

export interface ParsedLogcat {
  entries: LogcatEntry[];
  errors: number;
  warnings: number;
}

const LOGCAT_TIME = /^\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+\s+\d+\s+\d+\s+([VDIWEFS])\s+([^:]+):\s*(.*)$/;
const LOGCAT_BRIEF = /^([VDIWEFS])\/([^(]+)\(\s*\d+\):\s*(.*)$/;

/** Parses `adb logcat -v threadtime` or `brief` output into structured entries and counts. */
export function parseLogcatOutput(stdout: string, maxEntries = 200): ParsedLogcat {
  const entries: LogcatEntry[] = [];
  let errors = 0;
  let warnings = 0;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('--------- beginning of')) continue;
    let level: LogcatEntry['level'] = 'I';
    let tag = 'logcat';
    let message = line;
    const m1 = LOGCAT_TIME.exec(line);
    if (m1) {
      level = m1[1] as LogcatEntry['level'];
      tag = m1[2]!.trim();
      message = m1[3]!;
    } else {
      const m2 = LOGCAT_BRIEF.exec(line);
      if (m2) {
        level = m2[1] as LogcatEntry['level'];
        tag = m2[2]!.trim();
        message = m2[3]!;
      }
    }
    if (level === 'E' || level === 'F') errors += 1;
    else if (level === 'W') warnings += 1;
    entries.push({ level, tag, message: message.slice(0, 1000), raw: line.slice(0, 1200) });
  }
  return {
    entries: entries.length > maxEntries ? entries.slice(-maxEntries) : entries,
    errors,
    warnings,
  };
}

/** Human-readable card text for an acting Android tool. */
export function describeAndroidCard(tool: string, args: Record<string, unknown>): string {
  const effect: Record<string, string> = {
    start_emulator: 'Start an Android emulator',
    stop_emulator: 'Stop an Android emulator',
    install_apk: 'Install an APK onto the Android device',
    launch_app: 'Launch an app on the Android device',
    stop_app: 'Force-stop an app on the Android device',
    tap: 'Tap on the Android screen',
    swipe: 'Swipe on the Android screen',
    press_key: 'Press a key on the Android device',
    type_text: 'Type text into the Android device',
  };
  const shown = Object.entries(args)
    .slice(0, 6)
    .map(([k, v]) => {
      const s = typeof v === 'string' ? v : JSON.stringify(v);
      return `${k}: ${s.length > 200 ? `${s.slice(0, 200)}...` : s}`;
    });
  return (
    `${effect[tool] ?? `Use ${tool}`} (${tool}). ` +
    'Android steps that act ask each time unless the chat is on Auto.' +
    (shown.length ? ` ${shown.join('; ')}` : '')
  );
}

// ---- scrcpy 2.x/3.x/5.x binary framing helpers ----

export const SCRCPY_CODEC_H264 = 0x68323634; // 'h264'
export const SCRCPY_PTS_CONFIG_FLAG = 1n << 63n;
export const SCRCPY_PTS_KEYFRAME_FLAG = 1n << 62n;
export const SCRCPY_PTS_MASK = (1n << 62n) - 1n;

export interface ScrcpyCodecMeta {
  codecId: number;
  width: number;
  height: number;
  /** Number of header bytes consumed: 12 on scrcpy 2.x/3.x, 16 on scrcpy 4.x/5.x (flags word with bit 31 set). */
  headerBytes: 12 | 16;
  flags: number;
}

/**
 * Parses the scrcpy video codec header:
 * - scrcpy 2.x/3.x (12 bytes): [codecId: u32be, width: u32be, height: u32be]
 * - scrcpy 4.x/5.x (16 bytes): [codecId: u32be, flags: u32be (bit 31 set), width: u32be, height: u32be]
 * Returns null if more bytes are needed.
 */
export function parseScrcpyCodecMeta(buf: Uint8Array): ScrcpyCodecMeta | null {
  if (buf.byteLength < 12) return null;
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const codecId = v.getUint32(0, false);
  const word1 = v.getUint32(4, false);
  if ((word1 & 0x80000000) !== 0) {
    if (buf.byteLength < 16) return null;
    return {
      codecId,
      flags: word1,
      width: v.getUint32(8, false),
      height: v.getUint32(12, false),
      headerBytes: 16,
    };
  }
  return {
    codecId,
    flags: 0,
    width: word1,
    height: v.getUint32(8, false),
    headerBytes: 12,
  };
}

export interface ScrcpyPacketHeader {
  isConfig: boolean;
  isKeyframe: boolean;
  ptsUs: number;
  size: number;
}

/** Parses the 12-byte scrcpy packet header: [ptsAndFlags: u64be, packetSize: u32be]. */
export function parseScrcpyPacketHeader(buf: Uint8Array): ScrcpyPacketHeader | null {
  if (buf.byteLength < 12) return null;
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const ptsAndFlags = v.getBigUint64(0, false);
  const size = v.getUint32(8, false);
  return {
    isConfig: (ptsAndFlags & SCRCPY_PTS_CONFIG_FLAG) !== 0n,
    isKeyframe: (ptsAndFlags & SCRCPY_PTS_KEYFRAME_FLAG) !== 0n,
    ptsUs: Number(ptsAndFlags & SCRCPY_PTS_MASK),
    size,
  };
}

/**
 * Extracts a WebCodecs avc1 codec string (e.g. "avc1.42e01e") from an Annex-B H.264 SPS NALU.
 * Falls back to baseline "avc1.42e01f" when no SPS NALU is found.
 */
export function parseH264SpsCodec(nalus: Uint8Array): string {
  for (let i = 0; i + 6 < nalus.length; i++) {
    let startLen = 0;
    if (nalus[i] === 0 && nalus[i + 1] === 0 && nalus[i + 2] === 1) startLen = 3;
    else if (nalus[i] === 0 && nalus[i + 1] === 0 && nalus[i + 2] === 0 && nalus[i + 3] === 1) startLen = 4;
    if (!startLen) continue;
    const naluType = nalus[i + startLen]! & 0x1f;
    if (naluType === 7 && i + startLen + 3 < nalus.length) {
      const hex = (n: number) => n.toString(16).padStart(2, '0');
      const profile = hex(nalus[i + startLen + 1]!);
      const compat = hex(nalus[i + startLen + 2]!);
      const level = hex(nalus[i + startLen + 3]!);
      return `avc1.${profile}${compat}${level}`;
    }
  }
  return 'avc1.42e01f';
}

/** Encodes a scrcpy INJECT_TOUCH_EVENT (type 2, 32 bytes). action: 0=down, 1=up, 2=move. */
export function buildScrcpyTouchPacket(opts: {
  action: 0 | 1 | 2;
  x: number;
  y: number;
  width: number;
  height: number;
  pointerId?: bigint;
}): Buffer {
  const buf = Buffer.alloc(32);
  buf.writeUInt8(2, 0); // SC_CONTROL_MSG_TYPE_INJECT_TOUCH_EVENT
  buf.writeUInt8(opts.action, 1);
  buf.writeBigInt64BE(opts.pointerId ?? -1n, 2); // POINTER_ID_MOUSE (-1) or finger id
  buf.writeInt32BE(Math.max(0, Math.round(opts.x)), 10);
  buf.writeInt32BE(Math.max(0, Math.round(opts.y)), 14);
  buf.writeUInt16BE(Math.max(1, Math.min(65535, Math.round(opts.width))), 18);
  buf.writeUInt16BE(Math.max(1, Math.min(65535, Math.round(opts.height))), 20);
  const active = opts.action !== 1;
  buf.writeUInt16BE(active ? 0xffff : 0, 22); // pressure
  buf.writeUInt32BE(1, 24); // actionButton: AMOTION_EVENT_BUTTON_PRIMARY
  buf.writeUInt32BE(active ? 1 : 0, 28); // buttons
  return buf;
}

/** Encodes a scrcpy INJECT_KEYCODE (type 0, 14 bytes). action: 0=down, 1=up. */
export function buildScrcpyKeyPacket(action: 0 | 1, keycode: number, repeat = 0, metastate = 0): Buffer {
  const buf = Buffer.alloc(14);
  buf.writeUInt8(0, 0); // SC_CONTROL_MSG_TYPE_INJECT_KEYCODE
  buf.writeUInt8(action, 1);
  buf.writeInt32BE(keycode, 2);
  buf.writeInt32BE(repeat, 6);
  buf.writeInt32BE(metastate, 10);
  return buf;
}

/** Encodes a scrcpy INJECT_TEXT (type 1, 5 + utf8 bytes). */
export function buildScrcpyTextPacket(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8').subarray(0, 300);
  const buf = Buffer.alloc(5 + payload.length);
  buf.writeUInt8(1, 0); // SC_CONTROL_MSG_TYPE_INJECT_TEXT
  buf.writeUInt32BE(payload.length, 1);
  payload.copy(buf, 5);
  return buf;
}

/** Encodes a scrcpy ROTATE_DEVICE (type 11, 1 byte). */
export function buildScrcpyRotatePacket(): Buffer {
  return Buffer.from([11]);
}

/** Encodes a scrcpy BACK_OR_SCREEN_ON (type 4, 2 bytes). action: 0=down, 1=up. */
export function buildScrcpyBackPacket(action: 0 | 1): Buffer {
  return Buffer.from([4, action]);
}

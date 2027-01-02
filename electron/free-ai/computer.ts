// What this computer has: memory, a graphics card of its own, free space. Only read, never changed, and nothing of
// it leaves the computer.
import { execFile } from 'node:child_process';
import { readFile, readdir, stat, statfs } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FreeAiFit, FreeAiSize } from '../shared/free-ai';

const GB = 1e9;

export interface Computer {
  /** Bytes. */
  memory: number;
  /** Memory of the largest graphics card, or null when there is none or it doesn't say. */
  card: number | null;
  /** Apple's own chips: the graphics part uses the computer's memory. */
  shared: boolean;
}

const say = (file: string, args: string[]): Promise<string> =>
  new Promise((resolve) => {
    execFile(file, args, { timeout: 8000, windowsHide: true }, (e, out) => resolve(e ? '' : String(out)));
  });

/** The largest of the sizes `reg query` lists for the display adapters. */
export function cardFromRegistry(text: string): number | null {
  const sizes = [...text.matchAll(/REG_QWORD\s+0x([0-9a-f]+)/gi)].map((m) => Number.parseInt(m[1]!, 16));
  return sizes.length ? Math.max(...sizes) : null;
}

/** nvidia-smi says it in MiB, a line for each card. */
export function cardFromNvidia(text: string): number | null {
  const sizes = text
    .split('\n')
    .map((l) => Number(l.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  return sizes.length ? Math.max(...sizes) * 1024 * 1024 : null;
}

async function cardMemory(platform: NodeJS.Platform): Promise<number | null> {
  if (platform === 'win32') {
    const reg = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
    const key = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}';
    return cardFromRegistry(await say(reg, ['query', key, '/s', '/v', 'HardwareInformation.qwMemorySize']));
  }
  if (platform === 'linux') {
    const nvidia = cardFromNvidia(
      await say('nvidia-smi', ['--query-gpu=memory.total', '--format=csv,noheader,nounits']),
    );
    if (nvidia) return nvidia;
    const root = '/sys/class/drm';
    const found: number[] = [];
    for (const name of await readdir(root).catch(() => [])) {
      if (!/^card\d+$/.test(name)) continue;
      const n = Number(await readFile(path.join(root, name, 'device', 'mem_info_vram_total'), 'utf8').catch(() => '0'));
      if (n > 0) found.push(n);
    }
    return found.length ? Math.max(...found) : null;
  }
  return null;
}

export async function lookAtComputer(platform = process.platform, arch = os.machine()): Promise<Computer> {
  const shared = platform === 'darwin' && arch === 'arm64';
  return { memory: os.totalmem(), card: shared ? null : await cardMemory(platform), shared };
}

/** Free bytes where `dir` is or will be, and which disk that is. Null when the system doesn't say. */
export async function spaceAt(dir: string): Promise<{ free: number; disk: string } | null> {
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    try {
      const [s, f] = [await stat(at), await statfs(at)];
      return { free: f.bavail * f.bsize, disk: String(s.dev) };
    } catch {
      if (path.dirname(at) === at) return null;
    }
  }
}

/**
 * Whether a size runs here. Cards and memory are sold in round numbers and say a little less, so the limits lie a
 * little under 24, 32, 16 and 8 GB.
 */
export function fitOf(size: FreeAiSize, pc: Computer, platform: string): { fit: FreeAiFit; why: string } {
  const here = platform === 'darwin' ? 'this Mac' : platform === 'win32' ? 'this PC' : 'this computer';
  const fits = { fit: 'fits', why: `Fits ${here}` } as const;
  const slow = { fit: 'slow', why: `Works on ${here}, but answers come slowly` } as const;
  const card = pc.card ?? 0;
  if (size === 'large') {
    if (card >= 23 * GB) return fits;
    // Only a part of this model works on each word, so a processor alone can carry it when it fits in the memory.
    if (pc.memory >= 31 * GB) return pc.shared ? fits : slow;
    return {
      fit: 'weak',
      why: pc.shared ? 'Needs a Mac with 32 GB of memory' : 'Needs 32 GB of memory, or a graphics card with 24 GB',
    };
  }
  if (pc.memory < 7 * GB) return { fit: 'weak', why: 'Needs 8 GB of memory' };
  return pc.shared || card >= 5.5 * GB || pc.memory >= 15 * GB ? fits : slow;
}

// What holds ChatGPT's own program (Codex) to a chat's level on Windows. Measured with Codex 0.169 and the real
// program (tests/unit/codex-looks.test.ts):
// - With no `[windows] sandbox` in its settings, which is how everybody starts, a chat on "Stays in the folder" can
//   do nothing at all, and nothing tells of it. So Nightport gives "unelevated" along, for this run only.
// - That sandbox stops writing outside the folder and lets deletes through, on both levels. So on "Looks only"
//   Codex gets no shell: it reads through Nightport's own tools instead (codex-reading.ts).
// The stronger one ("elevated") asks for an administrator. Nightport never starts that.
// The person's settings file is only ever read, by Codex itself. No Electron imports.
import { mkdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codexAppServer } from './codex-models';

/**
 * Whose sandbox this run gets: `theirs`, whatever they chose; `ours`, as they chose none; `none` when they chose
 * none and may not have ours (rules of their organization), or when Codex didn't say.
 */
export type Protection = 'theirs' | 'ours' | 'none';

const ASK_MS = 30_000;
const KEEP_MS = 60_000;

/** For this run only, on its command line. */
export const OUR_SANDBOX = 'windows.sandbox="unelevated"';
/** Codex without its shell: its AI is not offered it, and a call to it is answered with "unsupported call". */
export const NO_SHELL = 'features.shell_tool=false';

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** The names this setting had before `[windows] sandbox`. */
const OLD_NAMES = ['experimental_windows_sandbox', 'enable_experimental_windows_sandbox', 'elevated_windows_sandbox'];

/** From Codex's own answers about its settings (`config/read`) and its organization's rules. */
export function protectionOf(config: unknown, requirements: unknown): Protection {
  const all = record(record(config).config);
  const profile = typeof all.profile === 'string' ? record(record(all.profiles)[all.profile]) : {};
  const chosen = [all, profile].some(
    (c) =>
      typeof record(c.windows).sandbox === 'string' ||
      OLD_NAMES.some((n) => c[n] !== undefined && c[n] !== null) ||
      OLD_NAMES.some((n) => typeof record(c.features)[n] === 'boolean'),
  );
  if (chosen) return 'theirs';
  const allowed = record(record(requirements).requirements).allowedWindowsSandboxImplementations;
  return Array.isArray(allowed) && !allowed.includes('unelevated') ? 'none' : 'ours';
}

/** When their settings file last changed: a choice they make while a chat is open counts from the next message. */
export function settingsStamp(env: Record<string, string>): string {
  const home = env.CODEX_HOME || path.join(os.homedir(), '.codex');
  try {
    const { mtimeMs, size } = statSync(path.join(home, 'config.toml'));
    return `${home}|${mtimeMs}|${size}`;
  } catch {
    return home;
  }
}

const known = new Map<string, { at: number; is: Promise<Protection> }>();

/** Asks Codex which sandbox it would use in this folder with this account. It only reads. */
export async function protection(o: {
  program: string;
  cwd: string;
  env: Record<string, string>;
}): Promise<Protection> {
  const key = [o.program, o.cwd, settingsStamp(o.env)].join('\n');
  const had = known.get(key);
  if (had && Date.now() - had.at < KEEP_MS) return had.is;
  const is = codexAppServer({ command: o.program, args: ['app-server'], env: o.env, timeoutMs: ASK_MS }, async (ask) =>
    protectionOf(
      await ask('config/read', { cwd: o.cwd, includeLayers: false }),
      // An older Codex has no such question.
      await ask('configRequirements/read').catch(() => null),
    ),
  ).catch((): Protection => {
    known.delete(key); // Asked again at the next message.
    return 'none';
  });
  known.set(key, { at: Date.now(), is });
  return is;
}

/**
 * A temporary folder of its own for a Codex on our sandbox. Before its first step Codex opens every folder it may
 * write in, file by file, and the person's whole temporary folder is one of them: with 300,000 files in it that took
 * minutes, and it would have opened what other programs keep there.
 */
export function ownTemp(): Record<string, string> {
  const dir = path.join(os.tmpdir(), 'nightport-chatgpt');
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    return {};
  }
  return { TEMP: dir, TMP: dir };
}

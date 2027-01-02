import { mkdtempSync, readdirSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** The folder a whole test run keeps its temp files in, beside other programs' in the real temp folder. */
const PREFIX = 'nightport-tests-';
const DAY_MS = 24 * 60 * 60 * 1000;

/** fs.promises.rm takes a junction or a link away and never what it points to (run-temp.test.ts). */
const remove = (dir: string, maxRetries = 5): Promise<void> =>
  rm(dir, { recursive: true, force: true, maxRetries, retryDelay: 200 }).catch(() => {
    // A program that is still closing holds a file there: the next run a day later takes it.
  });

/** Folders of runs that were cut off (Ctrl+C, a crash), once they are a day old. */
export async function removeOldRuns(temp: string, now = Date.now()): Promise<void> {
  for (const name of readdirSync(temp)) {
    if (!name.startsWith(PREFIX)) continue;
    const dir = path.join(temp, name);
    try {
      // Tried once: a program that still holds one after a day would hold every run up for two minutes.
      if (now - statSync(dir).mtimeMs > DAY_MS) await remove(dir, 0);
    } catch {
      // Gone meanwhile.
    }
  }
}

/**
 * Node releases that now and then end a test process on Windows with 3221226505 (0xC0000409): their libuv asks
 * Windows for its version with a size it never filled in, each time a program connects to this computer, and
 * Windows then writes over the stack. Nothing in a test or the app causes it, and Electron 45 has the repair.
 * 24.16.0 and 26.1.0 were the first with it (libuv pull 5107); 25 never got it.
 */
export function nodeCanCrash(version: string, platform: string = process.platform): boolean {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  return platform === 'win32' && ((major === 24 && minor < 16) || major === 25 || (major === 26 && minor < 1));
}

/**
 * The shells of some tools (an AI's chat among them) set this, and Windows then starts no program that lies in the
 * folder it is started in. On a PC where Nightport was double-clicked it isn't set, so a test that passed with it
 * proved nothing. Every run does without it; lying-programs.test.ts says so.
 */
export function likeDoubleClicked(env: NodeJS.ProcessEnv = process.env): void {
  for (const key of Object.keys(env)) if (/^NoDefaultCurrentDirectoryInExePath$/i.test(key)) delete env[key];
}

/**
 * Global setup of both test tools (vitest.config.ts, playwright.config.ts): every temp folder a test or
 * the app under test makes lands in one folder, which goes when the run ends. Without it the tests left
 * 70 GB behind in two weeks. NIGHTPORT_KEEP_TEMP=1 keeps it, to look at what a test left.
 */
export default async function runTemp(): Promise<() => Promise<void>> {
  likeDoubleClicked();
  if (nodeCanCrash(process.versions.node))
    console.warn(
      `Node ${process.versions.node} can end a test process with code 3221226505 on Windows. That is a fault in Node: use 24.16 or later.`,
    );
  const temp = tmpdir();
  await removeOldRuns(temp);
  const dir = mkdtempSync(path.join(temp, PREFIX));
  const names = ['TEMP', 'TMP', 'TMPDIR'] as const;
  const before = names.map((name) => process.env[name]);
  for (const name of names) process.env[name] = dir;
  return async () => {
    names.forEach((name, i) => {
      const was = before[i];
      if (was === undefined) delete process.env[name];
      else process.env[name] = was;
    });
    if (process.env.NIGHTPORT_KEEP_TEMP === '1') console.log(`Kept: ${dir}`);
    else await remove(dir);
  };
}

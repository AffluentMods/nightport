// One setup command for Nightport's assistant, run only after I pressed "Run it" on its card
// (electron/ipc/handlers.ts). The program is started directly with its arguments, never through a
// shell (so nothing in the line can chain, pipe or expand), in an empty temporary folder that is
// removed after, with no input, for a few minutes at most. Its output is cut to a size a model can
// read. No Electron imports.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { needsCmdShim } from '../mcp/connect';
import { appFamily, endSparing } from '../process-tree';
import { splitCommandLine } from '../shared/mcp';

export interface SetupRun {
  /** Its exit code; null when it was stopped or never started. */
  code: number | null;
  /** What it printed, both streams in order, cut at the end. */
  output: string;
  timedOut: boolean;
}

const MAX_OUTPUT = 12_000;

export function runSetupCommand(command: string, o: { timeoutMs?: number } = {}): Promise<SetupRun> {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'nightport-setup-'));
  return new Promise<SetupRun>((resolve) => {
    let output = '';
    let timedOut = false;
    let done = false;
    const add = (d: Buffer) => {
      if (output.length < MAX_OUTPUT * 2) output += d.toString('utf8');
    };
    const [program = '', ...args] = splitCommandLine(command);
    // npx, npm and the like are .cmd scripts on Windows, which only cmd can start. The line was
    // checked to hold nothing cmd would act on (checkSetupCommand in assistant.ts).
    const viaCmd = needsCmdShim(program, {
      platform: process.platform,
      envPath: process.env.PATH ?? '',
      exists: existsSync,
    });
    const child = spawn(viaCmd ? 'cmd' : program, viaCmd ? ['/c', program, ...args] : args, {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Its own group, so all of it can be ended.
      detached: process.platform !== 'win32',
    });
    appFamily.add(child);
    const finish = (code: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        rmSync(cwd, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      } catch {
        // Still in use: Windows clears its temp folder in time.
      }
      const text = output.trim();
      resolve({
        code,
        output: text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n[cut off at ${MAX_OUTPUT} characters]` : text,
        timedOut,
      });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      // The program and whatever it started, but not my browser with its sign-in page.
      // If it never reports closing, answer anyway.
      void endSparing(child).finally(() => setTimeout(() => finish(null), 3000));
    }, o.timeoutMs ?? 180_000);
    child.stdout?.on('data', add);
    child.stderr?.on('data', add);
    child.on('error', (e) => {
      output += /ENOENT/.test(e.message)
        ? `This computer didn't find "${program}". It may not be installed (npx and npm come with Node.js, uvx with uv).`
        : e.message;
      finish(null);
    });
    child.on('close', (code) => finish(timedOut ? null : code));
  });
}

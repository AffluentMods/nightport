// When everything on this PC is busy (builds, renders, engines, most of them started by chats), typing
// here goes first. How depends on the system:
// - Windows: Nightport's own process and its open windows run a step above normal. The models' programs
//   stay at normal: Windows gives a lower class nothing at all while normal programs fill every core, so
//   a chat (and each build it starts) would stand still for as long as an engine or a game runs.
// - macOS and Linux share the processor in proportion, and an app may not raise itself: there the models'
//   programs (Claude Code, Codex, Antigravity), and what they start, run a little lower.
// No Electron imports.
import { ChildProcess } from 'node:child_process';
import os from 'node:os';

const MODEL_PROGRAM = /^(claude|codex|agy)(\.exe)?$/i;

/** Claude Code, Codex or Antigravity, or Claude Code's npm script run with Node. */
export function isModelProgram(file: string, args: readonly string[] = []): boolean {
  const name = file.split(/[\\/]/).at(-1) ?? '';
  if (MODEL_PROGRAM.test(name)) return true;
  // args[0] is the program's own name again.
  return /^node(\.exe)?$/i.test(name) && /[\\/]claude-code[\\/]cli\.js$/i.test(args[1] ?? '');
}

/** How much lower on macOS and Linux: about a third of a normal program's share when all want more. */
export const NICE = 5;

type Start = (this: ChildProcess, options: { file: string; args?: string[] }) => unknown;

/**
 * macOS and Linux: from here on, each model program this app starts runs a little lower. One place for all
 * of them, because the Codex SDK starts its program itself and gives no handle to it. Returns the way back.
 */
export function lowerChatPrograms(platform: NodeJS.Platform = process.platform): () => void {
  if (platform === 'win32') return () => undefined;
  const proto = ChildProcess.prototype as unknown as { spawn: Start };
  const start = proto.spawn;
  proto.spawn = function (options) {
    const result = start.call(this, options);
    // At once, before it can start anything itself.
    if (this.pid && isModelProgram(options.file, options.args)) {
      try {
        os.setPriority(this.pid, NICE);
      } catch {
        // Gone already: nothing to lower.
      }
    }
    return result;
  };
  return () => {
    proto.spawn = start;
  };
}

const { PRIORITY_NORMAL, PRIORITY_ABOVE_NORMAL } = os.constants.priority;
/** The browser engine sets a window's process back to normal each time the window is shown again. */
const RAISE_EVERY_MS = 5_000;

/**
 * Windows: keeps this process and the ones that draw my open windows a step above normal. What they start
 * is at normal again (Windows only hands lower classes down). One that isn't at normal is left alone:
 * someone chose that. Returns the way to stop.
 */
export function keepAhead(windows: () => readonly number[], everyMs = RAISE_EVERY_MS): () => void {
  if (process.platform !== 'win32') return () => undefined;
  const raise = () => {
    for (const pid of [process.pid, ...windows()]) {
      try {
        if (os.getPriority(pid) === PRIORITY_NORMAL) os.setPriority(pid, PRIORITY_ABOVE_NORMAL);
      } catch {
        // Closed meanwhile.
      }
    }
  };
  raise();
  const timer = setInterval(raise, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

// A program lying in a project is never started in the place of one of this PC's. Windows looks for a program that is
// named without its folder in the folder it is started in first, and only then along PATH: a git.exe that came with a
// clone would run as soon as Nightport looks at that project, also when it isn't Nightport that asks for git but a
// program of ours (Git LFS does). Windows has a switch against it, a variable, and it has to be in two places:
// - in Nightport's own environment while it starts something by name: Node's own search asks there;
// - in the environment of what it starts: that is what counts for everything further down.
// A PATH can name the folder a program is started in as well (".", an empty entry, any folder not named in full), on
// macOS and Linux too. Programs of ours get a PATH without those: Node searches the one it hands on.
// Neither is simply set for the whole app. An editor I open from here, Nightport's own next start and its Setup would
// all get them too, and in a command prompt `build.bat` without `.\` would stop working. No Electron imports.
import { ChildProcess } from 'node:child_process';
import { isModelProgram } from './chat-priority';
import { fullPath } from './providers/find';

/** Windows asks only whether it is there, not what it says. */
export const NOT_FROM_HERE = 'NoDefaultCurrentDirectoryInExePath';
const WIN = process.platform === 'win32';
const names = (key: string) => key.toUpperCase() === NOT_FROM_HERE.toUpperCase();

/**
 * Goes into the environment of what belongs to a person or to an AI (a check, a game's build, a console, a tool
 * server): it is started as it always was. It is taken out again before the program gets to see it.
 */
const MARK = 'NIGHTPORT_AS_IT_WAS';
export const AS_IT_WAS: Readonly<Record<string, string>> = { [MARK]: '1' };

const isPath = (key: string) => (WIN ? key.toUpperCase() : key) === 'PATH';

/** The environment of a program of ours. */
export function ownEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const own = { ...env };
  const paths = Object.keys(own).filter(isPath);
  for (const key of paths) own[key] = fullPath(own[key] ?? '');
  if (!WIN) return own;
  // Without one in there, Node searches along Nightport's own.
  if (!paths.length && process.env.PATH !== undefined) own.PATH = fullPath(process.env.PATH);
  if (!Object.keys(own).some(names)) own[NOT_FROM_HERE] = '1';
  return own;
}

interface Options {
  file: string;
  args?: string[];
  /** NAME=value, as the system takes it. */
  envPairs?: string[];
}
type Start = (this: ChildProcess, options: Options) => unknown;

const asPairs = (env: NodeJS.ProcessEnv) => Object.entries(env).map(([key, value]) => `${key}=${value}`);
/** Windows has names that begin with "=", such as "=C:". */
const asEnv = (pairs: string[]) =>
  Object.fromEntries(pairs.map((p) => [p.slice(0, p.indexOf('=', 1)), p.slice(p.indexOf('=', 1) + 1)]));

const proto = ChildProcess.prototype as unknown as { spawn: Start };
let guarding = false;
/** The start that was there before, while the guard stands in its place. */
let before: Start | null = null;

const guarded: Start = function (options) {
  const start = before!;
  if (!guarding) return start.call(this, options);
  const pairs = options.envPairs ?? [];
  const marked = pairs.filter((p) => !p.startsWith(`${MARK}=`));
  if (marked.length < pairs.length) {
    options.envPairs = marked;
    return start.call(this, options);
  }
  if (!isModelProgram(options.file, options.args))
    options.envPairs = asPairs(ownEnv(options.envPairs ? asEnv(pairs) : process.env));
  // I have it set myself, or the program is named with its folder: nothing is searched for.
  if (!WIN || /[\\/]/.test(options.file) || process.env[NOT_FROM_HERE] !== undefined) return start.call(this, options);
  process.env[NOT_FROM_HERE] = '1';
  try {
    return start.call(this, options);
  } finally {
    delete process.env[NOT_FROM_HERE];
  }
};

/**
 * From here on every program this thread starts is started so, also by a library that gives no handle to it. What is
 * marked as somebody's own stays as it was. Claude Code, Codex and Antigravity get nothing new either: what is in their
 * environment is in that of every command their AI runs. (spawnSync doesn't come past here; its few callers name
 * their program in full.) Returns the way back. Called again while it stands, it does nothing.
 */
export function guardStarts(): () => void {
  if (guarding) return () => undefined;
  guarding = true;
  // Others put themselves over it (programs.ts): then it is still there, and is only switched on again.
  if (!before) {
    before = proto.spawn;
    proto.spawn = guarded;
  }
  return () => {
    guarding = false;
    if (proto.spawn !== guarded) return;
    proto.spawn = before!;
    before = null;
  };
}

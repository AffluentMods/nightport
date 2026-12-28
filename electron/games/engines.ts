// Where a game's engine is on this computer: what its own launcher or hub wrote down, the usual folders, and
// PATH. Nothing is installed or downloaded.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { runProgram } from '../programs';
import type { FoundGame } from './detect';

export interface EngineTools {
  /** Unreal: the engine's folder (the one with Engine in it). Unity and Godot: the program itself. */
  root: string;
  /** What runs checks without a window. */
  editor: string;
}

export interface EngineLook {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  there(file: string): boolean;
  read(file: string): string;
  list(dir: string): string[];
  /** The values under a registry key, by name; empty when there are none. */
  registry(key: string): Promise<Record<string, string>>;
  onPath(exe: string): Promise<string | null> | string | null;
}

const quiet = <T>(f: () => T, none: T): T => {
  try {
    return f();
  } catch {
    return none;
  }
};

export const realLook = (onPath: EngineLook['onPath']): EngineLook => ({
  platform: process.platform,
  env: process.env,
  there: existsSync,
  read: (f) => quiet(() => readFileSync(f, 'utf8'), ''),
  list: (d) => quiet(() => readdirSync(d), []),
  registry: async (key) => {
    if (process.platform !== 'win32') return {};
    const reg = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
    const r = await runProgram(reg, ['query', key], { timeout: 10_000 });
    return registryValues(r.stdout);
  },
  onPath,
});

/** What `reg query` printed: each text value by its name. */
export function registryValues(out: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const m of out.matchAll(/^\s+(.+?)\s{4}REG_(?:EXPAND_)?SZ\s{4}(.*?)\s*$/gm)) values[m[1]!] = m[2]!;
  return values;
}

const editorIn = (root: string, platform: NodeJS.Platform) =>
  path.join(
    root,
    'Engine',
    'Binaries',
    ...(platform === 'win32'
      ? ['Win64', 'UnrealEditor-Cmd.exe']
      : platform === 'darwin'
        ? ['Mac', 'UnrealEditor-Cmd']
        : ['Linux', 'UnrealEditor-Cmd']),
  );

async function findUnreal(want: string | null, l: EngineLook): Promise<EngineTools | null> {
  const roots: string[] = [];
  const win = l.platform === 'win32';
  // Builds I registered myself, and source builds: by the very name the game asks for.
  if (win && want) {
    const builds = await l.registry('HKCU\\Software\\Epic Games\\Unreal Engine\\Builds');
    if (Object.hasOwn(builds, want)) roots.push(builds[want]!);
    if (/^\d+\.\d+$/.test(want)) {
      const own = await l.registry(`HKLM\\SOFTWARE\\EpicGames\\Unreal Engine\\${want}`);
      if (own.InstalledDirectory) roots.push(own.InstalledDirectory);
    }
  }
  if (want && /^\d+\.\d+$/.test(want)) {
    const list = win
      ? path.join(l.env.ProgramData ?? 'C:\\ProgramData', 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat')
      : path.join(l.env.HOME ?? '', 'Library/Application Support/Epic/UnrealEngineLauncher/LauncherInstalled.dat');
    const installed = quiet(
      () =>
        (JSON.parse(l.read(list)) as { InstallationList?: { InstallLocation?: string; AppName?: string }[] })
          .InstallationList ?? [],
      [],
    );
    for (const i of installed) if (i.AppName === `UE_${want}` && i.InstallLocation) roots.push(i.InstallLocation);
    roots.push(
      ...(win
        ? [path.join(l.env.ProgramFiles ?? 'C:\\Program Files', 'Epic Games', `UE_${want}`)]
        : [`/Users/Shared/Epic Games/UE_${want}`, path.join(l.env.HOME ?? '', `UnrealEngine-${want}`)]),
    );
  }
  for (const root of roots) {
    if (!path.isAbsolute(root)) continue;
    const editor = editorIn(root, l.platform);
    if (l.there(editor)) return { root, editor };
  }
  return null;
}

function findUnity(want: string | null, l: EngineLook): EngineTools | null {
  // The project says it, and it goes into a path.
  if (!want || !/^\d[\w.]*$/.test(want)) return null;
  const hubs =
    l.platform === 'win32'
      ? [
          quiet(
            () => JSON.parse(l.read(path.join(l.env.APPDATA ?? '', 'UnityHub', 'secondaryInstallPath.json'))) as string,
            '',
          ),
          path.join(l.env.ProgramFiles ?? 'C:\\Program Files', 'Unity', 'Hub', 'Editor'),
        ]
      : l.platform === 'darwin'
        ? ['/Applications/Unity/Hub/Editor']
        : [path.join(l.env.HOME ?? '', 'Unity', 'Hub', 'Editor')];
  const tail =
    l.platform === 'win32'
      ? ['Editor', 'Unity.exe']
      : l.platform === 'darwin'
        ? ['Unity.app', 'Contents', 'MacOS', 'Unity']
        : ['Editor', 'Unity'];
  for (const hub of hubs) {
    if (typeof hub !== 'string' || !path.isAbsolute(hub)) continue;
    const editor = path.join(hub, want, ...tail);
    if (l.there(editor)) return { root: path.join(hub, want), editor };
  }
  return null;
}

async function findGodot(l: EngineLook): Promise<EngineTools | null> {
  const picked = l.env.GODOT ?? l.env.GODOT_BIN;
  const usual =
    l.platform === 'darwin'
      ? ['/Applications/Godot.app/Contents/MacOS/Godot']
      : l.platform === 'win32'
        ? ['C:\\Godot', path.join(l.env.ProgramFiles ?? 'C:\\Program Files', 'Godot')].flatMap((d) =>
            // The console one says what it does; the other one says nothing to who started it.
            l
              .list(d)
              .filter((f) => /^godot.*\.exe$/i.test(f))
              .sort((a, b) => Number(/console/i.test(b)) - Number(/console/i.test(a)) || b.localeCompare(a))
              .map((f) => path.join(d, f)),
          )
        : [];
  for (const f of [picked, ...usual, await l.onPath('godot'), await l.onPath('godot4')])
    if (f && path.isAbsolute(f) && l.there(f)) return { root: f, editor: f };
  return null;
}

/** The engine a game needs, or null when it isn't on this computer. */
export async function findEngine(
  game: FoundGame,
  look: EngineLook,
  /** The program I picked myself for this engine, when Nightport can't find it. */
  picked: string | null = null,
): Promise<EngineTools | null> {
  if (picked && path.isAbsolute(picked) && look.there(picked)) {
    if (game.engine !== 'unreal') return { root: picked, editor: picked };
    // Any file in the engine's folder says where that is.
    const at = picked.split(/[\\/]Engine[\\/]/i);
    const editor = at.length > 1 ? editorIn(at[0]!, look.platform) : null;
    if (editor && look.there(editor)) return { root: at[0]!, editor };
  }
  if (game.engine === 'unreal') return findUnreal(game.version, look);
  if (game.engine === 'unity') return findUnity(game.version, look);
  if (game.engine === 'godot') return findGodot(look);
  return null;
}

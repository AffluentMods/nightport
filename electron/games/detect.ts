// Which game engine a project folder is made with, from the files each engine keeps. Looks at the folder and one
// or two levels below it (Mobile Games\game), reads a few small files, and starts nothing.
import { existsSync, readFileSync, readdirSync, statSync, type Dirent } from 'node:fs';
import path from 'node:path';
import type { GameEngine } from '../shared/game';

export interface FoundGame {
  engine: GameEngine;
  name: string;
  /** The game's folder, in full. */
  dir: string;
  /** The file the engine opens it by, in full. */
  file: string;
  version: string | null;
  vr: boolean;
  android: boolean;
  /** Unreal: it has C++ of its own. */
  code: boolean;
  /** Unreal: the first part of its tests' names ("Harbor"). Unity: it has the test package. */
  tests: string[];
}

const SKIP =
  /^(\..*|node_modules|Library|Intermediate|Saved|Binaries|DerivedDataCache|Temp|Logs|Build|Builds|obj|bin|dist|out|Engine)$/i;
const MAX_DIRS = 60;
const MAX_TEXT = 1_000_000;

function text(file: string): string {
  try {
    return statSync(file).size > MAX_TEXT ? '' : readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function entries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function unrealAt(dir: string, names: Dirent[]): FoundGame | null {
  const file = names.find((d) => d.isFile() && /\.uproject$/i.test(d.name))?.name;
  if (!file) return null;
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(text(path.join(dir, file)).replace(/^\uFEFF/, '')) as Record<string, unknown>;
  } catch {
    // Unreal says what is wrong with it; the folder is still an Unreal game.
  }
  const plugins = (Array.isArray(raw.Plugins) ? raw.Plugins : []) as { Name?: unknown; Enabled?: unknown }[];
  const targets = (Array.isArray(raw.TargetPlatforms) ? raw.TargetPlatforms : []).map(String);
  const code = existsSync(path.join(dir, 'Source')) && Array.isArray(raw.Modules) && raw.Modules.length > 0;
  return {
    engine: 'unreal',
    name: file.replace(/\.uproject$/i, ''),
    dir,
    file: path.join(dir, file),
    version: typeof raw.EngineAssociation === 'string' && raw.EngineAssociation ? raw.EngineAssociation : null,
    vr: plugins.some((p) => p?.Enabled === true && /^(OpenXR|OculusXR|MetaXR|VRExpansionPlugin)$/.test(String(p.Name))),
    android: targets.some((t) => /^android/i.test(t)),
    code,
    tests: code ? unrealTests(dir) : [],
  };
}

/** The first part of every automation test's name in the game's own code, most used first. */
export function unrealTests(dir: string): string[] {
  const seen = new Map<string, number>();
  const roots = [
    path.join(dir, 'Source'),
    ...entries(path.join(dir, 'Plugins')).flatMap((d) =>
      d.isDirectory() ? [path.join(dir, 'Plugins', d.name, 'Source')] : [],
    ),
  ];
  let files = 0;
  /** Files called after tests, or every one of the game's when none of those has any. */
  let called = /test|spec/i;
  let most = 4000;
  const walk = (at: string, depth: number) => {
    for (const d of entries(at)) {
      if (files > most) return;
      const full = path.join(at, d.name);
      if (d.isDirectory()) {
        if (depth < 8 && !/^(ThirdParty|Intermediate)$/i.test(d.name)) walk(full, depth + 1);
      } else if (/\.(cpp|h)$/i.test(d.name) && called.test(full.slice(dir.length))) {
        files += 1;
        const src = text(full);
        for (const m of src.matchAll(
          /(?:IMPLEMENT_(?:SIMPLE|COMPLEX|CUSTOM_SIMPLE|CUSTOM_COMPLEX)_AUTOMATION_TEST(?:_PRIVATE)?|DEFINE_SPEC|BEGIN_DEFINE_SPEC)\s*\([^"]*?"([\w ]+)[."]/g,
        ))
          seen.set(m[1]!, (seen.get(m[1]!) ?? 0) + 1);
      }
    }
  };
  // A game's own plugins come with it; a bought one's tests only count when the game has none.
  walk(roots[0]!, 0);
  if (!seen.size) {
    [called, files, most] = [/\.cpp$/i, 0, 1000];
    walk(roots[0]!, 0);
    [called, files, most] = [/test|spec/i, 0, 4000];
  }
  if (!seen.size) for (const r of roots.slice(1)) walk(r, 0);
  return [...seen].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

function unityAt(dir: string): FoundGame | null {
  const file = path.join(dir, 'ProjectSettings', 'ProjectVersion.txt');
  if (!existsSync(file) || !existsSync(path.join(dir, 'Assets'))) return null;
  const packages = text(path.join(dir, 'Packages', 'manifest.json'));
  const settings = text(path.join(dir, 'ProjectSettings', 'ProjectSettings.asset'));
  return {
    engine: 'unity',
    name: /^\s*productName:\s*(.+?)\s*$/m.exec(settings)?.[1] ?? path.basename(dir),
    dir,
    file,
    // It becomes part of the path to the program: a version, and nothing else.
    version: /^m_EditorVersion:\s*(\d+\.\d+\.\d+[a-z]\d+(?:[a-z]\d+)?)\s*$/m.exec(text(file))?.[1] ?? null,
    vr: /"com\.(unity\.xr\.(openxr|oculus|interaction\.toolkit|meta-openxr)|meta\.xr\.)/.test(packages),
    android: /applicationIdentifier:\s*\r?\n(?:\s+\w[\w ]*:.*\r?\n)*?\s+Android:/.test(settings),
    code: true,
    tests: /"com\.unity\.test-framework"/.test(packages) ? ['tests'] : [],
  };
}

function godotAt(dir: string): FoundGame | null {
  const file = path.join(dir, 'project.godot');
  if (!existsSync(file)) return null;
  const raw = text(file);
  return {
    engine: 'godot',
    name: /^config\/name="(.*)"/m.exec(raw)?.[1] || path.basename(dir),
    dir,
    file,
    version: /^config\/features=PackedStringArray\("(\d+\.\d+)/m.exec(raw)?.[1] ?? null,
    vr: /^openxr\/enabled=true/m.test(raw),
    android: /name="Android"|platform="Android"/.test(text(path.join(dir, 'export_presets.cfg'))),
    code: true,
    tests: [],
  };
}

function robloxAt(dir: string): FoundGame | null {
  const file = path.join(dir, 'default.project.json');
  if (!existsSync(file) || !/"\$className"\s*:\s*"DataModel"/.test(text(file))) return null;
  let name = path.basename(dir);
  try {
    const n = (JSON.parse(text(file)) as { name?: unknown }).name;
    if (typeof n === 'string' && n) name = n;
  } catch {
    // The folder's name will do.
  }
  return { engine: 'roblox', name, dir, file, version: null, vr: false, android: false, code: true, tests: [] };
}

/** The game in a folder, or null. The folder itself first, then what is nearest. */
export function detectGame(root: string): FoundGame | null {
  let level = [root];
  let looked = 0;
  for (let depth = 0; depth <= 2 && level.length; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      if (++looked > MAX_DIRS) return null;
      const names = entries(dir);
      const found = unrealAt(dir, names) ?? unityAt(dir) ?? godotAt(dir) ?? robloxAt(dir);
      if (found) return found;
      for (const d of names) if (d.isDirectory() && !SKIP.test(d.name)) next.push(path.join(dir, d.name));
    }
    level = next;
  }
  return null;
}

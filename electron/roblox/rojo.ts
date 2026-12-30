// The Roblox tools on this computer, and what they write, read into problems with a file and a line. Only a tool from
// the shared Roblox tools folder or PATH is ever used: never one from inside a project, and never a version manager's
// stand-in, which starts whatever program the project's own files name. Nothing here starts or downloads anything.
import { realpathSync } from 'node:fs';
import path from 'node:path';
import type { EngineLook } from '../games/engines';
import type { GameProblem } from '../shared/game';

export const ROBLOX_TOOLS = ['rojo', 'luau-lsp', 'selene', 'stylua'] as const;
export type RobloxTool = (typeof ROBLOX_TOOLS)[number];

export const TOOL_NAMES: Record<RobloxTool, string> = {
  rojo: 'Rojo',
  'luau-lsp': 'luau-lsp',
  selene: 'Selene',
  stylua: 'StyLua',
};

/** Where to look; `real` follows links to the file itself. */
export type ToolLook = Pick<EngineLook, 'platform' | 'env' | 'there'> & { real?(file: string): string };

export interface ToolFound {
  /** null: there is none to use. */
  file: string | null;
  /** Why not; null when there is one. */
  why: string | null;
}

/** The tools folder WeldBox keeps too; null where this computer has no such place. */
export function sharedToolsDir(look: Pick<ToolLook, 'platform' | 'env'>): string | null {
  const local = look.env.LOCALAPPDATA;
  return look.platform === 'win32' && local && path.isAbsolute(local)
    ? path.join(local, 'AffluentLabs', 'roblox-tools')
    : null;
}

const within = (file: string, dir: string, platform: NodeJS.Platform) => {
  const plain = (p: string) => (platform === 'linux' ? path.resolve(p) : path.resolve(p).toLowerCase());
  const rel = path.relative(plain(dir), plain(file));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

const follow = (file: string) => {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
};

/** Rokit, Aftman and Foreman put one program under every tool's name, and it reads the project to pick what to start. */
function standIn(file: string, look: ToolLook): boolean {
  if (/[\\/]\.(?:rokit|aftman|foreman)[\\/]bin[\\/]/i.test(file)) return true;
  return ['ROKIT_ROOT', 'AFTMAN_ROOT', 'FOREMAN_HOME'].some((v) => {
    const root = look.env[v];
    return Boolean(root && path.isAbsolute(root) && within(file, path.join(root, 'bin'), look.platform));
  });
}

/** One tool, by its full path. `inside`: the project's folders, whose programs are never used. */
export function findTool(tool: RobloxTool, look: ToolLook, inside: readonly string[]): ToolFound {
  const exe = look.platform === 'win32' ? `${tool}.exe` : tool;
  const PATH = Object.entries(look.env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? '';
  const shared = sharedToolsDir(look);
  const dirs = [...(shared ? [shared] : []), ...PATH.split(path.delimiter).map((d) => d.trim().replace(/^"|"$/g, ''))];
  let passedOver: string | null = null;
  for (const dir of dirs) {
    // A relative one would be looked for in the game's folder.
    if (!dir || !path.isAbsolute(dir)) continue;
    const file = path.join(dir, exe);
    if (!look.there(file)) continue;
    const both = [file, (look.real ?? follow)(file)];
    if (both.some((f) => inside.some((d) => within(f, d, look.platform)))) {
      passedOver ??= 'the one on PATH is inside this project, and Nightport never runs a program that came with one';
      continue;
    }
    if (both.some((f) => standIn(f, look))) {
      passedOver ??=
        "the one on PATH belongs to a version manager, which starts whatever this project's files name, so Nightport " +
        "doesn't use it";
      continue;
    }
    return { file, why: null };
  }
  const where = shared ? 'the Roblox tools folder (%LOCALAPPDATA%\\AffluentLabs\\roblox-tools) or on PATH' : 'PATH';
  return {
    file: null,
    why: `Nightport found no ${TOOL_NAMES[tool]} it can use in ${where}${passedOver ? `: ${passedOver}` : ''}.`,
  };
}

/** Roblox's own types, which luau-lsp can't check a game without; they lie beside the shared tools. */
export function findDefinitions(look: ToolLook): string | null {
  const shared = sharedToolsDir(look);
  const file = shared && path.join(shared, 'globalTypes.d.luau');
  return file && look.there(file) ? file : null;
}

/**
 * On Windows Rojo writes full paths as `//?/C:/...`, which luau-lsp can't match to the files it checks: a require is
 * then unknown to it, and a file that isn't strict hides its errors behind that.
 */
export const plainSourcemap = (text: string) => text.replace(/"(?:\/\/\?\/|\\\\\\\\\?\\\\)/g, '"');

/** Every file a sourcemap names. */
export function sourcemapFiles(text: string): string[] {
  const out: string[] = [];
  const visit = (node: unknown) => {
    if (typeof node !== 'object' || node === null) return;
    const { filePaths, children } = node as { filePaths?: unknown; children?: unknown };
    if (Array.isArray(filePaths)) for (const f of filePaths) if (typeof f === 'string') out.push(f);
    if (Array.isArray(children)) for (const c of children) visit(c);
  };
  visit(JSON.parse(text));
  return out;
}

/** What a tool wrote: the problems in it, and the lines that are neither that nor its usual chatter. */
export interface ToolSaid {
  problems: GameProblem[];
  rest: string[];
}

const linesOf = (text: string) => text.split(/\r?\n/).filter((l) => l.trim());

/** A file as the game's own people name it; a full path stays when it is elsewhere. */
function named(file: string, dir: string): string {
  const plain = file.replace(/^(?:\\\\\?\\|\/\/\?\/)/, '').replaceAll('\\', '/');
  const root = `${dir.replaceAll('\\', '/').replace(/\/+$/, '')}/`;
  // Its drive can come back in lower case.
  const own = plain.toLowerCase().startsWith(root.toLowerCase()) ? plain.slice(root.length) : plain;
  return own.replace(/^\.\//, '');
}

/** One JSON value of a line; undefined when it isn't one. */
function json(line: string): unknown {
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return undefined;
  }
}

interface SeleneLine {
  type?: unknown;
  severity?: unknown;
  code?: unknown;
  message?: unknown;
  primary_label?: { filename?: unknown; message?: unknown; span?: { start_line?: unknown } };
}

/** `selene --display-style=json2`: a value on each line, and a summary at the end. `done`: that summary is there. */
export function readSelene(text: string, dir: string): ToolSaid & { done: boolean } {
  const said: ToolSaid & { done: boolean } = { problems: [], rest: [], done: false };
  for (const line of linesOf(text)) {
    const o = json(line) as SeleneLine | null | undefined;
    if (o?.type === 'Summary') said.done = true;
    else if (o?.type === 'Diagnostic' && typeof o.message === 'string') {
      const at = o.primary_label;
      const more = typeof at?.message === 'string' && at.message ? `: ${at.message}` : '';
      said.problems.push({
        kind: o.severity === 'Error' ? 'error' : 'warning',
        file: typeof at?.filename === 'string' ? named(at.filename, dir) : null,
        // It counts from 0.
        line: typeof at?.span?.start_line === 'number' ? at.span.start_line + 1 : null,
        text: `${o.message}${more}${typeof o.code === 'string' ? ` (${o.code})` : ''}`,
      });
    } else said.rest.push(line);
  }
  return said;
}

interface StyluaLine {
  file?: unknown;
  mismatches?: { original_start_line?: unknown }[];
  type?: unknown;
  filename?: unknown;
  message?: unknown;
  location?: { start_line?: unknown };
}

/**
 * `stylua --check --output-format=json`: a value for each file that isn't formatted. One it can't read at all goes to
 * its other output as a list, and it still ends as if all were well: so that counts as an error here.
 */
export function readStylua(text: string, dir: string): ToolSaid {
  const said: ToolSaid = { problems: [], rest: [] };
  for (const line of linesOf(text)) {
    const value = json(line);
    const all = (Array.isArray(value) ? value : [value]) as (StyluaLine | null | undefined)[];
    for (const o of all) {
      if (typeof o?.file === 'string') {
        const n = Array.isArray(o.mismatches) ? o.mismatches.length : 1;
        const first = Array.isArray(o.mismatches) ? o.mismatches[0]?.original_start_line : null;
        said.problems.push({
          kind: 'error',
          file: named(o.file, dir),
          line: typeof first === 'number' ? first : null,
          text: `Not formatted, in ${n} place${n === 1 ? '' : 's'}. Run StyLua on it.`,
        });
      } else if (typeof o?.filename === 'string' && typeof o.message === 'string') {
        const at = o.location?.start_line;
        said.problems.push({
          kind: 'error',
          file: named(o.filename, dir),
          line: typeof at === 'number' ? at : null,
          text: o.message,
        });
      } else said.rest.push(typeof o?.message === 'string' ? o.message : line);
    }
  }
  return said;
}

/** `luau-lsp analyze`: `file(line,column): Kind: text`, with the file's place in the game behind its name. */
export function readLuauLsp(text: string, dir: string): ToolSaid {
  const said: ToolSaid = { problems: [], rest: [] };
  for (const line of linesOf(text)) {
    if (/^\[(?:INFO|WARN|DEBUG)\]/.test(line)) continue;
    const m = /^(.+?)(?: \[[^\]]*\])?\((\d+),\d+\): (\w+): (.*)$/.exec(line.trim());
    if (!m) {
      said.rest.push(line);
      continue;
    }
    const kind = m[3]!;
    said.problems.push({
      // Everything but these two is one of its lints.
      kind: kind.endsWith('Error') ? 'error' : 'warning',
      file: named(m[1]!, dir),
      line: Number(m[2]),
      text: `${m[4]!} (${kind})`,
    });
  }
  return said;
}

/** `[ERROR rojo] text`, with more of it on the lines below. */
export function readRojo(text: string, dir: string): ToolSaid {
  const said: ToolSaid = { problems: [], rest: [] };
  for (const line of linesOf(text)) {
    const m = /^\[(ERROR|WARN)[^\]]*\]\s*(.+)$/.exec(line.trim());
    if (m)
      said.problems.push({
        kind: m[1] === 'ERROR' ? 'error' : 'warning',
        file: 'default.project.json',
        line: null,
        text: m[2]!,
      });
    else if (/^\s/.test(line) && said.problems.length) {
      const last = said.problems.at(-1)!;
      const more = /^\s*Project path:/.test(line) ? '' : line.trim();
      if (more) last.text = `${last.text} ${more}`;
    } else said.rest.push(line);
  }
  for (const p of said.problems) p.text = p.text.split(dir).join('.');
  return said;
}

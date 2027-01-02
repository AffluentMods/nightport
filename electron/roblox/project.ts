// What a Roblox project folder says about itself: its Rojo project, the game's id, its places, the owner's notes, the
// checkpoints kept in git, and the tools that lie in it. Only ever reads: nothing here writes, links or runs a file of
// the project. Names and places of files are WeldBox's, so a game made there is found as it is. No Electron imports.
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { lstat, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { runGit } from '../git';

export const PROJECT_FILE = 'default.project.json';
export const MARKER_FILE = '.nightport/NightportMarker.model.json';
/** The owner's notes, which no model may change, and the ones models write. */
export const HUMAN_NOTES = 'knowledge/human';
export const AGENT_NOTES = 'knowledge/agent';

/** What a game id may be. One that is anything else is reported as it is, never tidied up. */
export const isGameId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(v);
export const isPlaceId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

const MAX_FILE = 4 * 1024 * 1024;
const MAX_NOTES = 2000;
const MAX_TOOLS = 200;

export type GameIdentity =
  /** No marker, and nothing that points at one. */
  | { state: 'none' }
  /** The project points at a marker that isn't there, so it had an id once. */
  | { state: 'missing'; file: string }
  /** There is something, but not one id that can be trusted. */
  | { state: 'broken'; file: string; why: string }
  | {
      state: 'found';
      gameId: string;
      gameName: string | null;
      /** Which copy of the game the marker was written in. */
      worktreeHash: string | null;
      /** The file it came from. */
      file: string;
      /** The project names the marker, so Studio gets it. */
      linked: boolean;
    };

export interface FoundPlace {
  id: number;
  from: 'servePlaceIds' | 'placeId' | 'marker' | 'weldbox' | 'nightport';
}

export type UnsupportedWhy = 'no-folder' | 'no-project' | 'place-file' | 'other-project' | 'unreadable' | 'not-a-game';

/** A tool or a set of commands that came with the folder. Finding one is no reason to use it. */
export interface FoundTool {
  file: string;
  kind: 'program' | 'script' | 'tool-list' | 'mcp' | 'agent-settings';
  trusted: false;
}

export interface FoundNotes {
  /** Files of the owner's notes, by their path in the project. */
  human: string[];
  agent: number;
  /** There are more than were counted. */
  more: boolean;
  /** One of the folders is a link to somewhere else; it wasn't followed. */
  linked: boolean;
}

export type FoundGit =
  | { state: 'none' }
  | { state: 'unreadable'; why: string }
  | {
      state: 'found';
      /** The repository's top folder, and whether that is the project's own. */
      top: string;
      own: boolean;
      /** Refs WeldBox and Nightport keep out of sight of branches: how many of each. */
      checkpoints: number;
      saves: number;
      turns: number;
      other: number;
    };

export interface RobloxProject {
  dir: string;
  supported: boolean;
  /** Why not, when it isn't. */
  unsupported: { why: UnsupportedWhy; text: string } | null;
  name: string;
  identity: GameIdentity;
  places: FoundPlace[];
  /** Roblox's own id for the experience, when the project names one. */
  universeId: number | null;
  /** Place ids that are written down but aren't ids, as they are written. */
  unreadPlaces: string[];
  notes: FoundNotes;
  git: FoundGit;
  tools: FoundTool[];
  /** SHA-256 of the project file and of the marker, for seeing whether either changed. */
  projectSha: string | null;
  markerSha: string | null;
}

export type RunGit = typeof runGit;

export const sha256 = (v: string | Uint8Array) => createHash('sha256').update(v).digest('hex');

/** The short name of one copy of a game, the way WeldBox writes it in the marker. */
export function worktreeHash(dir: string, platform: NodeJS.Platform = process.platform): string {
  const p = path.resolve(dir);
  return sha256(platform === 'win32' ? p.toLowerCase() : p).slice(0, 16);
}

const within = (root: string, file: string) => {
  const rel = path.relative(root, file);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

type Read = { state: 'ok'; bytes: Buffer } | { state: 'missing' } | { state: 'refused'; why: string };

const isThere = (file: string) => {
  try {
    return Boolean(lstatSync(file));
  } catch {
    return false;
  }
};

/** A file of the project, unless it is really somewhere else, isn't a plain file, or is far too big. */
function readOwn(root: string, rel: string): Read {
  const file = path.resolve(root, rel);
  if (!within(root, file)) return { state: 'refused', why: 'It points outside the project.' };
  let real: string;
  try {
    real = realpathSync.native(file);
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    // A link that leads nowhere is there all the same.
    return (code === 'ENOENT' || code === 'ENOTDIR') && !isThere(file)
      ? { state: 'missing' }
      : { state: 'refused', why: "It can't be opened." };
  }
  if (!within(root, real))
    return {
      state: 'refused',
      why: 'It is a link to a file outside the project.',
    };
  let fd: number;
  try {
    fd = openSync(real, 'r');
  } catch {
    return { state: 'refused', why: "It can't be opened." };
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return { state: 'refused', why: "It isn't a file." };
    if (st.size > MAX_FILE) return { state: 'refused', why: 'It is too big for what it should be.' };
    return { state: 'ok', bytes: readFileSync(fd) };
  } catch {
    return { state: 'refused', why: "It can't be read." };
  } finally {
    closeSync(fd);
  }
}

type Fields = Record<string, unknown>;
const fields = (v: unknown): Fields | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Fields) : null;

function parse(bytes: Buffer): Fields | null {
  try {
    return fields(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')));
  } catch {
    return null;
  }
}

const list = async (dir: string) => readdir(dir, { withFileTypes: true }).catch(() => []);

interface Marker {
  identity: GameIdentity;
  place: unknown;
  sha: string | null;
}

/** One marker's attributes, wherever they are written. */
function identityOf(attrs: Fields | null, file: string, linked: boolean): GameIdentity {
  if (!attrs) return { state: 'broken', file, why: 'It has no attributes.' };
  if (!isGameId(attrs.GameId))
    return {
      state: 'broken',
      file,
      why: attrs.GameId === undefined ? 'It has no GameId.' : 'Its GameId is not one Nightport can read.',
    };
  const hash = attrs.WorktreeHash;
  return {
    state: 'found',
    gameId: attrs.GameId,
    gameName: typeof attrs.GameName === 'string' && attrs.GameName.trim() ? attrs.GameName : null,
    worktreeHash: typeof hash === 'string' && /^[0-9a-f]{16}$/i.test(hash) ? hash.toLowerCase() : null,
    file,
    linked,
  };
}

function markerFile(dir: string, rel: string, linked: boolean): Marker | null {
  const got = readOwn(dir, rel);
  if (got.state === 'missing') return null;
  if (got.state === 'refused')
    return {
      identity: { state: 'broken', file: rel, why: got.why },
      place: undefined,
      sha: null,
    };
  const raw = parse(got.bytes);
  const attrs = fields(raw?.attributes ?? raw?.Attributes);
  return {
    identity: raw ? identityOf(attrs, rel, linked) : { state: 'broken', file: rel, why: "It isn't readable JSON." },
    place: attrs?.PlaceId,
    sha: sha256(got.bytes),
  };
}

/**
 * The game's id: written in the project itself (older games), in the file the project points at, or in the marker's
 * usual place with nothing pointing at it. Two that differ are no id at all: which one is right isn't Nightport's guess.
 */
function findMarker(dir: string, project: Fields): Marker {
  const node = fields(fields(fields(project.tree)?.ReplicatedStorage)?.NightportMarker);
  const found: Marker[] = [];
  let missing: string | null = null;
  if (node && node.$attributes !== undefined) {
    const attrs = fields(node.$attributes);
    found.push({
      identity: identityOf(attrs, PROJECT_FILE, true),
      place: attrs?.PlaceId,
      sha: null,
    });
  }
  const to = fields(node?.$path)?.optional ?? node?.$path;
  const linked = typeof to === 'string' ? path.posix.normalize(to.replaceAll('\\', '/')) : null;
  if (linked) {
    const m = markerFile(dir, linked, true);
    if (m) found.push(m);
    else missing = linked;
  }
  if (linked?.toLowerCase() !== MARKER_FILE.toLowerCase()) {
    const m = markerFile(dir, MARKER_FILE, false);
    if (m) found.push(m);
  }
  if (node && !found.length && !missing)
    return {
      identity: {
        state: 'broken',
        file: PROJECT_FILE,
        why: 'It has a marker with no id in it.',
      },
      place: undefined,
      sha: null,
    };
  const sha = found.some((m) => m.sha) ? sha256(found.map((m) => m.sha ?? '').join('|')) : null;
  const broken = found.find((m) => m.identity.state === 'broken');
  if (broken) return { ...broken, sha };
  const [first, ...rest] = found;
  if (first?.identity.state !== 'found')
    return {
      identity: missing ? { state: 'missing', file: missing } : { state: 'none' },
      place: undefined,
      sha,
    };
  const { gameId, file } = first.identity;
  for (const { identity: i } of rest)
    if (i.state === 'found' && i.gameId !== gameId)
      return {
        identity: {
          state: 'broken',
          file: i.file,
          why: `It says ${i.gameId}, and ${file} says ${gameId}.`,
        },
        place: undefined,
        sha,
      };
  return {
    identity: first.identity,
    place: found.find((m) => m.place !== undefined)?.place,
    sha,
  };
}

/** Only which game a folder says it is, for asking again and again: the project file and its marker, nothing else. */
export function readIdentity(dir: string): { identity: GameIdentity; sha: string | null } {
  // By its real name, or a project opened through a link would seem to have its own files elsewhere.
  const root = realNow(dir);
  const file = readOwn(root, PROJECT_FILE);
  const project = file.state === 'ok' ? parse(file.bytes) : null;
  if (project) return findMarker(root, project);
  const why =
    file.state === 'missing' ? 'It is gone.' : file.state === 'refused' ? file.why : "It isn't readable JSON.";
  return { identity: { state: 'broken', file: PROJECT_FILE, why }, sha: null };
}

const realNow = (p: string) => {
  try {
    return realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};

const samePath = (a: string, b: string) =>
  process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

/** Whether a folder is, by its real name, the one that was kept. A link that leads elsewhere now is another folder. */
export const isFolder = (dir: string, kept: string) => samePath(realNow(dir), path.resolve(kept));

/**
 * The repository a folder is in and where in it, which is the same in each of its worktrees. Read from git's own files,
 * for the times an answer can't wait for git.
 */
function repoPlace(dir: string): { repo: string; at: string } | null {
  const start = realNow(dir);
  const text = (file: string) => readFileSync(file, 'utf8').trim();
  try {
    for (let top = start; ; top = path.dirname(top)) {
      const git = path.join(top, '.git');
      if (isThere(git)) {
        let repo = git;
        if (!lstatSync(git).isDirectory()) {
          const to = /^gitdir:\s*(.+)$/m.exec(text(git))?.[1];
          if (!to) return null;
          const own = path.resolve(top, to.trim());
          repo = isThere(path.join(own, 'commondir')) ? path.resolve(own, text(path.join(own, 'commondir'))) : own;
        }
        return { repo: realNow(repo), at: path.relative(top, start) };
      }
      if (path.dirname(top) === top) return null;
    }
  } catch {
    return null;
  }
}

/** Whether both are the same folder of one repository, in two of its worktrees. */
export function sameRepoFolder(a: string, b: string): boolean {
  const [x, y] = [repoPlace(a), repoPlace(b)];
  return x !== null && y !== null && samePath(x.repo, y.repo) && samePath(x.at, y.at);
}

function findPlaces(project: Fields, marker: unknown): Pick<RobloxProject, 'places' | 'unreadPlaces' | 'universeId'> {
  const places: FoundPlace[] = [];
  const unreadPlaces: string[] = [];
  const add = (v: unknown, from: FoundPlace['from']) => {
    // 0 is how an unpublished place is written.
    if (v === undefined || v === null || v === 0) return;
    if (!isPlaceId(v)) unreadPlaces.push(`${from}: ${JSON.stringify(v).slice(0, 80)}`);
    else if (!places.some((p) => p.id === v && p.from === from)) places.push({ id: v, from });
  };
  const serve = project.servePlaceIds;
  if (Array.isArray(serve)) for (const v of serve) add(v, 'servePlaceIds');
  else add(serve, 'servePlaceIds');
  add(project.placeId, 'placeId');
  add(marker, 'marker');
  return {
    places,
    unreadPlaces,
    universeId: isPlaceId(project.gameId) ? project.gameId : null,
  };
}

async function findNotes(dir: string): Promise<FoundNotes> {
  const notes: FoundNotes = { human: [], agent: 0, more: false, linked: false };
  let seen = 0;
  const isOwnFolder = async (rel: string) => {
    const st = await lstat(path.join(dir, rel)).catch(() => null);
    if (st?.isSymbolicLink()) notes.linked = true;
    return st?.isDirectory() === true;
  };
  const walk = async (rel: string, each: (file: string) => void) => {
    for (const d of await list(path.join(dir, rel))) {
      if (notes.more) return;
      const at = `${rel}/${d.name}`;
      if (d.isSymbolicLink()) notes.linked = true;
      else if (d.isDirectory()) await walk(at, each);
      else if (d.isFile()) {
        if (++seen > MAX_NOTES) notes.more = true;
        else each(at);
      }
    }
  };
  if (!(await isOwnFolder('knowledge'))) return notes;
  if (await isOwnFolder(HUMAN_NOTES)) await walk(HUMAN_NOTES, (f) => notes.human.push(f));
  if (await isOwnFolder(AGENT_NOTES)) await walk(AGENT_NOTES, () => (notes.agent += 1));
  notes.human.sort();
  return notes;
}

const AT_ROOT: Record<string, FoundTool['kind']> = {
  '.mcp.json': 'mcp',
  'rokit.toml': 'tool-list',
  'aftman.toml': 'tool-list',
  'foreman.toml': 'tool-list',
  'wally.toml': 'tool-list',
};
const DEEPER: Record<string, FoundTool['kind']> = {
  '.claude/settings.json': 'agent-settings',
  '.claude/settings.local.json': 'agent-settings',
  '.codex/config.toml': 'agent-settings',
  '.gemini/settings.json': 'agent-settings',
  '.cursor/mcp.json': 'mcp',
  '.vscode/mcp.json': 'mcp',
  '.vscode/tasks.json': 'script',
};
/** Folders a game keeps programs and scripts of its own in. */
const TOOL_DIRS = ['tools', 'bin', 'scripts', '.lune', 'lune', '.githooks', '.husky'];
const PROGRAM = /^(rojo|selene|stylua|luau-lsp|luau|lune|blink|wally|rokit)$|\.(exe|com|msi|dll|scr)$/i;
const SCRIPT = /\.(bat|cmd|ps1|psm1|sh|vbs|py|js|mjs|cjs|ts|lua|luau)$/i;

/** By name alone: none is opened. */
async function findTools(dir: string): Promise<FoundTool[]> {
  const tools: FoundTool[] = [];
  const add = (file: string, kind: FoundTool['kind']) => tools.push({ file, kind, trusted: false });
  for (const d of await list(dir)) {
    const kind = AT_ROOT[d.name.toLowerCase()];
    if (kind) add(d.name, kind);
    else if (!d.isDirectory() && PROGRAM.test(d.name)) add(d.name, 'program');
    else if (!d.isDirectory() && /\.(bat|cmd|ps1|sh|vbs)$/i.test(d.name)) add(d.name, 'script');
  }
  for (const [file, kind] of Object.entries(DEEPER))
    if (await lstat(path.join(dir, file)).catch(() => null)) add(file, kind);
  for (const at of TOOL_DIRS)
    for (const d of await list(path.join(dir, at))) {
      if (tools.length >= MAX_TOOLS) return tools;
      if (d.isDirectory()) continue;
      if (PROGRAM.test(d.name)) add(`${at}/${d.name}`, 'program');
      else if (SCRIPT.test(d.name) || at === '.githooks' || at === '.husky') add(`${at}/${d.name}`, 'script');
    }
  return tools;
}

const real = (p: string) => realpath(p).catch(() => path.resolve(p));

/** The repository and the refs both apps keep in it. Asks for names only: no hook, filter or fetch comes into it. */
async function findGit(dir: string, git: RunGit): Promise<FoundGit> {
  const ask = (args: string[]) =>
    git(['-c', 'core.fsmonitor=false', ...args], {
      cwd: dir,
      timeout: 15_000,
      env: {
        ...process.env,
        GIT_OPTIONAL_LOCKS: '0',
        GIT_NO_LAZY_FETCH: '1',
        GIT_TERMINAL_PROMPT: '0',
      },
    });
  const top = await ask(['rev-parse', '--show-toplevel']);
  if (top.error) {
    if (/not a git repository/i.test(top.stderr)) return { state: 'none' };
    const why =
      top.error.code === 'ENOENT'
        ? "Git isn't installed or isn't on PATH."
        : /dubious ownership/i.test(top.stderr)
          ? 'Another user of this computer owns that folder, so git will not read it.'
          : "Git can't read that folder.";
    return { state: 'unreadable', why };
  }
  const refs = await ask(['for-each-ref', '--format=%(refname)', 'refs/weldbox', 'refs/nightport']);
  if (refs.error) return { state: 'unreadable', why: "Git can't list the checkpoints." };
  const names = refs.stdout.split(/\r?\n/).filter(Boolean);
  const count = (re: RegExp) => names.filter((n) => re.test(n)).length;
  const checkpoints = count(/^refs\/weldbox\/checkpoints\//);
  const saves = count(/^refs\/(weldbox\/saves|nightport\/saved)\//);
  const turns = count(/^refs\/(weldbox|nightport)\/turns\//);
  const [a, b] = await Promise.all([real(top.stdout.trim()), real(dir)]);
  return {
    state: 'found',
    top: a,
    own: path.relative(a, b) === '',
    checkpoints,
    saves,
    turns,
    other: names.length - checkpoints - saves - turns,
  };
}

/** Reads a folder as a Roblox project. Never throws for what is in it: what is wrong comes back in words. */
export async function readRobloxProject(at: string, git: RunGit = runGit): Promise<RobloxProject> {
  const dir = await real(at);
  const out: RobloxProject = {
    dir,
    supported: false,
    unsupported: null,
    name: path.basename(dir),
    identity: { state: 'none' },
    places: [],
    universeId: null,
    unreadPlaces: [],
    notes: { human: [], agent: 0, more: false, linked: false },
    git: { state: 'none' },
    tools: [],
    projectSha: null,
    markerSha: null,
  };
  const not = (why: UnsupportedWhy, text: string): RobloxProject => ({
    ...out,
    unsupported: { why, text },
  });
  const st = path.isAbsolute(at) ? await lstat(dir).catch(() => null) : null;
  if (!st?.isDirectory()) return not('no-folder', "That folder isn't there, or it can't be opened.");
  const file = readOwn(dir, PROJECT_FILE);
  if (file.state === 'refused') return not('unreadable', `${PROJECT_FILE} can't be used. ${file.why}`);
  if (file.state === 'missing') {
    const names = (await list(dir)).filter((d) => !d.isDirectory()).map((d) => d.name);
    const other = names.filter((n) => /\.project\.jsonc?$/i.test(n));
    if (other.length)
      return not('other-project', `Nightport reads ${PROJECT_FILE}, and this folder has only ${other.join(', ')}.`);
    if (names.some((n) => /\.rbxlx?$/i.test(n)))
      return not('place-file', 'This folder has a place file and no Rojo project. Nightport works with Rojo projects.');
    return not('no-project', `This folder has no ${PROJECT_FILE}, so it isn't a Rojo project.`);
  }
  out.projectSha = sha256(file.bytes);
  const project = parse(file.bytes);
  if (!project)
    return not(
      'unreadable',
      `${PROJECT_FILE} isn't plain JSON, so Nightport can't read it. Comments aren't read either.`,
    );
  if (typeof project.name === 'string' && project.name.trim()) out.name = project.name.trim().slice(0, 100);
  if (fields(project.tree)?.$className !== 'DataModel')
    return not('not-a-game', 'This Rojo project makes a model or a plugin, not a game.');
  const marker = findMarker(dir, project);
  const [notes, repo, tools] = await Promise.all([findNotes(dir), findGit(dir, git), findTools(dir)]);
  return {
    ...out,
    supported: true,
    identity: marker.identity,
    markerSha: marker.sha,
    ...findPlaces(project, marker.place),
    notes,
    git: repo,
    tools,
  };
}

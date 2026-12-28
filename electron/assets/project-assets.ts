// The models, pictures and sounds in the projects' own assets folders, for the project page and Assets: found
// off the window's thread. No Electron imports.
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { VIDEOS, MEDIA_MIME, extOf } from '../shared/file-kinds';
import type { ProjectAssetEntry } from '../shared/types';
import { SharedRun } from '../store/shared-run';

/** Shown at most, over all projects asked for. */
const MAX_ASSETS = 400;
// Shared scans often include hundreds of texture maps. Search a wider slice here.
const SHARED_LIMIT = 5000;
/** How deep they are looked for, and in how many folders: a Unity-style tree has thousands with few of them. */
const MAX_DEPTH = 5;
export const MAX_ASSET_FOLDERS = 2000;
/** Files looked at side by side: a few, or every other file the app reads would wait behind them. */
const AT_ONCE = 8;

/** A card's picture or sound is drawn from memory: bigger ones than this only show their kind. */
const THUMB_MAX_BYTES = 4 * 1024 * 1024;
const MODEL_MAX_BYTES = 24 * 1024 * 1024;

interface Root {
  id: number;
  name: string;
  path: string;
}

function kindOf(ext: string): ProjectAssetEntry['kind'] | null {
  if (VIDEOS.has(ext)) return 'video';
  if (['.glb', '.gltf', '.fbx', '.obj'].includes(ext)) return '3d';
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext)) return 'image';
  if (['.wav', '.mp3', '.ogg'].includes(ext)) return 'audio';
  return null;
}

/** The paths of a project's media files, folder by folder, bounded. */
async function mediaFiles(root: string, limit: number): Promise<string[]> {
  const found: string[] = [];
  let folders = 0;
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || found.length >= limit || ++folders > MAX_ASSET_FOLDERS) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (found.length >= limit) return;
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) await walk(abs, depth + 1);
      else if (e.isFile() && kindOf(path.extname(e.name).toLowerCase())) found.push(abs);
    }
  };
  await walk(path.join(root, 'assets'), 0);
  return found;
}

async function look(p: Root): Promise<ProjectAssetEntry[]> {
  const entry = async (abs: string): Promise<ProjectAssetEntry | null> => {
    const st = await stat(abs).catch(() => null);
    if (!st) return null;
    const ext = path.extname(abs).toLowerCase();
    const rel = path.relative(p.path, abs).replaceAll('\\', '/');
    return {
      id: `${p.id}:${rel}`,
      projectId: p.id,
      projectName: p.name,
      name: path.basename(abs),
      relPath: rel,
      absPath: abs,
      kind: kindOf(ext)!,
      ext,
      bytes: st.size,
      mtimeMs: st.mtimeMs,
      source: rel.startsWith('assets/generated/') ? 'generated' : rel.startsWith('assets/vault/') ? 'vault' : 'project',
    };
  };
  const files = await mediaFiles(p.path, p.id === 0 ? SHARED_LIMIT : MAX_ASSETS);
  const out: ProjectAssetEntry[] = [];
  for (let i = 0; i < files.length; i += AT_ONCE)
    for (const e of await Promise.all(files.slice(i, i + AT_ONCE).map(entry))) if (e) out.push(e);
  return out;
}

export class ProjectAssets {
  /** Never an older answer: a page asks when a turn ends, and what that turn left must be in it. */
  private readonly lists = new SharedRun<ProjectAssetEntry[]>();

  /** Newest first; the projects are gone through in this order until there are enough. */
  async list(projects: Root[]): Promise<ProjectAssetEntry[]> {
    const limit = projects.length === 1 && projects[0]?.id === 0 ? SHARED_LIMIT : MAX_ASSETS;
    const out: ProjectAssetEntry[] = [];
    for (const p of projects) {
      if (out.length >= limit) break;
      const own = await this.lists.get(`${p.id}\n${p.name}\n${p.path}`, () => look(p));
      out.push(...own.slice(0, limit - out.length));
    }
    return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }
}

/**
 * A card's picture, sound or .glb model as a data URL: only those, only under that project's assets folder (no
 * link or .. leads out of it), and only a small one. Anything else: null.
 */
export async function projectMedia(root: string, relPath: string): Promise<string | null> {
  const mime = MEDIA_MIME[extOf(relPath)];
  if (!mime) return null;
  try {
    const assets = await realpath(path.join(root, 'assets'));
    const abs = await realpath(path.resolve(root, relPath));
    // Windows paths compare without case; a link out of the assets folder resolves outside it.
    const fold = (x: string) => (process.platform === 'win32' ? x.toLowerCase() : x);
    if (!fold(abs).startsWith(fold(assets) + path.sep)) return null;
    const st = await stat(abs);
    const max = mime === 'model/gltf-binary' ? MODEL_MAX_BYTES : THUMB_MAX_BYTES;
    if (!st.isFile() || st.size > max) return null;
    return `data:${mime};base64,${(await readFile(abs)).toString('base64')}`;
  } catch {
    return null;
  }
}

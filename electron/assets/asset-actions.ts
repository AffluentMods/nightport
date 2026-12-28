// What the details beside an asset can do with it: say which of the project's files name it, and copy it
// into another project with its licence line. No Electron imports.
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, link, lstat, readdir, rm } from 'node:fs/promises';
import { constants, createReadStream, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { extOf, VIDEOS, MEDIA_MIME } from '../shared/file-kinds';
import type { AssetUses } from '../shared/types';
import { UserError } from '../store/repo';
import { appendProvenanceRow, provenanceFile } from './vault';

/** Files named at most; the rest are only counted. */
const SHOWN = 5;
const MODELS = ['.glb', '.gltf', '.fbx', '.obj'];

/** Windows paths compare without case. */
const fold = (x: string) => (process.platform === 'win32' ? x.toLowerCase() : x);
const inside = (root: string, abs: string) => fold(abs).startsWith(fold(root) + path.sep);

/** A project's own asset on this PC: a model, picture or sound really inside its assets folder, or an error. */
export function assetFile(root: string, relPath: string): string {
  const gone = new UserError("That file isn't in the project's assets folder anymore.");
  const ext = path.extname(relPath).toLowerCase();
  // A card draws no .svg, but it is listed, so it can be copied and shown in its folder like the rest.
  if (!MEDIA_MIME[extOf(relPath)] && ext !== '.svg' && !VIDEOS.has(ext) && !MODELS.includes(ext)) throw gone;
  try {
    const assets = realpathSync(path.join(root, 'assets'));
    const abs = realpathSync(path.resolve(root, relPath));
    if (inside(assets, abs) && statSync(abs).isFile()) return abs;
  } catch {
    // Said below.
  }
  throw gone;
}

/**
 * The project's files that name this one, from git's own search (so nothing ignored is read). Its own
 * notes about assets don't count as a use. `known` is false in a folder without git.
 */
export async function assetUses(
  root: string,
  relPath: string,
  git: (cwd: string, args: string[]) => Promise<string>,
): Promise<AssetUses> {
  const name = path.basename(assetFile(root, relPath));
  if (!existsSync(path.join(root, '.git'))) return { known: false, files: [], more: 0 };
  const said = await git(root, [
    'grep',
    '--files-with-matches',
    '--untracked',
    '--fixed-strings',
    '--null',
    '-I',
    '-e',
    name,
    '--',
    '.',
    ':(exclude)assets/provenance.md',
  ]);
  const files = said.split('\0').filter(Boolean);
  return { known: true, files: files.slice(0, SHOWN), more: Math.max(0, files.length - SHOWN) };
}

/** What the source project's provenance.md says about a file: its last line there. */
function provenanceOf(
  root: string,
  relPath: string,
): { license: string; attribution: string; triangles: number } | null {
  let text: string;
  try {
    text = readFileSync(path.join(root, 'assets', 'provenance.md'), 'utf8');
  } catch {
    return null;
  }
  const line = text
    .split(/\r?\n/)
    .filter((l) => l.startsWith('|') && l.includes(`\`${relPath}\``))
    .at(-1);
  // | date | name | source | licence | attribution | triangles | hash | path |
  const cells = line?.split('|').map((c) => c.trim());
  if (!cells || cells.length < 9) return null;
  return { license: cells[4]!, attribution: cells[5]!, triangles: Number(cells[6]) || 0 };
}

/** A copy that is still being made: a dot file, so no list shows it as finished. */
const PART = /^\.np-copy-[0-9a-f-]+\.part$/;
const PART_KEPT_MS = 24 * 60 * 60 * 1000;

/** Puts a whole file under `dest`, or throws EEXIST. Quitting halfway leaves no broken file under that name. */
async function place(src: string, dest: string): Promise<void> {
  const dir = path.dirname(dest);
  // What an earlier quit left.
  for (const name of await readdir(dir)) {
    if (!PART.test(name)) continue;
    const old = await lstat(path.join(dir, name)).catch(() => null);
    if (old && Date.now() - old.ctimeMs > PART_KEPT_MS) await rm(path.join(dir, name), { force: true });
  }
  const part = path.join(dir, `.np-copy-${randomUUID()}.part`);
  try {
    await copyFile(src, part, constants.COPYFILE_EXCL);
    try {
      await link(part, dest);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw e;
      // A drive without hard links (exFAT).
      await copyFile(part, dest, constants.COPYFILE_EXCL);
    }
  } finally {
    await rm(part, { force: true }).catch(() => undefined);
  }
}

/**
 * Copies an asset to the same place in another project. Nothing there is written over. `denied`: my read rules keep
 * that file from the chats, so it isn't put where other rules hold.
 */
export async function copyAssetTo(
  from: { name: string; path: string },
  relPath: string,
  to: { path: string },
  denied: (abs: string) => boolean = () => false,
): Promise<{ relPath: string }> {
  const src = assetFile(from.path, relPath);
  if (denied(src) || denied(path.resolve(from.path, relPath)))
    throw new UserError('Your read rules keep that file from your chats, so it was not copied.');
  if (!existsSync(to.path)) throw new UserError('That project folder is not on this PC anymore.');
  const root = realpathSync(to.path);
  const rel = path.relative(realpathSync(from.path), src);
  // An assets folder that is itself a link has its files outside the project: they go straight into assets.
  const dir = path.join(root, rel.startsWith('..') || path.isAbsolute(rel) ? 'assets' : path.dirname(rel));
  // Checked before anything is made: the nearest folder that is there must be the project's own.
  // So must the one its notes go in, which can be another.
  for (const wanted of [dir, path.dirname(provenanceFile(root))]) {
    let near = wanted;
    while (!existsSync(near)) near = path.dirname(near);
    const real = realpathSync(near);
    if (fold(real) !== fold(root) && !inside(root, real))
      throw new UserError("That project's assets folder is a link to another place, so nothing was copied.");
  }
  mkdirSync(dir, { recursive: true });
  // Videos and scans can be much larger than the renderer's memory budget.
  async function digest(file: string) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
  }
  const { name, ext } = path.parse(src);
  const size = statSync(src).size;
  const sha = await digest(src);
  let dest = '';
  for (let i = 0; i < 1000; i++) {
    const candidate = path.join(dir, i === 0 ? path.basename(src) : name + '-' + i + ext);
    // On Windows COPYFILE_EXCL alone may follow a dangling file link.
    const current = await lstat(candidate).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
      return null;
    });
    if (current) {
      if (current.isFile() && current.size === size && (await digest(candidate)) === sha) {
        dest = candidate;
        break;
      }
      continue;
    }
    try {
      await place(src, candidate);
      dest = candidate;
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  if (!dest) throw new UserError('Could not find a free file name.');
  const destRel = path.relative(root, dest).replaceAll('\\', '/');
  const known = provenanceOf(from.path, relPath);
  appendProvenanceRow({
    gameRepoPath: root,
    assetName: path.basename(src),
    sourceLabel: `Copied from ${from.name}`,
    license: known?.license ?? 'Not recorded',
    attribution: known?.attribution ?? 'Not recorded',
    triangles: known?.triangles ?? 0,
    sha256: sha,
    destRelPath: destRel,
  });
  return { relPath: destRel };
}

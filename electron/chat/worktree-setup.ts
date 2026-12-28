// Safe declarative worktree dependency sharing (nightport.json or .nightport/worktree.json).
// Links shared read-only/cached dependency directories (like node_modules) via Windows junctions
// or POSIX directory symlinks and copies safe non-secret templates, never running arbitrary shell
// scripts from a repository and always unlinking junctions safely before worktree removal.
import { copyFile, lstat, mkdir, readdir, readFile, realpath, rmdir, symlink, unlink } from 'node:fs/promises';
import path from 'node:path';
import { isPhoneSecretPath } from '../link/phone-safe';
import { insideFolder } from './inside';

export interface WorktreeConfig {
  /** Project-relative dependency directory paths to link from the main repo into each new worktree. */
  shareDirs: string[];
  /** Project-relative non-secret files to copy into each new worktree (e.g. .env.example). */
  copyFiles: string[];
}

export interface WorktreeSetupResult {
  linkedDirs: string[];
  copiedFiles: string[];
  skipped: string[];
  /** Why a folder that is there wasn't linked, for me to read. */
  refused?: string;
}

const MAX_ITEMS = 24;
const SAFE_REL = /^[A-Za-z0-9._/-]{1,200}$/;
const EXTRA_SECRET_FILE =
  /(^|[\\/])(\.npmrc|\.yarnrc(\.yml)?|\.pypirc|\.netrc|credentials(\.[^\\/]+)?|secrets?(\.[^\\/]+)?|service[-_]?account[^\\/]*\.json)$/i;

/**
 * Only well-known dependency/build directories that do not store user credentials may be linked
 * automatically by a repo config. Credential-bearing dirs (.cargo, .gradle, .cache, .aws, .ssh)
 * and arbitrary writable source directories (like `src`) are never auto-linked.
 */
const ALLOWED_SHARE_DIR_NAMES = new Set([
  'node_modules',
  '.venv',
  'venv',
  '.dart_tool',
  'pods',
  'target',
  '.turbo',
  '.parcel-cache',
  'bower_components',
]);

/** Validates a relative path from worktree config: no traversal, no .git, no absolute path. */
export function isSafeWorktreeRel(rel: string): boolean {
  const norm = rel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!norm || !SAFE_REL.test(norm)) return false;
  if (path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) return false;
  const parts = norm.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..' || p === '.git')) return false;
  return true;
}

/** True when a file or directory path may hold credentials/secrets and must never be shared or copied. */
export function isSecretWorktreeFile(rel: string): boolean {
  const norm = rel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!norm) return true;
  return isPhoneSecretPath(norm) || EXTRA_SECRET_FILE.test(norm);
}

/** True when `rel` is an approved dependency/cache directory safe to link automatically. */
export function isAllowedShareDir(rel: string): boolean {
  if (!isSafeWorktreeRel(rel) || isSecretWorktreeFile(rel)) return false;
  const norm = rel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const parts = norm.split('/');
  const leaf = parts[parts.length - 1]!.toLowerCase();
  return ALLOWED_SHARE_DIR_NAMES.has(leaf);
}

/** Reads optional `nightport.json` or `.nightport/worktree.json` from a project root. */
export async function readWorktreeConfig(projectRoot: string): Promise<WorktreeConfig | null> {
  const candidates = [path.join(projectRoot, 'nightport.json'), path.join(projectRoot, '.nightport', 'worktree.json')];
  for (const file of candidates) {
    try {
      const raw = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
      const block =
        file.endsWith('nightport.json') && raw && typeof raw.worktree === 'object' && raw.worktree !== null
          ? (raw.worktree as Record<string, unknown>)
          : raw;
      if (!block || typeof block !== 'object') continue;
      const shareDirs = Array.isArray(block.shareDirs)
        ? block.shareDirs.filter((x): x is string => typeof x === 'string').slice(0, MAX_ITEMS)
        : [];
      const copyFiles = Array.isArray(block.copyFiles)
        ? block.copyFiles.filter((x): x is string => typeof x === 'string').slice(0, MAX_ITEMS)
        : [];
      return { shareDirs, copyFiles };
    } catch {
      // File missing or unreadable: try next candidate.
    }
  }
  return null;
}

async function exists(p: string): Promise<boolean> {
  try {
    await lstat(p);
    return true;
  } catch {
    return false;
  }
}

/** Code and its papers: a package's `credentials.js` is a program, not somebody's sign-in. */
const CODE_FILE =
  /\.(?:[cm]?[jt]sx?|map|py[ci]?|dart|rs|d|h|c|cc|cpp|css|scss|html?|md|mdx|wasm|node|flow|vue|svelte)$/i;

/** Whether something inside a dependency folder may hold a key or a sign-in, by its name. */
export function mayHoldSecret(name: string, isDir: boolean): boolean {
  if (isDir) return isPhoneSecretPath(name);
  return isSecretWorktreeFile(name) && !CODE_FILE.test(name);
}

/**
 * Walks a candidate shared directory to verify it contains no nested secret/credential files and
 * no nested symlinks/junctions escaping `realSrc` itself (or targeting secret files). Fails closed
 * on unreadable entries or excess depth. What is wrong with it, or null.
 */
async function unsafeInside(realSrc: string, dir: string, depth = 0): Promise<string | null> {
  const at = (p: string) => path.relative(realSrc, p).replace(/\\/g, '/');
  if (depth > 24) return `its folders go too deep to check (${at(dir)})`;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return `a folder in it can't be read (${at(dir)})`;
  }
  for (const entry of entries) {
    const child = path.join(dir, entry.name);
    if (mayHoldSecret(entry.name, entry.isDirectory())) return `it has something that may hold a key (${at(child)})`;
    if (entry.isSymbolicLink()) {
      // Where it goes is walked on its own when it's in here; anywhere else it would open that to the copy.
      const target = await realpath(child).catch(() => null);
      if (!target || !insideFolder(realSrc, target) || target === realSrc)
        return `a link in it goes outside the folder (${at(child)})`;
      continue;
    }
    if (entry.isDirectory()) {
      const wrong = await unsafeInside(realSrc, child, depth + 1);
      if (wrong) return wrong;
    }
  }
  return null;
}

/**
 * Applies declarative worktree sharing/copying from `projectRoot` into `worktreeDir`.
 * Writable directory links (`shareDirs`) are skipped unless `opts.allowShareDirs` is explicitly true
 * (after the user approves sharing a writable directory from the main checkout).
 */
export async function applyWorktreeSetup(
  projectRoot: string,
  worktreeDir: string,
  override?: Partial<WorktreeConfig>,
  opts: { allowShareDirs?: boolean } = {},
): Promise<WorktreeSetupResult> {
  const result: WorktreeSetupResult = { linkedDirs: [], copiedFiles: [], skipped: [] };
  const fileConfig = override ? null : await readWorktreeConfig(projectRoot);
  const config: WorktreeConfig = {
    shareDirs: override?.shareDirs ?? fileConfig?.shareDirs ?? [],
    copyFiles: override?.copyFiles ?? fileConfig?.copyFiles ?? [],
  };
  if (config.shareDirs.length === 0 && config.copyFiles.length === 0) return result;

  const realRoot = await realpath(projectRoot).catch(() => path.resolve(projectRoot));
  const realWt = await realpath(worktreeDir).catch(() => path.resolve(worktreeDir));

  for (const rawRel of config.shareDirs.slice(0, MAX_ITEMS)) {
    const rel = rawRel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!opts.allowShareDirs || !isAllowedShareDir(rel)) {
      result.skipped.push(rawRel);
      continue;
    }
    const src = path.resolve(realRoot, rel);
    const dst = path.resolve(realWt, rel);
    if (!insideFolder(realRoot, src) || !insideFolder(realWt, dst)) {
      result.skipped.push(rel);
      continue;
    }
    try {
      const st = await lstat(src);
      if (!st.isDirectory() || st.isSymbolicLink()) {
        result.skipped.push(rel);
        continue;
      }
      const realSrc = await realpath(src);
      if (!insideFolder(realRoot, realSrc)) {
        result.skipped.push(rel);
        continue;
      }
      // Refuse if any nested secret/credential file or symlink/junction escaping realSrc exists inside the dir.
      const wrong = await unsafeInside(realSrc, realSrc);
      if (wrong) {
        result.skipped.push(rel);
        result.refused ??= `${rel}: ${wrong}`;
        continue;
      }
      if (await exists(dst)) {
        result.skipped.push(rel);
        continue;
      }
      await mkdir(path.dirname(dst), { recursive: true });
      await symlink(realSrc, dst, process.platform === 'win32' ? 'junction' : 'dir');
      result.linkedDirs.push(rel);
    } catch {
      result.skipped.push(rel);
    }
  }

  for (const rawRel of config.copyFiles.slice(0, MAX_ITEMS)) {
    const rel = rawRel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!isSafeWorktreeRel(rel) || isSecretWorktreeFile(rel)) {
      result.skipped.push(rawRel);
      continue;
    }
    const src = path.resolve(realRoot, rel);
    const dst = path.resolve(realWt, rel);
    if (!insideFolder(realRoot, src) || !insideFolder(realWt, dst)) {
      result.skipped.push(rel);
      continue;
    }
    try {
      const st = await lstat(src);
      if (!st.isFile() || st.isSymbolicLink()) {
        result.skipped.push(rel);
        continue;
      }
      const realSrc = await realpath(src);
      if (!insideFolder(realRoot, realSrc)) {
        result.skipped.push(rel);
        continue;
      }
      if (await exists(dst)) {
        result.skipped.push(rel);
        continue;
      }
      await mkdir(path.dirname(dst), { recursive: true });
      await copyFile(realSrc, dst);
      result.copiedFiles.push(rel);
    } catch {
      result.skipped.push(rel);
    }
  }

  return result;
}

/**
 * Unlinks any symlink/junction entries created by `applyWorktreeSetup` before removing a worktree,
 * so recursive cleanup can never follow a junction into the main repository's shared directory.
 */
export async function unlinkWorktreeSharedDirs(projectRoot: string, worktreeDir: string): Promise<void> {
  const cfg = await readWorktreeConfig(projectRoot);
  const candidates = new Set<string>(['node_modules', ...(cfg?.shareDirs ?? [])]);
  const realWt = await realpath(worktreeDir).catch(() => path.resolve(worktreeDir));
  for (const rawRel of candidates) {
    const rel = rawRel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!isAllowedShareDir(rel)) continue;
    const dst = path.resolve(realWt, rel);
    const parent = path.dirname(dst);
    // Check the parent directory (not dst itself, whose realpath resolves to the linked target outside realWt).
    if (parent !== realWt && !insideFolder(realWt, parent)) continue;
    try {
      const st = await lstat(dst);
      if (!st.isSymbolicLink()) continue;
      if (process.platform === 'win32') {
        await rmdir(dst).catch(() => unlink(dst));
      } else {
        await unlink(dst);
      }
    } catch {
      // Already removed or absent.
    }
  }
}

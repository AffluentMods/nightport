// Path containment, relative path normalization, asset classification, and sensitive-file
// refusal rules for the Google Drive cold asset archive adapter.
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { type AssetKind, DriveArchiveError, SHA256_RE } from './types';

/** Windows reserved device basenames that cannot safely be restored on Windows. */
const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

/** Secret, key, credential, or live database filenames that must never be archived to Drive. */
const REFUSED_BASENAME_PATTERNS: readonly { re: RegExp; why: string }[] = [
  { re: /^\.env(\..+)?$/i, why: 'environment secret file' },
  { re: /\.(pem|key|p12|pfx|jks|keystore|kdbx)$/i, why: 'private key or keystore file' },
  { re: /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i, why: 'SSH key file' },
  { re: /^(credentials|service[-_]?account.*|secrets?)\.json$/i, why: 'credential JSON file' },
  { re: /^\.npmrc$|^\.pypirc$|^\.netrc$/i, why: 'package or network credential file' },
  { re: /^switchboard\.db(-(wal|shm|journal))?$/i, why: 'live Nightport database file' },
  { re: /\.(sqlite|sqlite3|db)-(wal|shm|journal)$/i, why: 'active database journal or WAL file' },
];

/** Sensitive directory segments that must never be archived as cold assets. */
const REFUSED_DIR_SEGMENTS = new Set(['.git', '.ssh', '.gnupg', '.aws', '.azure', '.kube', 'node_modules']);

/** OS root / system directory names that must never be selected as Drive or restore roots. */
const SYSTEM_TOP_DIRS_WIN = new Set(['windows', 'program files', 'program files (x86)', 'programdata', 'system32']);
const SYSTEM_TOP_DIRS_POSIX = new Set(['etc', 'usr', 'bin', 'sbin', 'var', 'sys', 'proc', 'dev', 'boot', 'system']);

/** Case-fold paths on Windows for containment checks. */
export function foldPath(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

/** True when `candidate` is strictly inside `root` (never equal to `root`). */
export function isStrictlyInside(root: string, candidate: string): boolean {
  const normRoot = foldPath(path.resolve(root)).replace(/[\\/]+$/, '');
  const normCand = foldPath(path.resolve(candidate));
  return normCand.startsWith(`${normRoot}${path.sep}`);
}

/** Resolves realpath for an existing path, or realpath of its deepest existing ancestor + remainder. */
export function resolveRealOrAncestor(target: string): string {
  const resolved = path.resolve(target);
  try {
    return realpathSync(resolved);
  } catch {
    const parts: string[] = [];
    let current = resolved;
    while (true) {
      const parent = path.dirname(current);
      if (parent === current) return resolved;
      parts.unshift(path.basename(current));
      current = parent;
      if (existsSync(current)) {
        try {
          return path.join(realpathSync(current), ...parts);
        } catch {
          return resolved;
        }
      }
    }
  }
}

/** True when two paths are equal or one contains the other. */
export function pathsOverlap(a: string, b: string): boolean {
  const realA = foldPath(resolveRealOrAncestor(a)).replace(/[\\/]+$/, '');
  const realB = foldPath(resolveRealOrAncestor(b)).replace(/[\\/]+$/, '');
  if (realA === realB) return true;
  return realA.startsWith(`${realB}${path.sep}`) || realB.startsWith(`${realA}${path.sep}`);
}

/** Rejects device paths, null bytes, and Windows NTFS alternate data streams. */
export function assertPlainOsPath(rawPath: string, label: string): string {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    throw new DriveArchiveError('unsafe_path', `${label} must be a non-empty path.`);
  }
  if (rawPath.includes('\0') || /[\r\n]/.test(rawPath)) {
    throw new DriveArchiveError('unsafe_path', `${label} contains control characters.`);
  }
  if (/^[\\/]{2}[?.][\\/]/.test(rawPath)) {
    throw new DriveArchiveError('unsafe_path', `${label} cannot be a Windows device path.`);
  }
  if (!path.isAbsolute(rawPath)) {
    throw new DriveArchiveError('unsafe_path', `${label} must be an absolute path.`);
  }
  const resolved = path.resolve(rawPath);
  const root = path.parse(resolved).root;
  if (process.platform === 'win32' && resolved.slice(root.length).includes(':')) {
    throw new DriveArchiveError('unsafe_path', `${label} cannot contain an NTFS alternate data stream.`);
  }
  if (resolved === root || resolved.replace(/[\\/]+$/, '') === root.replace(/[\\/]+$/, '')) {
    throw new DriveArchiveError('unsafe_path', `${label} cannot be a filesystem root.`);
  }
  const firstSegment = resolved
    .slice(root.length)
    .split(/[\\/]+/)
    .find(Boolean)
    ?.toLowerCase();
  if (firstSegment) {
    const blocked = process.platform === 'win32' ? SYSTEM_TOP_DIRS_WIN : SYSTEM_TOP_DIRS_POSIX;
    if (blocked.has(firstSegment)) {
      throw new DriveArchiveError('unsafe_path', `${label} cannot target an operating system directory.`);
    }
  }
  return resolved;
}

/** Validates a user-selected directory (must exist unless allowMissing is true, must not be a symlink or protected dir). */
export function validateSelectedDirectory(
  rawPath: string,
  label: string,
  options: {
    allowMissing?: boolean;
    protectedDirs?: readonly string[];
  } = {},
): string {
  const resolved = assertPlainOsPath(rawPath, label);

  if (existsSync(resolved)) {
    const st = lstatSync(resolved);
    if (st.isSymbolicLink()) {
      throw new DriveArchiveError('unsafe_path', `${label} cannot be a symbolic link.`);
    }
    if (!st.isDirectory()) {
      throw new DriveArchiveError('unsafe_path', `${label} must be a directory.`);
    }
  } else if (!options.allowMissing) {
    throw new DriveArchiveError('unsafe_path', `${label} does not exist.`);
  } else {
    const parent = path.dirname(resolved);
    if (!existsSync(parent)) {
      throw new DriveArchiveError('unsafe_path', `Parent directory of ${label} does not exist.`);
    }
    const pst = lstatSync(parent);
    if (pst.isSymbolicLink() || !pst.isDirectory()) {
      throw new DriveArchiveError('unsafe_path', `Parent of ${label} must be a real directory.`);
    }
  }

  const real = resolveRealOrAncestor(resolved);
  for (const liveDir of options.protectedDirs ?? []) {
    if (pathsOverlap(real, liveDir)) {
      throw new DriveArchiveError(
        'unsafe_path',
        `${label} overlaps a protected live data or backup directory and was refused.`,
      );
    }
  }
  return real;
}

/** Normalizes and validates a POSIX relative path stored in a manifest. */
export function normalizeRelPath(input: string): string {
  if (typeof input !== 'string' || input.length === 0) {
    throw new DriveArchiveError('manifest_invalid', 'Relative path must be non-empty.');
  }
  if (input.includes('\0') || /[\x00-\x1f\x7f]/.test(input)) {
    throw new DriveArchiveError('manifest_invalid', 'Relative path contains control characters.');
  }
  if (input.startsWith('/') || input.startsWith('\\') || /^[a-zA-Z]:/.test(input)) {
    throw new DriveArchiveError('manifest_invalid', `Relative path must not be absolute: ${input}`);
  }
  if (input.includes(':')) {
    throw new DriveArchiveError('manifest_invalid', `Relative path must not contain colons: ${input}`);
  }
  const posix = input.replaceAll('\\', '/');
  const segments = posix.split('/');
  if (segments.length === 0) {
    throw new DriveArchiveError('manifest_invalid', 'Relative path has no segments.');
  }
  for (const seg of segments) {
    if (seg.length === 0 || seg === '.' || seg === '..') {
      throw new DriveArchiveError('manifest_invalid', `Relative path contains unsafe segment: ${input}`);
    }
    if (/[. ]$/.test(seg)) {
      throw new DriveArchiveError('manifest_invalid', `Relative path segment cannot end with dot or space: ${input}`);
    }
    if (WIN_RESERVED.test(seg)) {
      throw new DriveArchiveError('manifest_invalid', `Relative path uses a reserved Windows device name: ${input}`);
    }
    if (/[<>|"?*]/.test(seg)) {
      throw new DriveArchiveError('manifest_invalid', `Relative path contains unsafe punctuation: ${input}`);
    }
  }
  return segments.join('/');
}

/** Returns a reason string if a relative path refers to a secret, key, or live database file; null if safe. */
export function refusedArchiveRelPath(relPath: string): string | null {
  const normalized = normalizeRelPath(relPath);
  const segments = normalized.split('/');
  for (let i = 0; i < segments.length - 1; i++) {
    const dir = segments[i]!.toLowerCase();
    if (REFUSED_DIR_SEGMENTS.has(dir)) {
      return `directory "${segments[i]}" is excluded from cold asset archives`;
    }
  }
  const base = segments[segments.length - 1]!;
  for (const rule of REFUSED_BASENAME_PATTERNS) {
    if (rule.re.test(base)) {
      return `${rule.why} ("${base}") cannot be archived to Drive`;
    }
  }
  return null;
}

/** Content-addressed relative path for a SHA-256 blob inside the archive root. */
export function blobRelPathFor(sha256: string): string {
  if (!SHA256_RE.test(sha256)) {
    throw new DriveArchiveError('manifest_invalid', 'Invalid SHA-256 digest for blob path.');
  }
  return `blobs/${sha256.slice(0, 2)}/${sha256}`;
}

/** Classifies a cold asset file by extension or filename. */
export function classifyAssetKind(relPath: string): AssetKind {
  const base = path.posix.basename(relPath).toLowerCase();
  if (base === 'provenance.md' || base === 'register.json') return 'provenance';
  const ext = path.posix.extname(base);
  if (['.glb', '.gltf', '.fbx', '.obj', '.blend', '.usd', '.usdz', '.stl', '.dae'].includes(ext)) return '3d';
  if (['.png', '.jpg', '.jpeg', '.webp', '.tga', '.exr', '.hdr', '.psd', '.tif', '.tiff', '.svg', '.dds'].includes(ext))
    return 'image';
  if (['.wav', '.flac', '.ogg', '.mp3', '.aiff', '.m4a'].includes(ext)) return 'audio';
  if (['.mp4', '.mov', '.mkv', '.webm', '.avi'].includes(ext)) return 'video';
  if (['.json', '.yaml', '.yml', '.toml', '.md', '.txt', '.csv'].includes(ext)) return 'metadata';
  return 'other';
}

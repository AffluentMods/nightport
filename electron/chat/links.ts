// Links in messages to files and folders: what they point at, on disk.
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Strips wrapping angle brackets or quotes models sometimes include around paths with spaces. */
function unwrap(raw: string): string {
  const s = raw.trim();
  if (
    (s.startsWith('<') && s.endsWith('>')) ||
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  )
    return s.slice(1, -1).trim();
  return s;
}

/** Parses a `file:` URI into a local filesystem path, handling backslashes, spaces, and encoded drive colons. */
function fromFileUrl(raw: string): string | null {
  const withoutHash = raw.replace(/#.*$/, '');
  const normalized = withoutHash
    .replace(/\\/g, '/')
    .replace(/^file:\/*([a-z])%3a/i, 'file:///$1:')
    .replace(/^file:\/*(?=[a-z]:)/i, 'file:///');
  try {
    return fileURLToPath(normalized);
  } catch {
    // Fallback when a model writes unencoded characters inside file:///.
    const stripped = normalized.replace(/^file:\/*([a-z]:)/i, '$1').replace(/^file:\/\//i, '');
    try {
      return decodeURIComponent(stripped);
    } catch {
      return stripped || null;
    }
  }
}

/**
 * A path on another computer (\\server\share). Only looking whether it's there makes Windows sign in to
 * that server, so a link a model wrote must never get that far. WSL's own share is this PC, and a
 * project kept on a share (cwd) may be read there.
 */
export function onNetwork(abs: string, cwd: string): boolean {
  if (process.platform !== 'win32' || !/^[\\/]{2}/.test(abs)) return false;
  if (path.parse(abs).root.toLowerCase() === path.parse(path.resolve(cwd)).root.toLowerCase()) return false;
  return !/^[\\/]{2}(wsl\$|wsl\.localhost)[\\/]/i.test(abs);
}

/** Git Bash's and WSL's names for a Windows drive: `/d/work` and `/mnt/d/work` are `D:/work`. */
const fromBash = (s: string) => s.replace(/^\/(?:mnt\/)?([a-z])(?=\/|$)/i, (_, drive: string) => `${drive}:/`);

/**
 * A folder that runs when it's opened: a macOS app or other bundle, or a Windows folder named after a
 * shell object (`x.{clsid}`). It's shown in its own folder instead.
 */
export function runsWhenOpened(dir: string, platform: NodeJS.Platform = process.platform): boolean {
  const name =
    dir
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() ?? '';
  if (platform === 'darwin') return /[^.]\.[a-z][a-z0-9-]*$/i.test(name);
  return platform === 'win32' && /\.\{[0-9a-f-]+\}$/i.test(name);
}

/**
 * A link's file or folder, absolute: `file:///C:/x`, `/C:/x`, `C:\\x`, `/c/x`, `~/x`, `src/x.ts`,
 * with a `#L12` or `:12` line on the end dropped. Null when nothing is there.
 */
export function linkTarget(target: string, cwd: string): string | null {
  let t = unwrap(target);
  if (!t) return null;
  if (/^file:/i.test(t)) {
    const parsed = fromFileUrl(t);
    if (!parsed) return null;
    t = parsed;
  } else {
    try {
      t = decodeURIComponent(t);
    } catch {
      // as written
    }
  }
  // Models and Markdown parsers often emit `/C:/Users/...` on Windows; strip the leading slash so
  // path.resolve doesn't turn it into `C:\C:\Users\...`.
  const stripWinSlash = (s: string) => s.replace(/^\/+(?=[a-z]:[\\/])/i, '');
  t = t.replace(/^~(?=[\\/]|$)/, () => os.homedir());
  const noHash = stripWinSlash(t.replace(/#.*$/, ''));
  const rawPath = stripWinSlash(t);
  const noLine = noHash.replace(/:\d+(?::\d+)?(?:-\d+)?$/, '');
  const tries = [noHash, noLine, rawPath];
  // On Windows `/d/x` means D:\d\x or the like until nothing is there; then it's Git Bash's D:\x.
  if (process.platform === 'win32') tries.push(fromBash(noHash), fromBash(noLine));
  for (const c of tries) {
    if (!c) continue;
    const abs = path.resolve(cwd, c);
    if (onNetwork(abs, cwd)) continue;
    if (existsSync(abs)) return abs;
  }
  return null;
}

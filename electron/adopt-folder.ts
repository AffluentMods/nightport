// The app was called Switchboard; it's Nightport now. Its data folder (%APPDATA%) and its vault
// (%USERPROFILE%) move to the new names once, at start, so nothing is left behind. No Electron
// imports, so it can be tested on plain Node.
import { existsSync, readdirSync, renameSync, rmdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Moves `from` to `to` when `to` holds nothing of the app's yet (no `marker` file in it). Electron
 * may make a few files of its own in a new data folder before the app runs, so a `to` that already
 * exists gets what it lacks moved into it, the marker last. All or nothing: if anything can't move
 * (a file open in another app), what moved goes back, and this throws; the caller keeps using
 * `from` this time and the next start tries again. Never merges two sets of data: when `to` has its
 * marker, nothing moves. Returns whether `from` was moved.
 */
export function adoptFolder(from: string, to: string, marker: string): boolean {
  if (!existsSync(path.join(from, marker)) || existsSync(path.join(to, marker))) return false;
  if (!existsSync(to)) {
    renameSync(from, to);
    return true;
  }
  const names = readdirSync(from).filter((n) => !existsSync(path.join(to, n)));
  names.sort((a, b) => Number(a === marker) - Number(b === marker));
  const moved: string[] = [];
  try {
    for (const name of names) {
      renameSync(path.join(from, name), path.join(to, name));
      moved.push(name);
    }
  } catch (e) {
    for (const name of moved.reverse()) {
      try {
        renameSync(path.join(to, name), path.join(from, name));
      } catch {
        // Best effort; the marker never moved, so the old folder is still the one in use.
      }
    }
    throw e;
  }
  try {
    rmdirSync(from);
  } catch {
    // Something of Electron's own stayed in the old folder; it's harmless.
  }
  return true;
}

/** The folder to use: `to`, unless the move failed and the app's data is still in `from`. */
export function adoptedOr(from: string, to: string, marker: string): string {
  try {
    adoptFolder(from, to, marker);
  } catch {
    // Reported by the caller's fallback below; tried again at the next start.
  }
  return !existsSync(path.join(to, marker)) && existsSync(path.join(from, marker)) ? from : to;
}

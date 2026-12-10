// The two editions never share data (docs/PUBLIC-PLAN.md). Each data folder says which edition made
// it, in a small marker file. The private edition keeps the folder names it always had; the public
// edition uses the same plain names, unless a folder with those names already belongs to the private
// edition (only on the user's own PC), and then it uses "Nightport Public" instead. The public
// edition has never shipped, so a plain folder without a marker is the private edition's. No Electron
// imports, so it can be tested on plain Node.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Edition } from './shared/profiles';

export const EDITION_MARKER = 'edition.json';

/** The edition a data folder belongs to: from its marker; a folder with app data but none is private's. */
export function folderEdition(dir: string, appMarker: string): Edition | null {
  try {
    const parsed = JSON.parse(readFileSync(path.join(dir, EDITION_MARKER), 'utf8')) as { edition?: unknown };
    if (parsed.edition === 'public' || parsed.edition === 'private') return parsed.edition;
  } catch {
    // No marker, or not one we can read.
  }
  return existsSync(path.join(dir, appMarker)) ? 'private' : null;
}

/**
 * The folder name to use, "Nightport" or "Nightport-dev" as `base`: the private edition always uses
 * `base`; the public edition uses it unless it holds the private edition's data, and then
 * "<base> Public" ("Nightport Public", "Nightport-dev Public").
 */
export function editionFolderName(edition: Edition, appData: string, base: string, appMarker: string): string {
  if (edition === 'private') return base;
  const owner = folderEdition(path.join(appData, base), appMarker);
  return owner === 'private' ? `${base} Public` : base;
}

/** Marks a data folder with its edition, once. */
export function markEdition(dir: string, edition: Edition): void {
  const file = path.join(dir, EDITION_MARKER);
  if (existsSync(file)) return;
  try {
    writeFileSync(file, `${JSON.stringify({ edition })}\n`);
  } catch {
    // A read-only data folder: the next start tries again.
  }
}

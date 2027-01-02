// The folders closed to AIs (Settings, Privacy): what somebody types or picks made a folder inside the Nightport
// folder, or refused in words, and what each one on the list really does now. No Electron imports.
import { realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ClosedFolder } from '../shared/types';
import { rulePath } from './rules';
import { cleanFolder } from './search';

export type Closing = { ok: true; folder: string } | { ok: false; why: string };

const OUTSIDE = 'That is outside your Nightport folder, so closing it would do nothing. Choose a folder inside it.';
/** What a read rule can't hold as it is: brackets end it, and the rest stand for other letters. */
const ODD = /[()[\]{}*?!\n]/;

const real = (p: string): string => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};
/** Where a place is inside a folder: '' for the folder itself, null when it is outside. */
function inside(root: string, place: string): string | null {
  const rel = path.relative(root, place);
  if (rel === '') return '';
  return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) ? null : rel.split(path.sep).join('/');
}
/** A whole path, a drive, a network place or my own folder: none of these is a name inside the Nightport folder. */
const isWhole = (f: string): boolean => /^([\\/]|[A-Za-z]:|~(?=$|[\\/]))/.test(f);
const isNetwork = (f: string): boolean => /^[\\/]{2}/.test(f);

export function closeFolder(root: string, typed: string, home = os.homedir()): Closing {
  const no = (why: string): Closing => ({ ok: false, why });
  const said = typed
    .trim()
    .replace(/^"(.*)"$/, '$1')
    .trim();
  if (!said) return no('Type the name of a folder in your Nightport folder, or choose one.');
  // A network place can take long to answer, and can't be in a folder on this computer.
  if (isNetwork(said) && !isNetwork(root)) return no(OUTSIDE);
  const place = path.resolve(
    root,
    said.replace(/^~(?=$|[\\/])/, () => home),
  );
  let isFolder: boolean;
  try {
    isFolder = statSync(place).isDirectory();
  } catch {
    return no(
      inside(root, place) === null
        ? OUTSIDE
        : 'There is no such folder in your Nightport folder. Look at the name again, or choose the folder.',
    );
  }
  const rel = inside(real(root), real(place));
  if (rel === null) return no(OUTSIDE);
  if (rel === '') return no('That is your whole Nightport folder. Choose one folder inside it.');
  if (!isFolder) return no('That is a file. Only a whole folder can be closed.');
  const folder = cleanFolder(rel);
  if (!folder) return no('A folder whose name starts with a dot can not be closed here.');
  if (ODD.test(folder))
    return no('A folder with one of these in its name can not be closed: ( ) [ ] { } * ? !  Rename it first.');
  return { ok: true, folder };
}

/** What each folder on the list does now. One from before can be a place that was never in the Nightport folder. */
export function closedFolders(root: string, folders: readonly string[]): ClosedFolder[] {
  return folders.map((folder) => {
    const rel = isWhole(folder) ? null : cleanFolder(folder);
    if (!rel) return { folder, state: 'outside' };
    let there = false;
    try {
      there = statSync(path.join(root, ...rel.split('/'))).isDirectory();
    } catch {
      // Not there.
    }
    if (!there) return { folder, state: 'missing' };
    return { folder, state: ODD.test(rel) || rulePath(root) === null ? 'search-only' : 'closed' };
  });
}

/**
 * The list as it should have been kept: before 2.0 a whole path was kept as it was typed and then closed nothing.
 * One that is in the Nightport folder becomes its place there. The rest stays, and the page says it does nothing.
 */
export function healClosed(root: string, folders: readonly string[], home = os.homedir()): string[] {
  const healed = folders.map((f) => {
    // A path of a Mac or Linux computer lost its first slash when it was kept.
    const tries = isWhole(f) ? [f] : path.sep === '/' && !closesSomething(root, f) ? [`/${f}`] : [];
    for (const t of tries) {
      const c = closeFolder(root, t, home);
      if (c.ok) return c.folder;
    }
    return f;
  });
  const seen = new Set<string>();
  return healed.filter((f) => {
    const k = f.toLowerCase();
    return !seen.has(k) && Boolean(seen.add(k));
  });
}
const closesSomething = (root: string, f: string): boolean => closedFolders(root, [f])[0]!.state !== 'missing';

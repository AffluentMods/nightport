// A folder's entries and what each one is, from the folder itself: one read, instead of one more for
// every entry in it. The indexers walk whole projects with this on the thread that also answers my
// typing, so it matters. No Electron imports.
import { type Dirent, type Stats, lstatSync, readdirSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

export interface Listed {
  name: string;
  /** A link is its own kind: whoever walks a tree leaves it alone (it could lead out of it). */
  kind: 'file' | 'dir' | 'link' | 'other';
}

/** Whether this says that nothing is there (and not that it may not be read, or that the disk failed). */
export const isMissing = (e: unknown): boolean =>
  ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException | null)?.code ?? '');

/** The entries of a folder; none when it can't be read. `missing` hears when there is no such folder. */
export function listDir(dir: string, missing?: () => void): Listed[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if (isMissing(e)) missing?.();
    return [];
  }
  return entries.map((e) => {
    if (!e.isSymbolicLink()) return listed(e.name, e);
    try {
      return listed(e.name, lstatSync(path.join(dir, e.name)));
    } catch {
      return { name: e.name, kind: 'other' };
    }
  });
}

/** The same, read off this thread. */
export async function listDirSlowly(dir: string, missing?: () => void): Promise<Listed[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (e) {
    if (isMissing(e)) missing?.();
    return [];
  }
  const links = entries.filter((e) => e.isSymbolicLink()).map((e) => e.name);
  if (!links.length) return entries.map((e) => listed(e.name, e));
  const asked = await eachSlowly(links, (name) =>
    lstat(path.join(dir, name)).then(
      (st) => listed(name, st),
      (): Listed => ({ name, kind: 'other' }),
    ),
  );
  let next = 0;
  return entries.map((e) => (e.isSymbolicLink() ? asked[next++]! : listed(e.name, e)));
}

/**
 * What it is. Windows calls every reparse point a link in a folder's listing, a file kept online by OneDrive
 * too: only for those is the entry itself looked at.
 */
const listed = (name: string, e: Dirent | Stats): Listed => ({
  name,
  kind: e.isSymbolicLink() ? 'link' : e.isDirectory() ? 'dir' : e.isFile() ? 'file' : 'other',
});

/** How many things one asker wants of the disk at once. */
const AT_A_TIME = 8;

/**
 * Asks something of the disk for each of these off this thread, and gives the answers in their order. Some at
 * a time: one by one each waits its turn for a thread, which takes minutes for thousands on a busy computer,
 * and all at once would keep everybody else in Nightport waiting for the disk.
 */
export async function eachSlowly<T, R>(list: readonly T[], ask: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const some = async () => {
    while (next < list.length) {
      const i = next++;
      try {
        out[i] = await ask(list[i]!, i);
      } catch (e) {
        next = list.length;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_A_TIME, list.length) }, some));
  return out;
}

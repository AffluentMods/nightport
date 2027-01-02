// Which files a phone may name when it stages, commits or throws away: exactly the ones git lists as changed, each by
// its own name. Never a folder, "." or the start of a path: git takes everything under those, a file the phone was
// never shown with it. No Electron.
import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { GitFile } from '../shared/types';
import { UserError } from '../store/repo';
import { isPhoneSecretPath } from './phone-safe';

export const PHONE_KEPT = 'That file may hold a key or a sign-in, so Nightport keeps it closed.';
const slashes = (p: string) => p.replace(/\\/g, '/');

/** Whether git names a changed file that a phone never gets, by its name now or before. */
export const phoneSecretChange = (f: GitFile): boolean =>
  isPhoneSecretPath(slashes(f.path)) || (f.origPath !== null && isPhoneSecretPath(slashes(f.origPath)));

/** A chat's folder, for the files of it a phone may have. */
export interface PhoneFolder {
  cwd: string;
  /** Why the app itself keeps a file closed, or null. */
  refused(abs: string): Promise<string | null>;
}

/** Where a path really leads. Of one that isn't there, its nearest folder that is counts. */
async function realPlace(abs: string): Promise<string> {
  try {
    return await realpath(abs);
  } catch (e) {
    const up = path.dirname(abs);
    if (up === abs || !['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
    return path.join(await realPlace(up), path.basename(abs));
  }
}

/**
 * Where a file is in the folder, or null for one that isn't the folder's own: a link, a Windows junction, or one
 * reached through a link that leads out of it.
 */
export async function ownPlace(root: string, abs: string): Promise<string | null> {
  try {
    const st = await lstat(abs).catch(() => null);
    if (st?.isSymbolicLink()) return null;
    const rel = path.relative(await realpath(root), await realPlace(abs));
    return rel && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== '..' ? rel : null;
  } catch {
    return null;
  }
}

/** Why a phone may not have this file of the folder in a commit, or null. */
export async function phoneNotThis(folder: PhoneFolder, rel: string): Promise<string | null> {
  if (isPhoneSecretPath(rel)) return PHONE_KEPT;
  const root = path.resolve(folder.cwd);
  const abs = path.resolve(root, rel);
  const real = await ownPlace(root, abs);
  if (real === null) return 'That leads to another place. Do this on your computer, where you can see where.';
  return isPhoneSecretPath(real) || (await folder.refused(abs)) !== null ? PHONE_KEPT : null;
}

/**
 * The paths a phone asked for, as git writes them, or an error and nothing done. `files`: the changed files as git
 * lists them now, not as the phone saw them. Both names of a renamed file count as its own.
 */
export async function phonePaths(
  of: PhoneFolder,
  files: readonly GitFile[],
  asked: readonly string[],
): Promise<string[]> {
  const named = new Map<string, GitFile[]>();
  for (const f of files)
    for (const name of new Set([f.path, f.origPath ?? f.path].map(slashes)))
      named.set(name, [...(named.get(name) ?? []), f]);
  const out: string[] = [];
  for (const one of asked) {
    const rel = slashes(one);
    const changes = named.get(rel);
    if (isPhoneSecretPath(rel) || changes?.some(phoneSecretChange)) throw new UserError(PHONE_KEPT);
    if (!changes) throw new UserError('That is not one of the changed files any more. Look at the list again.');
    // A folder can stand where a file was, and a project inside this one is listed as a folder.
    const folder = rel.endsWith('/') || (await lstat(path.resolve(of.cwd, rel)).catch(() => null))?.isDirectory();
    if (folder)
      throw new UserError('That is a whole folder. Do this on your computer, where you can see what is in it.');
    // Under both its names: one the app keeps closed doesn't open by getting another.
    for (const name of new Set([rel, ...changes.flatMap((f) => [f.path, f.origPath ?? f.path])].map(slashes))) {
      const why = await phoneNotThis(of, name);
      if (why) throw new UserError(why);
    }
    out.push(rel);
  }
  return out;
}

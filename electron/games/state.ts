// Whether what a check found still stands: which of the game's files changed since. Git knows what a commit
// changed; what isn't committed is kept with its size and time, so a file that was already changed when the check
// ran doesn't count as changed again. Reads only.
import { statSync } from 'node:fs';
import path from 'node:path';

/** How the game's folder stood: its commit, and each file changed since that commit. */
export interface Standing {
  head: string | null;
  dirty: Record<string, string>;
  /** There were more than it remembers: what changed since can't be told. */
  cut?: true;
}

export type Git = (cwd: string, args: string[]) => Promise<{ error: Error | null; stdout: string }>;

/** More changed files than this aren't remembered one by one. */
const MOST = 5000;

/** What an engine writes by itself, and what no check looks at. */
const NOT_GAME =
  /(?:^|\/)(?:Binaries|Intermediate|Saved|DerivedDataCache|Library|Temp|Logs|obj|\.godot|\.vs|\.idea|\.git)\/|\.(?:md|txt|log|sln|slnx|csproj|DotSettings\.user)$/i;

export const isGameFile = (file: string) => !NOT_GAME.test(file.replaceAll('\\', '/'));

function mark(dir: string, file: string): string {
  try {
    const s = statSync(path.join(dir, file));
    return `${s.size}:${Math.round(s.mtimeMs)}`;
  } catch {
    return 'gone';
  }
}

/**
 * Null when the folder isn't in git: then nothing can be said about it. `counts`: which files are looked at, the
 * same for this and changedSince().
 */
export async function standing(git: Git, dir: string, counts = isGameFile): Promise<Standing | null> {
  // From the game's own folder, and named from there.
  const status = await git(dir, ['status', '--porcelain', '-z', '--untracked-files=all', '--no-renames', '--', '.']);
  if (status.error) return null;
  const prefix = await git(dir, ['rev-parse', '--show-prefix']);
  if (prefix.error) return null;
  const head = await git(dir, ['rev-parse', '--verify', '-q', 'HEAD']);
  const under = prefix.stdout.trim();
  const dirty: Record<string, string> = {};
  let n = 0;
  let cut = false;
  for (const entry of status.stdout.split('\0')) {
    // "XY path", from the repository's own folder.
    const full = entry.slice(3);
    if (!full || !full.startsWith(under)) continue;
    const file = full.slice(under.length);
    if (!counts(file)) continue;
    if (++n > MOST) {
      cut = true;
      break;
    }
    dirty[file] = mark(dir, file);
  }
  return { head: head.error ? null : head.stdout.trim() || null, dirty, ...(cut ? { cut } : {}) };
}

/** The game's files written after a moment, by their own times: uncommitted ones, and those of commits since. */
export async function writtenSince(git: Git, dir: string, at: number): Promise<string[] | null> {
  const now = await standing(git, dir);
  if (!now || now.cut) return null;
  const files = new Set(Object.keys(now.dirty));
  if (now.head) {
    const since = `--since=${new Date(at).toISOString()}`;
    const log = await git(dir, [
      'log',
      '--format=',
      '--name-only',
      '-z',
      '--relative',
      '--no-renames',
      since,
      '--',
      '.',
    ]);
    if (log.error) return null;
    for (const f of log.stdout.split('\0')) if (f.trim() && isGameFile(f.trim())) files.add(f.trim());
  }
  return [...files]
    .filter((f) => {
      try {
        return statSync(path.join(dir, f)).mtimeMs > at;
      } catch {
        return false;
      }
    })
    .sort();
}

/** The game's files that changed since then, or null when git can't say. */
export async function changedSince(
  git: Git,
  dir: string,
  then: Standing | null,
  counts = isGameFile,
): Promise<string[] | null> {
  if (!then || then.cut) return null;
  const now = await standing(git, dir, counts);
  if (!now || now.cut) return null;
  const files = new Set<string>();
  if (then.head !== now.head) {
    if (!then.head || !now.head) return null;
    const diff = await git(dir, [
      'diff',
      '--name-only',
      '-z',
      '--relative',
      '--no-renames',
      then.head,
      now.head,
      '--',
      '.',
    ]);
    // The commit it stood on is gone (a rebase, say).
    if (diff.error) return null;
    // A file that was already changed then and is committed as it stood isn't new.
    for (const f of diff.stdout.split('\0')) if (f && counts(f) && then.dirty[f] !== mark(dir, f)) files.add(f);
  }
  for (const [f, m] of Object.entries(now.dirty)) if (then.dirty[f] !== m) files.add(f);
  // Changed then and put back since.
  for (const [f, m] of Object.entries(then.dirty)) if (!(f in now.dirty) && mark(dir, f) !== m) files.add(f);
  return [...files].sort();
}

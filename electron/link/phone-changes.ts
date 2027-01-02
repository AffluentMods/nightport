// What a chat changed, as a phone may see it: the list of its folder's uncommitted files, and one of them as a
// diff. Read only. A file that may hold keys or a sign-in is counted, never named or shown, and so is one that
// was such a file before it got another name. No Electron.
import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import type { FileDiff, GitFile, GitStatus, PhoneChange, PhoneChanges } from '../shared/types';
import { UserError } from '../store/repo';
import { ownPlace, type PhoneFolder, phoneSecretChange } from './phone-paths';
import { isPhoneSecretPath } from './phone-safe';

/** How many files one list holds. The rest are only counted. */
export const LISTED_CHANGES = 200;

export interface PhoneChangesDeps extends PhoneFolder {
  status(): Promise<GitStatus>;
  diff(rel: string): Promise<FileDiff>;
}

const KEPT = 'Files that may hold keys or sign-ins stay on your computer.';
const slashes = (p: string) => p.replace(/\\/g, '/');

async function mayShow(deps: PhoneChangesDeps, f: GitFile): Promise<boolean> {
  if (phoneSecretChange(f)) return false;
  const root = path.resolve(deps.cwd);
  const abs = path.resolve(root, f.path);
  if ((await ownPlace(root, abs)) === null || (await deps.refused(abs)) !== null) return false;
  // One the app keeps closed doesn't open by getting another name.
  return f.origPath === null || (await deps.refused(path.resolve(root, f.origPath))) === null;
}

const kindOf = (f: GitFile): PhoneChange['kind'] =>
  f.untracked || f.index === 'A'
    ? 'new'
    : f.index === 'D' || f.worktree === 'D'
      ? 'deleted'
      : f.origPath !== null
        ? 'renamed'
        : 'changed';

/** When a file was last written and how large it is, so a list knows whether one of its files changed since. */
const writtenAt = (abs: string) =>
  lstat(abs).then(
    (s) => `${s.mtimeMs}:${s.size}`,
    () => 'gone',
  );

export async function phoneChanges(deps: PhoneChangesDeps): Promise<PhoneChanges> {
  const st = await deps.status();
  const files: PhoneChange[] = [];
  const mark = createHash('sha256');
  let hiddenCount = 0;
  let past = 0;
  for (const f of st.files) {
    // Past the end of the list the name alone decides: looking at thousands of files on the disk takes long.
    if (files.length >= LISTED_CHANGES) {
      if (phoneSecretChange(f)) hiddenCount++;
      else past++;
      continue;
    }
    if (!(await mayShow(deps, f))) {
      hiddenCount++;
      continue;
    }
    const rel = slashes(f.path);
    mark.update(JSON.stringify([rel, kindOf(f), await writtenAt(path.resolve(deps.cwd, f.path))]));
    files.push({
      path: rel,
      name: rel.split('/').pop() || rel,
      kind: kindOf(f),
      added: f.added ?? null,
      removed: f.removed ?? null,
      origPath: f.origPath === null ? null : slashes(f.origPath),
    });
  }
  const { branch, base, ahead, behind, isWorktree } = st;
  return {
    branch,
    base,
    ahead,
    behind,
    isWorktree,
    files,
    total: files.length + past,
    hiddenCount,
    ...(st.filtersOff ? { filtersOff: st.filtersOff } : {}),
    seen: mark.digest('hex'),
  };
}

/** One changed file as a diff. Only a file git lists as changed: never an ignored one, or any other in the folder. */
export async function phoneChangeDiff(deps: PhoneChangesDeps, rel: string): Promise<FileDiff> {
  if (isPhoneSecretPath(rel)) throw new UserError(KEPT);
  const file = (await deps.status()).files.find((f) => slashes(f.path) === rel);
  if (!file) throw new UserError("That file isn't changed any more.");
  if (!(await mayShow(deps, file))) throw new UserError(KEPT);
  return deps.diff(file.path);
}

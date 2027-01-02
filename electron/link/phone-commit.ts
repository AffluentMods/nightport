// Staging and committing what a phone asked for, and nothing else. Between the look at the files and git's own
// reading of them a file can become a folder or a link, or another file can turn up. So git stages into a copy of its
// index first. What went in there is checked by name, and only that goes into the real one, where what was staged
// before stays as it was. No Electron.
import { copyFile, lstat, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GitError, type GitOps } from '../git-ops';
import type { GitCommit } from '../shared/types';
import { UserError } from '../store/repo';

const CHANGED = 'The files changed just now, so nothing was done. Look at the list again.';
const MORE =
  'Another file would have gone in with it, so nothing was committed. Look at the list again, or commit on your computer.';

/** Asked again once git has read the files: throws when one of them may not go in any more. */
type Still = () => Promise<unknown>;

interface Aside {
  env: { GIT_INDEX_FILE: string };
  /** A list of names for git, each taken as it is. */
  names(list: readonly string[]): Promise<string[]>;
}

const split = (out: string) => out.split('\0').filter(Boolean);

/** Runs `work` with a copy of the index, which is gone afterwards. */
async function aside<T>(git: GitOps, cwd: string, work: (a: Aside) => Promise<T>): Promise<T> {
  const own = (await git.run(cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'index'])).trim();
  const dir = await mkdtemp(path.join(tmpdir(), 'nightport-index-'));
  try {
    const index = path.join(dir, 'index');
    await copyFile(own, index).catch((e: NodeJS.ErrnoException) => {
      // A copy with nothing in it yet has none.
      if (e.code !== 'ENOENT') throw e;
    });
    let n = 0;
    return await work({
      env: { GIT_INDEX_FILE: index },
      async names(list) {
        const file = path.join(dir, `names-${++n}`);
        await writeFile(file, list.join('\0'));
        return [`--pathspec-from-file=${file}`, '--pathspec-file-nul'];
      },
    });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

/** The names that differ between two states, a renamed file by both of its own. */
const between = async (git: GitOps, cwd: string, a: string, b: string) =>
  split(await git.run(cwd, ['diff-tree', '-r', '--no-renames', '--name-only', '-z', a, b]));

/** What the copy of the index holds, as a tree; null while files in it have conflicts. */
const treeOf = (git: GitOps, cwd: string, env: Aside['env']) =>
  git.run(cwd, ['write-tree'], { env }).then(
    (out) => out.trim(),
    () => null,
  );

/** Makes the index hold these names as they are in `tree`. The rest of it isn't touched. */
async function put(git: GitOps, cwd: string, a: Aside, tree: string, names: readonly string[], env = {}) {
  if (!names.length) return;
  await git.run(cwd, ['reset', '-q', ...(await a.names(names)), tree], {
    env: { ...env, GIT_LITERAL_PATHSPECS: '1' },
  });
}

/** Stages exactly these in the copy. Gives how it was, how it is, and what of them changed. */
async function stageAside(git: GitOps, cwd: string, paths: readonly string[], still: Still, a: Aside) {
  const was = await treeOf(git, cwd, a.env);
  if (!was) throw new UserError('Some files here have conflicts. Settle them on your computer first.');
  const gone = await Promise.all(
    paths.map((p) =>
      lstat(path.join(cwd, p))
        .then(() => false)
        .catch(() => true),
    ),
  );
  // Deleted ones first: a file can stand where a folder was, and the other way round.
  const inTurn = [...paths.filter((_, i) => gone[i]), ...paths.filter((_, i) => !gone[i])];
  try {
    // By exact names, never what is under one: unlike git add, this opens no folder.
    await git.run(cwd, ['update-index', '--add', '--remove', '-z', '--stdin'], {
      env: a.env,
      input: inTurn.join('\0'),
    });
  } catch (e) {
    if (e instanceof GitError) throw new UserError(CHANGED);
    throw e;
  }
  const now = await treeOf(git, cwd, a.env);
  const changed = now ? await between(git, cwd, was, now) : [];
  const asked = new Set(paths);
  if (!now || changed.some((name) => !asked.has(name))) throw new UserError(CHANGED);
  await still();
  return { was, now, changed };
}

/** Stages these files for a phone. */
export const phoneStage = (git: GitOps, cwd: string, paths: readonly string[], still: Still): Promise<void> =>
  aside(git, cwd, async (a) => {
    const { now, changed } = await stageAside(git, cwd, paths, still, a);
    await put(git, cwd, a, now, changed);
  });

/** Commits these files for a phone. What else is staged stays staged, and out of the commit. */
export const phoneCommit = (
  git: GitOps,
  cwd: string,
  message: string,
  paths: readonly string[],
  still: Still,
): Promise<GitCommit> =>
  aside(git, cwd, async (a) => {
    for (const going of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'])
      if (await git.run(cwd, ['rev-parse', '-q', '--verify', going], { allowFail: true }))
        throw new UserError(
          'A merge is open here, and only some of its files were picked. Finish it on your computer.',
        );
    const { was, now, changed } = await stageAside(git, cwd, paths, still, a);
    // The commit is made from the last one and these files alone: all else goes back to the last one in the copy
    // (to nothing, before the first).
    const asked = new Set(paths);
    const last = await git.lastOrNothing(cwd);
    const all = await between(git, cwd, last, now);
    await put(
      git,
      cwd,
      a,
      last,
      all.filter((name) => !asked.has(name)),
      a.env,
    );
    const into = split(
      await git.run(cwd, ['diff', '--cached', '--no-renames', '--name-only', '-z', last], { env: a.env }),
    );
    // The same ones on both sides, or a file and a folder of one name pushed each other out.
    if (into.join('\0') !== all.filter((name) => asked.has(name)).join('\0')) throw new UserError(MORE);
    await put(git, cwd, a, now, changed);
    try {
      return await git.commit(cwd, message, false, undefined, a.env);
    } catch (e) {
      await put(git, cwd, a, was, changed);
      throw e;
    }
  });

/** Stages and commits all changes for a phone: the `listed` ones, which it could see. */
export const phoneCommitAll = (
  git: GitOps,
  cwd: string,
  message: string,
  listed: ReadonlySet<string>,
  still: Still,
): Promise<GitCommit> =>
  aside(git, cwd, async (a) => {
    const was = await treeOf(git, cwd, a.env);
    await git.run(cwd, ['add', '-A'], { env: a.env });
    const last = await git.lastOrNothing(cwd);
    const now = await treeOf(git, cwd, a.env);
    const into = split(
      await git.run(cwd, ['diff', '--cached', '--no-renames', '--name-only', '-z', last], { env: a.env }),
    );
    // A project inside this one is listed as a folder.
    if (!now || into.some((name) => !listed.has(name) && !listed.has(`${name}/`))) throw new UserError(MORE);
    await still();
    const changed = was ? await between(git, cwd, was, now) : into;
    await put(git, cwd, a, now, changed);
    try {
      return await git.commit(cwd, message, false);
    } catch (e) {
      if (was) await put(git, cwd, a, was, changed);
      throw e;
    }
  });

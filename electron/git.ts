import path from 'node:path';
import { gitProgram } from './providers/find';
import { type ProgramOptions, type Ran, runProgram } from './programs';

export type TopLevelResult =
  | { ok: true; top: string }
  | { ok: false; reason: 'not-a-repo' | 'dubious-ownership' | 'git-missing' };

export const TOP_LEVEL_MESSAGES: Record<Exclude<TopLevelResult, { ok: true }>['reason'], string> = {
  'not-a-repo': "That folder isn't inside a git repository. Run `git init` there first, or pick a repository.",
  'dubious-ownership':
    "Git refuses to work in that folder because another user of this computer owns it. Add it to git's safe.directory list, or pick a folder you own.",
  'git-missing': "Git isn't installed or isn't on PATH. Install it from git-scm.com and restart Nightport.",
};

/** Runs git directly, never through a shell, and only the one on PATH: never one that lies in the project. */
export async function runGit(args: string[], options?: ProgramOptions): Promise<Ran> {
  const git = await gitProgram();
  if (git) return runProgram(git, args, options);
  return { error: Object.assign(new Error("Git isn't on PATH."), { code: 'ENOENT' }), stdout: '', stderr: '' };
}

/** Finds the root of the repository that contains `dir`. */
export async function gitTopLevel(dir: string): Promise<TopLevelResult> {
  const { error, stdout, stderr } = await runGit(['-C', dir, 'rev-parse', '--show-toplevel'], { timeout: 10_000 });
  if (error) {
    if (error.code === 'ENOENT') return { ok: false, reason: 'git-missing' };
    if (/dubious ownership/i.test(stderr)) return { ok: false, reason: 'dubious-ownership' };
    return { ok: false, reason: 'not-a-repo' };
  }
  const top = stdout.trim();
  return top ? { ok: true, top: path.normalize(top) } : { ok: false, reason: 'not-a-repo' };
}

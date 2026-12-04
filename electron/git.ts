import { execFile } from 'node:child_process';
import path from 'node:path';

export type TopLevelResult =
  | { ok: true; top: string }
  | { ok: false; reason: 'not-a-repo' | 'dubious-ownership' | 'git-missing' };

export const TOP_LEVEL_MESSAGES: Record<Exclude<TopLevelResult, { ok: true }>['reason'], string> = {
  'not-a-repo': "That folder isn't inside a git repository. Run `git init` there first, or pick a repository.",
  'dubious-ownership':
    "Git refuses to work in that folder because another Windows user owns it. Add it to git's safe.directory list, or pick a folder you own.",
  'git-missing': "Git isn't installed or isn't on PATH. Install Git for Windows and restart Nightport.",
};

/** Finds the root of the repository that contains `dir`. Runs git directly, never through a shell. */
export function gitTopLevel(dir: string): Promise<TopLevelResult> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-C', dir, 'rev-parse', '--show-toplevel'],
      { windowsHide: true, timeout: 10_000 },
      (err, stdout, stderr) => {
        if (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') return resolve({ ok: false, reason: 'git-missing' });
          if (/dubious ownership/i.test(stderr)) return resolve({ ok: false, reason: 'dubious-ownership' });
          return resolve({ ok: false, reason: 'not-a-repo' });
        }
        const top = stdout.trim();
        resolve(top ? { ok: true, top: path.normalize(top) } : { ok: false, reason: 'not-a-repo' });
      },
    );
  });
}

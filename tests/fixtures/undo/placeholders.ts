import { spawnSync } from 'node:child_process';
import path from 'node:path';

/** Real online-only files in a temp folder, made as OneDrive makes them (placeholders.ps1). Windows only. */
export function placeholders(dir: string) {
  const run = (...args: string[]) => {
    const r = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(import.meta.dirname, 'placeholders.ps1'), ...args],
      { encoding: 'utf8', windowsHide: true },
    );
    if (r.status !== 0) throw new Error(r.stderr);
  };
  return {
    /** Names and sizes; -1 is a folder. */
    make: (files: Record<string, number>) => run('make', dir, ...Object.entries(files).map(([f, n]) => `${f}=${n}`)),
    /** A file that is there becomes the cloud's, and stays on this PC too. */
    keep: (...files: string[]) => run('keep', dir, ...files),
    /** Windows forgets the folder, and the files that were only online go with it. */
    end: () => run('end', dir),
  };
}

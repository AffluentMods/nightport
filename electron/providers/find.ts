import { existsSync } from 'node:fs';
import path from 'node:path';

/** Finds an executable on PATH without a shell. */
export function findOnPath(exe: string, envPath = process.env.PATH ?? ''): string | null {
  for (const dir of envPath.split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, exe);
    if (existsSync(p)) return p;
  }
  return null;
}

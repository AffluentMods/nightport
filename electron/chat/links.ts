// Links in messages to files and folders: what they point at, on disk.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A link's file or folder, absolute: `file:///C:/x`, `C:\\x`, `src/x.ts`, with a `#L12` or `:12`
 * line on the end dropped. Null when nothing is there.
 */
export function linkTarget(target: string, cwd: string): string | null {
  let t = target.trim();
  if (/^file:/i.test(t)) {
    try {
      t = fileURLToPath(t.replace(/^file:\/*(?=[a-z]:)/i, 'file:///'));
    } catch {
      return null;
    }
  } else {
    try {
      t = decodeURIComponent(t);
    } catch {
      // as written
    }
  }
  t = t.replace(/#.*$/, '');
  const tries = [t, t.replace(/:\d+(?::\d+)?(?:-\d+)?$/, '')];
  for (const c of tries) {
    if (!c) continue;
    const abs = path.resolve(cwd, c);
    if (existsSync(abs)) return abs;
  }
  return null;
}

import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { namesStream } from '../providers/read-guard';

/** The real path of `p`, resolving links on the part that exists. */
function realExisting(p: string): string {
  let cur = p;
  const tail: string[] = [];
  while (!existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) return p;
    tail.unshift(path.basename(cur));
    cur = parent;
  }
  return path.join(realpathSync.native(cur), ...tail);
}

/**
 * True when `target` is strictly inside `base`, after resolving links (so a junction can't lead
 * out). Device paths and, on Windows, a file's streams are refused.
 */
export function insideFolder(base: string, target: string): boolean {
  if (/^[\\/]{2}[?.][\\/]/.test(target)) return false;
  const abs = path.resolve(target);
  if (namesStream(abs)) return false;
  const rel = path.relative(realExisting(path.resolve(base)), realExisting(abs));
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

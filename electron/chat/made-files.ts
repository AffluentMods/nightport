// The files a chat wrote, wherever they are: from its steps (Claude's and Gemini's Write and Edit,
// Codex's patches). The Files panel lists them under "Made in this chat", and the viewer may show
// them even outside the chat's project and folder, since the chat made them.
import { statSync } from 'node:fs';
import path from 'node:path';
import type { ChatFileEntry, HistoryItem } from '../shared/types';

const WRITES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** Enough for the panel; the newest are kept. */
const MAX = 200;

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);

/** The files one step wrote, as given (relative paths are relative to the chat's working folder). */
export function stepFiles(tool: string, input: unknown): string[] {
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  if (WRITES.has(tool)) {
    const f = str(i.file_path) ?? str(i.notebook_path);
    return f ? [f] : [];
  }
  if (tool === 'Patch' && Array.isArray(i.changes))
    return i.changes
      .map((c) => (c && typeof c === 'object' ? (c as Record<string, unknown>) : {}))
      .filter((c) => c.kind !== 'delete')
      .map((c) => str(c.path))
      .filter((p): p is string => p !== null);
  return [];
}

const key = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

/** Every file the chat's finished steps wrote, absolute, newest first, without repeats. */
export function writtenPaths(items: readonly HistoryItem[], cwd: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (let n = items.length - 1; n >= 0 && out.length < MAX; n--) {
    const item = items[n]!;
    if (item.type !== 'tool' || item.ok !== true) continue;
    for (const f of stepFiles(item.tool, item.input)) {
      const abs = path.resolve(cwd, f);
      if (seen.has(key(abs))) continue;
      seen.add(key(abs));
      out.push(abs);
    }
  }
  return out;
}

/** Whether `file` is one of `written` (Windows paths match whatever their case). */
export function isWritten(written: readonly string[], file: string): boolean {
  const k = key(path.resolve(file));
  return written.some((w) => key(w) === k);
}

/** The written files that are still there, for the panel. `skip`: folders already listed. */
export function madeEntries(written: readonly string[], skip: readonly string[]): ChatFileEntry[] {
  const out: ChatFileEntry[] = [];
  const inside = (dir: string, f: string) => {
    const rel = path.relative(dir, f);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  for (const f of written) {
    if (skip.some((d) => inside(d, f))) continue;
    try {
      const st = statSync(f);
      if (st.isFile()) out.push({ path: f, name: path.basename(f), size: st.size, modifiedAt: st.mtime.toISOString() });
    } catch {
      // Gone since: not listed.
    }
  }
  return out;
}

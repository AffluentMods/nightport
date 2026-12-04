// Which folders Obsidian knows as vaults, read from its own list (obsidian.json in its app-data
// folder). An obsidian://open link only works for a file inside one of them. Read only: Nightport
// never writes Obsidian's settings. No Electron imports.
import { readFileSync } from 'node:fs';
import path from 'node:path';

/** The vault folders Obsidian lists; [] if it has none yet; null if the list can't be read. */
export function obsidianVaults(file: string): string[] | null {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? [] : null;
  }
  try {
    const vaults = (JSON.parse(raw) as { vaults?: Record<string, { path?: unknown }> }).vaults;
    if (!vaults || typeof vaults !== 'object') return [];
    return Object.values(vaults)
      .map((v) => (typeof v?.path === 'string' ? v.path : null))
      .filter((p): p is string => Boolean(p));
  } catch {
    return null;
  }
}

const norm = (p: string) => {
  const r = path.resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

/** Whether a file or folder is one of these vaults or inside one. */
export function inVault(abs: string, vaults: readonly string[]): boolean {
  const a = norm(abs);
  return vaults.some((v) => {
    const root = norm(v);
    return a === root || a.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
  });
}

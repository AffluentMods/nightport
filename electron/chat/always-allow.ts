// Files I said "Always allow" for on a permission card: a model asking to read or change one of
// them again, in any chat, gets yes without a card. Kept in the settings table on this PC; removed
// from Settings, Recording and privacy. Nightport's deny rules still win: a file no model may read never asks.
import path from 'node:path';
import type { Store } from '../store/repo';

export const ALWAYS_ALLOWED_KEY = 'permissions.alwaysAllowedFiles';
/** Enough for any real use; the oldest go first past it. */
const MAX_FILES = 500;

/** The one file a request is about (Claude's file_path or notebook_path, Gemini's path), made
 * absolute against the chat's working folder; null for anything else (a command, a message). */
export function requestFile(input: unknown, cwd: string): string | null {
  if (!input || typeof input !== 'object') return null;
  const i = input as Record<string, unknown>;
  const p = [i.file_path, i.notebook_path, i.path].find((v): v is string => typeof v === 'string' && v.trim() !== '');
  return p ? path.resolve(cwd, p) : null;
}

/** Windows paths match whatever their case or slashes; elsewhere they match exactly. */
const key = (file: string) => {
  const abs = path.resolve(file);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
};

export function alwaysAllowedFiles(store: Pick<Store, 'getSetting'>): string[] {
  const list = store.getSetting<unknown>(ALWAYS_ALLOWED_KEY, []);
  return Array.isArray(list) ? list.filter((f): f is string => typeof f === 'string') : [];
}

export function isAlwaysAllowed(store: Pick<Store, 'getSetting'>, file: string): boolean {
  const k = key(file);
  return alwaysAllowedFiles(store).some((f) => key(f) === k);
}

export function setAlwaysAllowedFiles(store: Pick<Store, 'setSetting'>, files: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const f of files) {
    if (!f.trim() || !path.isAbsolute(f)) continue;
    const k = key(f);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(path.resolve(f));
  }
  const kept = out.slice(-MAX_FILES);
  store.setSetting(ALWAYS_ALLOWED_KEY, kept);
  return kept;
}

export function addAlwaysAllowed(store: Pick<Store, 'getSetting' | 'setSetting'>, file: string): string[] {
  return setAlwaysAllowedFiles(store, [...alwaysAllowedFiles(store), file]);
}

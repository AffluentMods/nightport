// What no model gets from the vault or a project, whichever tool it asks: the folders hidden in Settings, and what my
// read rules cover. The tool server asks here too, so the settings are read from the database. No Electron imports.
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { readGuard } from '../providers/read-guard';
import { DENY_RULES_KEY, rulesIn } from '../settings';
import { excludedFolders, isExcludedRel } from './search';

export interface Kept {
  /** The settings this is made of: another key is another answer. */
  key: string;
  /** Whether a note of the vault is kept from models. */
  note(rel: string): boolean;
  /** Whether a file is, by any of its places: as it is named, and where that really is. */
  file(...places: readonly string[]): boolean;
}

const vaults = new WeakMap<DatabaseSync, readonly string[]>();
const made = new WeakMap<DatabaseSync, Kept>();
/** So many answers are remembered. */
const MANY = 50_000;

/** Where the vault of this database is, for the rules that name a full path. */
export function vaultIs(db: DatabaseSync, root: string): void {
  let real = root;
  try {
    real = realpathSync.native(root);
  } catch {
    // Not there yet.
  }
  vaults.set(db, [...new Set([root, real])]);
  made.delete(db);
}

function rulesNow(db: DatabaseSync): string[] {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(DENY_RULES_KEY) as
      | { value: string }
      | undefined;
    return rulesIn(row && JSON.parse(row.value));
  } catch {
    return rulesIn(undefined);
  }
}

export function keptFromModels(db: DatabaseSync): Kept {
  const folders = excludedFolders(db);
  const rules = rulesNow(db);
  const key = JSON.stringify([folders, rules]);
  const had = made.get(db);
  if (had?.key === key) return had;
  const guard = readGuard(rules, os.homedir());
  const roots = vaults.get(db) ?? [path.resolve('/')];
  // The graph asks about every note each time it is made.
  const asked = new Map<string, boolean>();
  const denied = (place: string): boolean => {
    let is = asked.get(place);
    if (is === undefined) {
      if (asked.size >= MANY) asked.clear();
      asked.set(place, (is = guard.denied(place, { real: true })));
    }
    return is;
  };
  const kept: Kept = {
    key,
    note: (rel) => isExcludedRel(rel, folders) || roots.some((root) => denied(path.join(root, ...rel.split('/')))),
    file: (...places) => places.some(denied),
  };
  made.set(db, kept);
  return kept;
}

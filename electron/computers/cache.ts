// What another PC's workspace looked like when it was last read, so its tree is there while that PC is
// off, also after a restart here. One file for each PC, encrypted by the system as my keys are
// (electron/secrets.ts); where the system can't do that, nothing is kept. No Electron imports.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, type Dirent } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Cipher } from '../secrets';
import { SNAPSHOT } from './snapshot';
import { READER_ID } from './wire';

const KEPT = z.object({ rev: z.string().max(40), readAt: z.number(), snapshot: SNAPSHOT });
export type Kept = z.infer<typeof KEPT>;

const END = '.snapshot';
/** The names written here, whole or left half written by a crash: [1] is the PC. Nothing else is ever deleted. */
const OWN = /^([0-9a-f]{12})\.snapshot(\.[0-9a-f]{8}\.tmp)?$/;

/** Whether it is gone. One that is in use, or that I may not delete, stays for the next try. */
function gone(file: string): boolean {
  try {
    rmSync(file, { force: true });
    return true;
  } catch {
    return false;
  }
}

export class SnapshotCache {
  constructor(
    private readonly dir: string,
    private readonly cipher: Cipher,
  ) {}

  private file(id: string): string {
    if (!READER_ID.test(id)) throw new Error('not a PC id');
    return path.join(this.dir, `${id}${END}`);
  }

  /** What was kept, or null: nothing there, or it can't be read any more. */
  get(id: string): Kept | null {
    try {
      return KEPT.parse(JSON.parse(this.cipher.decrypt(readFileSync(this.file(id)))));
    } catch {
      return null;
    }
  }

  /** Whether it was kept. Whole or not at all: a crash leaves the one before. */
  set(id: string, kept: Kept): boolean {
    const file = this.file(id);
    const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
    try {
      if (!this.cipher.available()) return false;
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(tmp, this.cipher.encrypt(JSON.stringify(kept)));
      renameSync(tmp, file);
      return true;
    } catch {
      gone(tmp);
      return false;
    }
  }

  /**
   * Forgets every PC but these, and what a crash left half written. Never throws; says whether all of it is gone, so
   * the caller can try again.
   */
  keepOnly(ids: readonly string[]): boolean {
    let found: Dirent[];
    try {
      found = readdirSync(this.dir, { withFileTypes: true });
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT';
    }
    const keep = new Set(ids);
    let all = true;
    for (const f of found) {
      const own = f.isFile() && OWN.exec(f.name);
      if (own && (own[2] || !keep.has(own[1]!)) && !gone(path.join(this.dir, f.name))) all = false;
    }
    return all;
  }
}

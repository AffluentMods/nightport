// What a huddle's models made: the files in its Downloads folder (Nightport huddles\<run> huddle <n>),
// what each member's huddle chat left in its temporary artifacts folder, and the files each member
// wrote anywhere else during the huddle. The room lists them so I can look at a mockup without
// opening the hidden chats the guests work in. The room asks every few seconds, so in the background.
// Pure (paths and stats only), so it's unit tested.
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { HuddleFile } from '../shared/types';

const MAX = 200;
const key = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const inside = (dir: string, f: string) => {
  const rel = path.relative(dir, f);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

async function walk(dir: string, out: string[], depth = 0): Promise<void> {
  if (depth > 4 || out.length >= MAX) return;
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (out.length >= MAX) return;
    if (name.endsWith('.tmp')) continue;
    const abs = path.join(dir, name);
    try {
      const st = await stat(abs);
      if (st.isDirectory()) await walk(abs, out, depth + 1);
      else if (st.isFile()) out.push(abs);
    } catch {
      // Gone since.
    }
  }
}

export interface HuddleFileSources {
  /** The huddle's members, by the chat id the room shows. */
  members: number[];
  /** The huddle's shared folder in Downloads, or null (none yet, or no guest in it). */
  output: string | null;
  /** Each member's files written during the huddle, absolute. */
  written(member: number): string[];
  /** The member's own huddle chat folder (a guest's stand-in), or undefined for a chat taking part as itself. */
  runFolder(member: number): string | undefined;
  /** True for a file never shown (a key, a sign-in, .env). */
  refused(abs: string): Promise<boolean>;
}

/** Everything the huddle made, newest first, each with the members that wrote it (none: the shared folder's). */
export async function huddleFiles(s: HuddleFileSources): Promise<HuddleFile[]> {
  const by = new Map<string, { abs: string; by: Set<number> }>();
  const add = (abs: string, member?: number) => {
    const k = key(abs);
    const e = by.get(k) ?? { abs: path.resolve(abs), by: new Set<number>() };
    if (member !== undefined) e.by.add(member);
    by.set(k, e);
  };
  if (s.output) {
    const found: string[] = [];
    await walk(s.output, found);
    for (const f of found) add(f);
  }
  for (const m of s.members) {
    const run = s.runFolder(m);
    // What I attached is copied into files\: not something it made.
    const mine = run ? path.join(run, 'files') : null;
    if (run) {
      const left: string[] = [];
      await walk(path.join(run, 'artifacts'), left);
      for (const f of left) add(f, m);
    }
    for (const f of s.written(m)) if (!mine || !inside(mine, f)) add(f, m);
  }
  const out: HuddleFile[] = [];
  for (const e of by.values()) {
    if (out.length >= MAX) break;
    if (await s.refused(e.abs)) continue;
    try {
      const st = await stat(e.abs);
      if (!st.isFile()) continue;
      out.push({
        path: e.abs,
        name: path.basename(e.abs),
        size: st.size,
        modifiedAt: st.mtime.toISOString(),
        by: [...e.by].sort((a, b) => s.members.indexOf(a) - s.members.indexOf(b)),
      });
    } catch {
      // Gone since: not listed.
    }
  }
  return out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

/** Whether `file` is one of the listed ones (Windows paths match whatever their case). */
export const isListed = (files: readonly HuddleFile[], file: string): boolean =>
  files.some((f) => key(f.path) === key(file));

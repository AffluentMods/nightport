// The graph in the app. Everything a build needs from the disk and from long tables is read ahead of it,
// a little at a time (disk.ts, parsed.ts, edits.ts), so the build itself is short. One is made at a time,
// and only when somebody asks. No Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import { type Op, named } from '../slices';
import { type BuiltGraph, type LastGraph, TTL, changesOf, lastGraph, newGraph } from './build';
import { lastLook, lookApart } from './disk';
import { warmGraph } from './parsed';

/** How old a graph the models' tools get while chats work: what a chat just did is found after this at the latest. */
const TOOLS_REST = 30_000;
/** On a busy disk the project folders are waited for this long; what they hold is in the next graph then. */
const LOOK_MAX = 2000;
/** One nobody looked in yet is waited for longer, or its docs would be missing; not for ever, on a drive that is gone. */
const FIRST_LOOK_MAX = 10_000;

const pause = (ms: number) =>
  new Promise<void>((done) => {
    setTimeout(done, ms).unref();
  });

const rootsOf = (db: DatabaseSync): string[] =>
  (
    db.prepare("SELECT DISTINCT path FROM projects WHERE archived_at IS NULL AND path <> ''").all() as {
      path: string;
    }[]
  ).map((p) => p.path);

/** How long the last build held up the window, itself only. */
const took = new WeakMap<DatabaseSync, number>();
const building = new WeakMap<DatabaseSync, { run: Promise<BuiltGraph>; since: number }>();

/**
 * Makes a new graph; whoever asks while one is being made gets that one. With `all` not when something changed
 * since it was begun, which may be missing in it: then the next one.
 */
function build(db: DatabaseSync, op?: Op, all = false): Promise<BuiltGraph> {
  const underWay = building.get(db);
  if (underWay && all && underWay.since !== changesOf(db).all) {
    const next = () => build(db, op, true);
    return underWay.run.then(next, next);
  }
  if (underWay) return underWay.run;
  const since = changesOf(db);
  const run = (async () => {
    await warmGraph(db, op);
    await Promise.race([lookApart(rootsOf(db), op, since.at), pause(LOOK_MAX)]);
    // Asked again after each wait: a project may have been added meanwhile.
    const waited = new Set<string>();
    for (let unseen; (unseen = rootsOf(db).filter((r) => !lastLook(r) && !waited.has(r))).length; ) {
      for (const r of unseen) waited.add(r);
      await Promise.race([Promise.all(unseen.map((r) => lookApart([r], op))), pause(FIRST_LOOK_MAX)]);
    }
    const began = performance.now();
    const g = named(op, 'graph:build', () => newGraph(db, { looked: true }, since));
    took.set(db, performance.now() - began);
    return g;
  })().finally(() => building.delete(db));
  building.set(db, { run, since: since.all });
  return run;
}

const age = (last: LastGraph) => Date.now() - last.at;

/** For the models' tools. */
export async function toolGraph(db: DatabaseSync, op?: Op): Promise<BuiltGraph> {
  const last = lastGraph(db);
  return last && !last.gone && age(last) < TOOLS_REST ? last.g : build(db, op);
}

/** For the Brain's page: with everything that happened until now. */
export async function pageGraph(db: DatabaseSync, op?: Op): Promise<BuiltGraph> {
  const last = lastGraph(db);
  if (last && !last.gone && !last.changed && age(last) < TTL) return last.g;
  // While chats work the page asks again and again. Where a build takes long, there are fewer of them.
  const rest = Math.min(3000, 20 * (took.get(db) ?? 0));
  if (last && !last.gone && age(last) < rest) {
    const asked = Date.now();
    await pause(rest - age(last));
    const next = lastGraph(db);
    if (next && !next.gone && next.at > asked) return next.g;
  }
  return build(db, op, true);
}

/** For a click on something the page shows: the last graph when it is in there. Not an old one, which has old texts. */
export async function shownGraph(db: DatabaseSync, has: (g: BuiltGraph) => boolean, op?: Op): Promise<BuiltGraph> {
  const last = lastGraph(db);
  if (last && !last.gone && age(last) < TTL && (has(last.g) || !last.changed)) return last.g;
  return build(db, op);
}

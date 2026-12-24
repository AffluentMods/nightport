// What the graph reads in each project's folder: its own docs, and the media files saved in its assets folder.
// Both are kept between builds, and a doc's text is read again only when its size or time changed. The app looks
// without holding up the window, before a build (lookApart); the tool server and the tests look at once.
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import type { Dirent, Stats } from 'node:fs';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileKindOf } from '../shared/file-kinds';
import { type Op, named } from '../slices';
import { redactText } from '../store/redact';
import { countWords } from '../vault/links';
import { parseFrontMatter } from '../vault/markdown';
import { leadOf, outlineOf } from './build';

/** Docs read from each project's folder: these names at the top, and Markdown in docs\ (one level). */
const ROOT_DOCS =
  /^(readme|claude|agents|gemini|handoff|contributing|architecture|changelog|todo|plan|notes)(\.[a-z]+)?\.md$/i;
const DOC_DIRS = ['docs', 'doc', '.github'];
const MAX_DOCS = 30;
const MAX_DOC_BYTES = 400_000;
/** Saved assets read from one project's assets folder, at most, and how deep. */
const MAX_ASSETS = 400;
const ASSET_DEPTH = 4;
const MAX_ASSET_DIRS = 500;

/** The agent files first (CLAUDE.md, AGENTS.md), then the README, the other top docs, then docs\. */
export const docRank = (p: string) =>
  /^(claude|agents|gemini)\.md$/i.test(p)
    ? 0
    : /^readme/i.test(p)
      ? 1
      : /^handoff/i.test(p)
        ? 2
        : p.includes('/')
          ? 4
          : 3;

export interface ProjectDoc {
  /** Relative to the project, with forward slashes. */
  rel: string;
  /** Where it really is: the project's folder, or its docs folder, may be a link. */
  real: string;
  /** All of it, redacted. */
  text: string;
  mtime: number;
  words: number;
  heading: string | undefined;
  lead: string;
}

export interface SavedAsset {
  rel: string;
  mtime: number;
}

/** One look at the disk; what isn't there, or can't be read, is null. */
type Ask = { list: string } | { stat: string } | { read: string } | { real: string };
/** A walk that asks for one look after another, so the same one runs at once and without holding up the window. */
type Walk<T> = Generator<Ask, T, unknown>;

function* list(dir: string): Walk<Dirent[]> {
  return ((yield { list: dir }) as Dirent[] | null) ?? [];
}
function* statOf(file: string): Walk<Stats | null> {
  return (yield { stat: file }) as Stats | null;
}

function walkNow<T>(walk: Walk<T>): T {
  let step = walk.next();
  while (!step.done) {
    const ask = step.value;
    let found: unknown = null;
    try {
      if ('list' in ask) found = readdirSync(ask.list, { withFileTypes: true });
      else if ('stat' in ask) found = statSync(ask.stat);
      else if ('real' in ask) found = realpathSync.native(ask.real);
      else found = readFileSync(ask.read, 'utf8');
    } catch {
      // Not there.
    }
    step = walk.next(found);
  }
  return step.value;
}

async function walkApart<T>(walk: Walk<T>, op?: Op): Promise<T> {
  let found: unknown;
  for (;;) {
    const step = named(op, 'graph:docs', () => walk.next(found));
    if (step.done) return step.value;
    const ask = step.value;
    const look: Promise<unknown> =
      'list' in ask
        ? readdir(ask.list, { withFileTypes: true })
        : 'stat' in ask
          ? stat(ask.stat)
          : 'real' in ask
            ? realpath(ask.real)
            : readFile(ask.read, 'utf8');
    found = await look.catch(() => null);
  }
}

interface Kept {
  docsAt: number;
  docs: ProjectDoc[];
  /** What each doc was read from: another stamp means it changed. */
  read: Map<string, { stamp: string; doc: ProjectDoc }>;
  assetsAt: number;
  /** How long the assets are taken as they are. */
  assetsRest: number;
  assets: SavedAsset[];
}

const kept = new Map<string, Kept>();
function keptFor(root: string): Kept {
  let k = kept.get(root);
  if (!k)
    kept.set(
      root,
      (k = { docsAt: -Infinity, docs: [], read: new Map(), assetsAt: -Infinity, assetsRest: 0, assets: [] }),
    );
  return k;
}

function* docsIn(root: string, read: Kept['read']): Walk<Pick<Kept, 'docs' | 'read'>> {
  const rels: string[] = [];
  for (const e of yield* list(root)) if (e.isFile() && ROOT_DOCS.test(e.name)) rels.push(e.name);
  for (const d of DOC_DIRS)
    for (const e of yield* list(path.join(root, d)))
      if (e.isFile() && /\.md$/i.test(e.name) && !/^(pull_request_template|issue_template)/i.test(e.name))
        rels.push(`${d}/${e.name}`);
  const now: Kept['read'] = new Map();
  const folders = new Map<string, string>();
  for (const rel of rels.sort((a, b) => docRank(a) - docRank(b) || a.localeCompare(b)).slice(0, MAX_DOCS)) {
    const abs = path.join(root, ...rel.split('/'));
    const st = yield* statOf(abs);
    if (!st?.isFile() || st.size > MAX_DOC_BYTES) continue;
    const dir = path.dirname(abs);
    if (!folders.has(dir)) folders.set(dir, ((yield { real: dir }) as string | null) ?? dir);
    const real = path.join(folders.get(dir)!, path.basename(abs));
    const stamp = `${st.size}:${st.mtimeMs}`;
    const had = read.get(rel);
    if (had?.stamp === stamp) {
      now.set(rel, had.doc.real === real ? had : { stamp, doc: { ...had.doc, real } });
      continue;
    }
    const raw = (yield { read: abs }) as string | null;
    if (raw === null) continue;
    const text = redactText(raw).value;
    now.set(rel, {
      stamp,
      doc: {
        rel,
        real,
        text,
        mtime: st.mtimeMs,
        words: countWords(text),
        heading: outlineOf(parseFrontMatter(text).body, 1)[0]?.text,
        lead: leadOf(text),
      },
    });
  }
  return { docs: [...now.values()].map((d) => d.doc), read: now };
}

/** The media files in a project's assets folder (models, pictures, sounds), newest first, bounded. */
function* assetsIn(root: string): Walk<SavedAsset[]> {
  const out: SavedAsset[] = [];
  // Folders read, bounded too: a Unity-style tree has thousands of folders and few media files.
  let dirs = 0;
  function* into(dir: string, relDir: string, depth: number): Walk<void> {
    if (depth > ASSET_DEPTH || out.length >= MAX_ASSETS * 2 || ++dirs > MAX_ASSET_DIRS) return;
    for (const e of yield* list(dir)) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const rel = `${relDir}/${e.name}`;
      if (e.isDirectory()) yield* into(path.join(dir, e.name), rel, depth + 1);
      else if (e.isFile()) {
        const k = fileKindOf(rel);
        if (k !== 'asset_3d' && k !== 'asset_image' && k !== 'asset_audio') continue;
        const st = yield* statOf(path.join(dir, e.name));
        if (st) out.push({ rel, mtime: st.mtimeMs });
      }
    }
  }
  yield* into(path.join(root, 'assets'), 'assets', 1);
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, MAX_ASSETS);
}

/** In the app the docs that were just looked at are taken as they are for this long, unless something changed since. */
const DOCS_REST = 2000;
/** The assets for longer, and longer still where the walk is slow: a big tree is thousands of looks. */
const ASSETS_REST = 30_000;
const restAfter = (began: number) => Math.max(ASSETS_REST, 10 * (Date.now() - began));

/** A project's docs worth reading, looked at now. */
export function docsNow(root: string): readonly ProjectDoc[] {
  const k = keptFor(root);
  Object.assign(k, walkNow(docsIn(root, k.read)), { docsAt: Date.now() });
  return k.docs;
}

export function assetsNow(root: string): readonly SavedAsset[] {
  const k = keptFor(root);
  const now = Date.now();
  if (now - k.assetsAt >= k.assetsRest)
    Object.assign(k, { assets: walkNow(assetsIn(root)), assetsAt: now, assetsRest: restAfter(now) });
  return k.assets;
}

/** What the last look found, without another one; null when nobody looked there yet. */
export const lastLook = (root: string): Readonly<Pick<Kept, 'docs' | 'assets'>> | null => {
  const k = kept.get(root);
  return k && k.docsAt > -Infinity && k.assetsAt > -Infinity ? k : null;
};

const looking = new Map<string, Promise<void>>();

function lookIn(root: string, op: Op | undefined, changedAt: number): Promise<void> {
  const underWay = looking.get(root);
  if (underWay) return underWay;
  const look = (async () => {
    const k = keptFor(root);
    const now = Date.now();
    if (now - k.docsAt >= DOCS_REST || k.docsAt <= changedAt)
      Object.assign(k, await walkApart(docsIn(root, k.read), op), { docsAt: now });
    const then = Date.now();
    if (then - k.assetsAt < k.assetsRest) return;
    const assets = await walkApart(assetsIn(root), op);
    Object.assign(k, { assets, assetsAt: then, assetsRest: restAfter(then) });
  })().finally(() => looking.delete(root));
  looking.set(root, look);
  return look;
}

/** So long the next folder waits for this one: one on a drive that is gone may never answer. */
const NEXT_AFTER_MS = 500;

/** Looks in these folders again where the last look is old or from before the last change, one after the other, and past one that doesn't answer. */
export async function lookApart(roots: readonly string[], op?: Op, changedAt = -Infinity): Promise<void> {
  const slow: Promise<void>[] = [];
  for (const root of roots) {
    const before = looking.has(root);
    const look = lookIn(root, op, changedAt);
    // One that an earlier round still waits for isn't given more time here.
    if (!before && (await inTime(look))) continue;
    slow.push(look);
    look.catch(() => undefined);
  }
  await Promise.all(slow);
}

async function inTime(look: Promise<void>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((done) => {
    timer = setTimeout(() => done(false), NEXT_AFTER_MS);
  });
  try {
    return await Promise.race([look.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

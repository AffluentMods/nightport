// © 2026 Affluent Labs LLC. All rights reserved.
// The Roblox knowledge vault seed (electron/roblox/vault-template/) and generated craft layer
// (electron/roblox/craft.ts), bundled into the main-process build as plain text and seeded
// missing-only into a project folder so user and team edits are always preserved. No Electron
// imports, no private notes or media binaries.
import { existsSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BRIEFS_DIR, BRIEFS_README_MD, CRAFT_CARDS } from './craft';

/** Where the template's files go in a Roblox workspace: inside the agent-writable half of the vault. */
export const VAULT_TEMPLATE_ROOT = 'knowledge/agent';

/**
 * Files in dot folders, which bundler globs skip: `.archive/` holds bulk logs and is never
 * indexed by Obsidian or Brain cards. The README keeps the folder in git.
 */
export const VAULT_TEMPLATE_DOT_FILES: Readonly<Record<string, string>> = {
  '.archive/README.md':
    '# Bulk archive\n\nLarge machine logs and old monolithic notes, kept on disk for search from a terminal. Dot folders are not indexed, so nothing here slows the vault or turns up in card searches. Readable notes that are finished go in `90-archive/` instead.\n',
};

/** Turns bundler glob keys (`./vault-template/10-playbook/...`) into relative paths under the vault root. */
export function vaultTemplateFiles(files: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, content] of Object.entries(files)) {
    const rel = key.replace(/^\.\/vault-template\//, '');
    if (rel === key || rel.split('/').some((seg) => seg === '..' || seg === '')) continue;
    out[rel] = content;
  }
  return out;
}

/** The 152 bundled seed files, keyed by their relative path under `knowledge/agent/`. */
export function bundledVaultTemplate(): Record<string, string> {
  return vaultTemplateFiles(
    import.meta.glob('./vault-template/**/*.{md,base}', { query: '?raw', import: 'default', eager: true }) as Record<
      string,
      string
    >,
  );
}

/**
 * The complete agent-side Roblox knowledge pack relative to `VAULT_TEMPLATE_ROOT` (`knowledge/agent/`):
 * the 152 seed files, the 9 generated craft notes (`craft/*`), and `.archive/README.md`.
 * Contains no private notes and no binary media.
 */
export function robloxKnowledgePackFiles(): Record<string, string> {
  const out: Record<string, string> = {
    ...bundledVaultTemplate(),
    ...VAULT_TEMPLATE_DOT_FILES,
  };
  for (const [name, content] of Object.entries(CRAFT_CARDS)) out[`craft/${name}`] = content;
  return out;
}

export interface SeedKnowledgeResult {
  /** Paths (relative to repoDir, forward slashes) newly written during this run. */
  created: string[];
  /** Paths that already existed on disk and were left completely untouched. */
  preserved: string[];
  /** Total pack files evaluated. */
  total: number;
}

export interface SeedKnowledgeOptions {
  /** Include `docs/briefs/README.md` alongside `knowledge/agent/` (default true). */
  includeBriefsReadme?: boolean;
  /** Optional test hook invoked right before exclusive file creation to test concurrent EEXIST races. */
  onBeforeCreate?: (rel: string, destAbs: string) => void;
}

/** The owner's own notes and rules, wherever they are in a project. Never written to, and never in the index of the pack. */
export const isProtectedTarget = (relPosix: string): boolean => {
  const segs = relPosix
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.replace(/[. ]+$/, '').toLowerCase());
  if (segs.includes('00_human_rules')) return true;
  for (let i = 0; i + 1 < segs.length; i++) {
    if (segs[i] === 'knowledge' && segs[i + 1] === 'human') return true;
  }
  return false;
};

/** The folder the pack goes in, wherever the game is in its project. */
export const isPackPath = (relPosix: string): boolean =>
  `/${relPosix.replace(/\\/g, '/').toLowerCase()}/`.includes(`/${VAULT_TEMPLATE_ROOT}/`);

/** The kinds of notes to begin with, one of each. */
export const KNOWLEDGE_EXAMPLES = [
  'manifest',
  'craft-card',
  'rule-card',
  'pattern-card',
  'gotcha-card',
  'blueprint-card',
] as const;

/** How long it writes at a stretch before the window gets its turn. */
const SLICE_MS = 12;

const isInsideRealRoot = (realRoot: string, targetReal: string): boolean => {
  const rel = path.relative(realRoot, targetReal);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/**
 * Ensures every ancestor directory segment of `rel` exists as a real, non-symlink directory
 * strictly inside `realRoot` (refusing symlink/junction ancestors even inside the repo so seeds
 * cannot be redirected into `knowledge/human` or `00_Human_Rules` or outside the workspace).
 */
function ensureSafeParentDirs(root: string, realRoot: string, rel: string): string {
  const parts = rel.split('/');
  if (parts.some((seg) => !seg || seg === '.' || seg === '..')) {
    throw new Error(`Invalid seed path: ${rel}`);
  }
  const dirParts = parts.slice(0, -1);
  let cur = root;
  for (const seg of dirParts) {
    cur = path.join(cur, seg);
    let st;
    try {
      st = lstatSync(cur);
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') throw e;
      mkdirSync(cur);
      st = lstatSync(cur);
    }
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing to traverse symlink or junction while seeding: ${cur}`);
    }
    if (!st.isDirectory()) {
      throw new Error(`Expected directory while seeding: ${cur}`);
    }
    const realCur = realpathSync.native(cur);
    if (!isInsideRealRoot(realRoot, realCur)) {
      throw new Error(`Refusing to seed outside workspace: ${cur}`);
    }
    const realRel = path.relative(realRoot, realCur).replace(/\\/g, '/');
    if (isProtectedTarget(realRel)) {
      throw new Error(`Refusing to seed into protected owner folder: ${cur}`);
    }
  }
  return path.join(cur, parts[parts.length - 1]!);
}

/** Validates an existing or concurrently created file on EEXIST: must be a regular non-symlink file inside root. */
function assertRegularExistingFile(realRoot: string, abs: string): void {
  const st = lstatSync(abs);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`Refusing to use symlink or non-regular file while seeding: ${abs}`);
  }
  const realFile = realpathSync.native(abs);
  if (!isInsideRealRoot(realRoot, realFile)) {
    throw new Error(`Refusing to touch file outside workspace: ${abs}`);
  }
  const realRel = path.relative(realRoot, realFile).replace(/\\/g, '/');
  if (isProtectedTarget(realRel)) {
    throw new Error(`Refusing to touch protected owner file: ${abs}`);
  }
}

/**
 * Seeds the Roblox knowledge pack (152-file seed, generated craft notes, `.archive/README.md`, and
 * optionally `docs/briefs/README.md`) into `repoDir` in missing-only mode using exclusive create
 * (`wx`): existing and concurrently created regular files are preserved untouched, while any
 * symlink/junction ancestor (even inside the repo) or non-regular file target is refused. Seeds no
 * private notes and no media binaries.
 */
export function seedRobloxKnowledgeVault(repoDir: string, opts?: SeedKnowledgeOptions): SeedKnowledgeResult {
  const work = seeding(repoDir, opts);
  for (let step = work.next(); ; step = work.next()) if (step.done) return step.value;
}

/**
 * The same a little at a time, so that the window goes on while 163 files are written. `still` is asked before each
 * piece, and stops it by throwing: what was added until then stays, and the next run adds the rest.
 */
export async function seedRobloxKnowledgeSlowly(
  repoDir: string,
  still: () => void,
  opts?: SeedKnowledgeOptions,
): Promise<SeedKnowledgeResult> {
  const work = seeding(repoDir, opts);
  for (;;) {
    still();
    const ends = performance.now() + SLICE_MS;
    do {
      const step = work.next();
      if (step.done) return step.value;
    } while (performance.now() < ends);
    await new Promise<void>((turn) => setImmediate(turn));
  }
}

const packEntries = (opts?: SeedKnowledgeOptions): [string, string][] => [
  ...Object.entries(robloxKnowledgePackFiles()).map(([rel, text]): [string, string] => [
    `${VAULT_TEMPLATE_ROOT}/${rel}`,
    text,
  ]),
  ...(opts?.includeBriefsReadme === false ? [] : [[`${BRIEFS_DIR}/README.md`, BRIEFS_README_MD] as [string, string]]),
];

export interface KnowledgePlan {
  /** What the pack has and the project doesn't, relative to it. */
  missing: string[];
  /** What is there already. It stays as it is, edited or not. */
  kept: string[];
  /** Why nothing can be added: a link, or something else in the way. The first one found. */
  blocked: { file: string; why: 'link' | 'taken' } | null;
}

/** What seeding would do. Looks at names and kinds only: nothing is written, and no note is opened. */
export function planRobloxKnowledge(repoDir: string): KnowledgePlan {
  const plan: KnowledgePlan = { missing: [], kept: [], blocked: null };
  const kinds = new Map<string, 'folder' | 'file' | 'link' | 'none' | 'other'>();
  const kind = (rel: string) => {
    let is = kinds.get(rel);
    if (is === undefined) {
      const st = lstatSync(path.join(repoDir, rel), { throwIfNoEntry: false });
      if (!st) is = 'none';
      else if (st.isSymbolicLink()) is = 'link';
      else is = st.isDirectory() ? 'folder' : st.isFile() ? 'file' : 'other';
      kinds.set(rel, is);
    }
    return is;
  };
  for (const [rel] of packEntries()) {
    const parts = rel.split('/');
    let is: ReturnType<typeof kind> = 'folder';
    // Down to it, a folder at a time: under one that isn't there nothing is.
    for (let n = 1; n <= parts.length && is === 'folder'; n++) {
      const at = parts.slice(0, n).join('/');
      is = kind(at);
      const wanted = n < parts.length ? 'folder' : 'file';
      if (is === 'none' || is === wanted) continue;
      plan.blocked = { file: at, why: is === 'link' ? 'link' : 'taken' };
      return plan;
    }
    (is === 'none' ? plan.missing : plan.kept).push(rel);
  }
  return plan;
}

function* seeding(repoDir: string, opts?: SeedKnowledgeOptions): Generator<void, SeedKnowledgeResult> {
  const root = path.resolve(repoDir);
  if (!existsSync(root)) mkdirSync(root, { recursive: true });
  const rootStat = lstatSync(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error(`Refusing to seed into symlink or non-directory workspace root: ${root}`);
  }
  const realRoot = realpathSync.native(root);

  const entries = packEntries(opts);
  const created: string[] = [];
  const preserved: string[] = [];
  for (const [rel, content] of entries) {
    if (isProtectedTarget(rel)) throw new Error(`Refusing to seed protected path: ${rel}`);
    const abs = ensureSafeParentDirs(root, realRoot, rel);
    opts?.onBeforeCreate?.(rel, abs);
    try {
      writeFileSync(abs, content, { encoding: 'utf8', flag: 'wx' });
      created.push(rel);
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code !== 'EEXIST') throw e;
      assertRegularExistingFile(realRoot, abs);
      preserved.push(rel);
    }
    yield;
  }
  return { created, preserved, total: entries.length };
}

// Which edition a build is, and which edition layer it uses (electron/edition-layer.ts). Public when
// NIGHTPORT_EDITION=public, or when there is no electron/private (the public repo has none).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { neutralWordsPlugin } from './scripts/release/neutral-words.mjs';

const ROOT = import.meta.dirname;
const PRIVATE_LAYER = path.join(ROOT, 'electron', 'private', 'layer.ts');

export const EDITION: 'public' | 'private' =
  process.env.NIGHTPORT_EDITION === 'public' || !existsSync(PRIVATE_LAYER) ? 'public' : 'private';

/** For the public build: the person the app works for is "the user", never a name (scripts/release/neutral-words.mjs). */
export const EDITION_PLUGINS = EDITION === 'public' ? [neutralWordsPlugin()] : [];

export const LAYER_ALIAS = {
  '#edition-layer': EDITION === 'private' ? PRIVATE_LAYER : path.join(ROOT, 'electron', 'public-layer.ts'),
};

/** The page's side: the real model logos in the private edition, plain marks otherwise. */
export const PAGE_ALIAS = {
  '#vendor-logos':
    EDITION === 'private' && existsSync(path.join(ROOT, 'src', 'private', 'vendorLogos.tsx'))
      ? path.join(ROOT, 'src', 'private', 'vendorLogos.tsx')
      : path.join(ROOT, 'src', 'vendorLogos.public.tsx'),
};

/** Finds an installed package directory by walking up node_modules, matching Node's own resolution. */
function findPackageDir(startDir: string, name: string): string | null {
  let dir = path.resolve(startDir);
  while (true) {
    const pkgDir = path.join(dir, 'node_modules', name);
    if (existsSync(path.join(pkgDir, 'package.json'))) return pkgDir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Every installed package the given runtime roots need (dependencies, peers, and installed optional
 * ones), mapped from package name to its directory on disk. Walks upward so git worktrees whose
 * local node_modules only hold Vite/Vitest caches still copy the real SDKs from the repo root, and
 * throws if any required root package is missing instead of silently shipping a broken build.
 */
export function resolveRuntimePackages(root: string, roots: readonly string[]): Map<string, string> {
  const resolved = new Map<string, string>();
  const queue: { name: string; fromDir: string; required: boolean }[] = roots.map((name) => ({
    name,
    fromDir: root,
    required: true,
  }));
  while (queue.length) {
    const item = queue.shift()!;
    if (resolved.has(item.name)) continue;
    const pkgDir = findPackageDir(item.fromDir, item.name) ?? findPackageDir(root, item.name);
    if (!pkgDir) {
      if (item.required) {
        throw new Error(
          `Missing required runtime package "${item.name}" starting from ${root}. Run npm ci or build from a checkout with node_modules.`,
        );
      }
      continue;
    }
    resolved.set(item.name, pkgDir);
    const pkg = JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8')) as Record<
      string,
      Record<string, string> | undefined
    >;
    for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies })) {
      if (!resolved.has(dep)) queue.push({ name: dep, fromDir: pkgDir, required: false });
    }
  }
  return new Map([...resolved.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

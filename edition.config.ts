// Which edition a build is, and which edition layer it uses (electron/edition-layer.ts). Public when
// NIGHTPORT_EDITION=public, or when there is no electron/private (the public repo has none).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { neutralWordsPlugin } from './scripts/release/neutral-words.mjs';

const ROOT = import.meta.dirname;
const PRIVATE_LAYER = path.join(ROOT, 'electron', 'private', 'layer.ts');
const PRIVATE_RUNTIME = path.join(ROOT, 'electron', 'private', 'runtime-packages.json');

export const EDITION: 'public' | 'private' =
  process.env.NIGHTPORT_EDITION === 'public' || !existsSync(PRIVATE_LAYER) ? 'public' : 'private';

/**
 * True for official release builds produced by scripts/release/build-*.{ps1,sh}
 * (NIGHTPORT_OFFICIAL=1), and for the private edition, which only the user builds for their own use and
 * whose MCP sign-ins rely on the hosted client document. Community and source builds of the public
 * edition are false and never contact Affluent Labs servers (no update checks, no hosted OAuth
 * client metadata URL).
 */
export const OFFICIAL_BUILD: boolean = process.env.NIGHTPORT_OFFICIAL === '1' || EDITION === 'private';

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
export function resolveRuntimePackages(
  root: string,
  roots: readonly string[],
  skip: (name: string) => boolean = () => false,
): Map<string, string> {
  const resolved = new Map<string, string>();
  const queue: { name: string; fromDir: string; required: boolean }[] = roots.map((name) => ({
    name,
    fromDir: root,
    required: true,
  }));
  while (queue.length) {
    const item = queue.shift()!;
    if (resolved.has(item.name) || (!item.required && skip(item.name))) continue;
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

/**
 * Packages the main process loads from node_modules at run time instead of bundling: the SDKs find
 * their native programs relative to their own folders. Both editions ship the Codex SDK. Only the
 * private edition ships the packages listed in electron/private/runtime-packages.json (the Claude
 * Agent SDK, which is not open source); the public edition drives Claude Code with its own client
 * (electron/subscriptions/claude-cli.ts).
 */
export const RUNTIME_PACKAGES: readonly string[] = [
  '@openai/codex-sdk',
  'node-pty',
  ...(EDITION === 'private' && existsSync(PRIVATE_RUNTIME)
    ? (JSON.parse(readFileSync(PRIVATE_RUNTIME, 'utf8')) as string[])
    : []),
];

/**
 * The programs the SDKs run: the private build ships them; the public build runs the ones the
 * person installed (electron/subscriptions/exe.ts), so it ships only the Codex SDK's own code.
 */
export const isCliProgram = (name: string) =>
  name === '@openai/codex' || (name.startsWith('@openai/codex-') && name !== '@openai/codex-sdk');

/** Needed to compile node-pty and never to run it. */
export const isBuildOnly = (name: string) => name === 'node-addon-api';

/**
 * Whether a file of a runtime package goes into the app. All of it, but for node-pty, which comes with
 * its sources, debug symbols and every system's native files (64 MB): of that, only what runs on the
 * system the app is packaged for.
 */
export function shipsFile(name: string, file: string, platform: string, arch: string): boolean {
  if (name !== 'node-pty') return true;
  const at = file.replaceAll('\\', '/');
  if (['', 'package.json', 'LICENSE', 'lib'].includes(at)) return true;
  if (at.startsWith('lib/')) return !/\.(test\.js|map)$/i.test(at) && !/testUtils/.test(at);
  const native = platform === 'linux' ? 'build/Release' : `prebuilds/${platform}-${arch}`;
  // The folders on the way to it.
  if (`${native}/`.startsWith(`${at}/`)) return true;
  if (!at.startsWith(`${native}/`)) return false;
  const inside = at.slice(native.length + 1);
  // On Windows its own console host and nothing of the older one (electron/terminal/terminals.ts).
  return platform === 'win32'
    ? /^(conpty\.node|conpty(\/(conpty\.dll|OpenConsole\.exe))?)$/i.test(inside)
    : ['pty.node', 'spawn-helper'].includes(inside);
}

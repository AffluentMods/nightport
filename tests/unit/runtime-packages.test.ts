import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveRuntimePackages } from '../../edition.config';

const dirs: string[] = [];

function tempTree(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'np-runtime-pkgs-'));
  dirs.push(dir);
  return dir;
}

function writePkg(root: string, name: string, manifest: Record<string, unknown>): string {
  const dir = path.join(root, 'node_modules', ...name.split('/'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', ...manifest }));
  return dir;
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('resolveRuntimePackages', () => {
  it('walks up past a worktree node_modules cache folder to find parent repo packages and their deps', () => {
    const repo = tempTree();
    const sdkDir = writePkg(repo, '@scope/sdk', {
      dependencies: { 'dep-a': '^1.0.0' },
      optionalDependencies: { 'missing-opt': '^1.0.0', 'present-opt': '^1.0.0' },
    });
    const depADir = writePkg(repo, 'dep-a', {});
    const optDir = writePkg(repo, 'present-opt', {});

    // Simulates a git worktree whose local node_modules only has Vite/Vitest cache folders.
    const worktree = path.join(repo, '.claude', 'worktrees', 'sample');
    mkdirSync(path.join(worktree, 'node_modules', '.vite'), { recursive: true });

    const resolved = resolveRuntimePackages(worktree, ['@scope/sdk']);
    expect([...resolved.entries()]).toEqual([
      ['@scope/sdk', sdkDir],
      ['dep-a', depADir],
      ['present-opt', optDir],
    ]);
  });

  it('throws when a required runtime root package is missing instead of silently returning empty', () => {
    const repo = tempTree();
    mkdirSync(path.join(repo, 'node_modules', '.vite'), { recursive: true });

    expect(() => resolveRuntimePackages(repo, ['@scope/missing-sdk'])).toThrow(/Missing required runtime package/);
  });

  it('returns an empty map when no runtime roots are requested (public edition)', () => {
    const repo = tempTree();
    expect(resolveRuntimePackages(repo, []).size).toBe(0);
  });
});

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EDITION, isCliProgram, resolveRuntimePackages, RUNTIME_PACKAGES } from '../../edition.config';

const ROOT = path.resolve(__dirname, '..', '..');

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

  it('returns an empty map when no runtime roots are requested', () => {
    const repo = tempTree();
    expect(resolveRuntimePackages(repo, []).size).toBe(0);
  });

  it('the public build keeps the Codex SDK but skips the programs it would bundle', () => {
    const repo = tempTree();
    const codexSdk = writePkg(repo, '@openai/codex-sdk', { dependencies: { '@openai/codex': '1.0.0' } });
    writePkg(repo, '@openai/codex', { optionalDependencies: { '@openai/codex-win32-x64': '1.0.0' } });
    writePkg(repo, '@openai/codex-win32-x64', {});

    const roots = ['@openai/codex-sdk'];
    expect([...resolveRuntimePackages(repo, roots, isCliProgram).entries()]).toEqual([['@openai/codex-sdk', codexSdk]]);
    // The private build ships everything.
    expect(resolveRuntimePackages(repo, roots).size).toBe(3);
  });

  it('isCliProgram names only the programs, never the SDKs', () => {
    expect(isCliProgram('@openai/codex-sdk')).toBe(false);
    expect(isCliProgram('@openai/codex')).toBe(true);
    expect(isCliProgram('@openai/codex-linux-x64')).toBe(true);
    expect(isCliProgram('@scope/other-sdk-win32-x64')).toBe(false);
  });

  it('the public edition ships only the Codex SDK; the private one adds its own packages, all installed', () => {
    expect(RUNTIME_PACKAGES[0]).toBe('@openai/codex-sdk');
    if (EDITION === 'public') expect(RUNTIME_PACKAGES).toEqual(['@openai/codex-sdk', 'node-pty']);
    else {
      expect(RUNTIME_PACKAGES.length).toBeGreaterThan(1);
      expect(() => resolveRuntimePackages(ROOT, RUNTIME_PACKAGES)).not.toThrow();
    }
  });
});

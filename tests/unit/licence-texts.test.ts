import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { licenceTexts } from '../../scripts/release/licence-texts.mjs';

// The licences that go into the app's package: every npm package it runs on, and none of the tools it is
// built with.
let root: string;
const pkg = (at: string, files: Record<string, string>) => {
  mkdirSync(path.join(root, at), { recursive: true });
  for (const [name, text] of Object.entries({ 'package.json': '{}', ...files }))
    writeFileSync(path.join(root, at, name), text);
};
const lock = {
  '': {
    dependencies: { a: '1', bare: '4', private: '6' },
    devDependencies: { tool: '5' },
    optionalDependencies: { 'other-system': '7' },
  },
  'node_modules/a': {
    version: '1.0.0',
    dependencies: { '@s/b': '2', c: '3' },
    peerDependencies: { bare: '4', extra: '8' },
    peerDependenciesMeta: { extra: { optional: true } },
  },
  'node_modules/@s/b': { version: '2.0.0', dependencies: { c: '3' } },
  'node_modules/a/node_modules/c': { version: '3.0.0' },
  'node_modules/c': { version: '3.5.0', dependencies: { a: '1' } },
  'node_modules/bare': { version: '4.0.0', license: 'ISC' },
  // What a tool needs too has no mark of its own when a private package brings it: only the walk tells.
  'node_modules/tool': { version: '5.0.0', dev: true, dependencies: { private: '6' } },
  'node_modules/private': { version: '6.0.0' },
  'node_modules/other-system': { version: '7.0.0', optional: true },
  'node_modules/extra': { version: '8.0.0', dev: true },
};
const writeLock = (at: string) => writeFileSync(path.join(at, 'package-lock.json'), JSON.stringify({ packages: lock }));

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'np-licences-'));
  pkg('node_modules/a', { LICENSE: 'MIT, by A\r\n', 'index.js': '' });
  pkg('node_modules/@s/b', { 'license.md': 'MIT, by B', NOTICE: 'Mind this.' });
  pkg('node_modules/a/node_modules/c', { LICENSE: 'MIT, by A' });
  pkg('node_modules/c', {
    LICENSE: 'MIT, by C',
    THIRD_PARTY_NOTICES: 'Parts by D.',
    'license-update.mjs': 'the script that writes it',
  });
  pkg('node_modules/bare', {});
  pkg('node_modules/tool', { LICENSE: 'A tool' });
  pkg('node_modules/private', { LICENSE: 'Closed' });
  pkg('node_modules/extra', { LICENSE: 'Extra' });
  writeLock(root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the licences in the package', () => {
  it('has each package the app runs on, and a text two share once', () => {
    const text = licenceTexts(root);
    expect(text).toContain('a 1.0.0\nc 3.0.0\n');
    expect(text.match(/^MIT, by A$/gm)).toHaveLength(1);
    expect(text).toMatch(/@s\/b 2\.0\.0\n-+\n\nMIT, by B\n\nMind this\./);
    // The other c, which @s/b gets.
    expect(text).toMatch(/c 3\.5\.0\n-+\n\nMIT, by C/);
    expect(text).toContain('Licence: ISC (the package comes without a licence file)');
    expect(text).toContain('Closed');
  });

  it('leaves out tools, what is made for another system, and what this edition does not ship', () => {
    const text = licenceTexts(root, (name, own) => own && name === 'private');
    for (const no of ['A tool', 'Extra', 'other-system', 'Closed']) expect(text).not.toContain(no);
  });

  it('takes the notices about parts by others along, and not a script named after the licence', () => {
    const text = licenceTexts(root);
    expect(text).toMatch(/c 3\.5\.0\n-+\n\nMIT, by C\n\nParts by D\./);
    expect(text).not.toContain('the script that writes it');
  });

  it('names what others built into theirs, and stops the build at one whose licence is not at hand', () => {
    const sources = [
      '../src/index.ts',
      '../node_modules/.pnpm/in@1/node_modules/in/lib/a.js',
      '../node_modules/@s/b/b.js',
    ];
    pkg('node_modules/bare', { 'index.js.map': JSON.stringify({ sources }) });
    expect(() => licenceTexts(root)).toThrow('bare has in built into it');
    const line = '-'.repeat(80);
    pkg('scripts/release', {
      'built-in-licences.txt': `Words.\n\n${line}\nin\nother\n${line}\n\nMIT, by In\n\n${line}\nunused\n${line}\n\nNo\n`,
    });
    const text = licenceTexts(root);
    expect(text).toMatch(/in \(in bare\)\n-+\n\nMIT, by In\n/);
    for (const no of ['other (in', 'unused', '@s/b (in']) expect(text).not.toContain(no);
  });

  it('finds the packages of a worktree in the folder further up, and stops the build when one is missing', () => {
    const worktree = path.join(root, '.claude', 'worktrees', 'one');
    mkdirSync(worktree, { recursive: true });
    writeLock(worktree);
    expect(licenceTexts(worktree)).toBe(licenceTexts(root));
    rmSync(path.join(root, 'node_modules', 'c'), { recursive: true });
    expect(() => licenceTexts(root)).toThrow('c 3.5.0 is not installed');
  });
});

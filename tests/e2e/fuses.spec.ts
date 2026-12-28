import { expect, test } from '@playwright/test';
import { extractFile, listPackage } from '@electron/asar';
import { FuseState, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PUBLIC, ROOT } from './helpers';

// The package made on this system.
const OUT = path.join(ROOT, 'out', `Nightport-${process.platform}-${process.arch}`);
const MAC = process.platform === 'darwin';
const EXE = path.join(OUT, MAC ? 'Nightport.app' : process.platform === 'win32' ? 'Nightport.exe' : 'Nightport');
const RESOURCES = MAC ? path.join(EXE, 'Contents', 'Resources') : path.join(OUT, 'resources');
const ASAR = path.join(RESOURCES, 'app.asar');
const UNPACKED_NM = path.join(RESOURCES, 'app.asar.unpacked', 'node_modules');

test('the packaged exe has the security fuses set', async () => {
  expect(existsSync(EXE), `${EXE} missing: run npm run package first`).toBe(true);
  const wire = await getCurrentFuseWire(EXE);
  expect(wire[FuseV1Options.RunAsNode]).toBe(FuseState.DISABLE);
  expect(wire[FuseV1Options.EnableNodeOptionsEnvironmentVariable]).toBe(FuseState.DISABLE);
  expect(wire[FuseV1Options.EnableNodeCliInspectArguments]).toBe(FuseState.DISABLE);
  expect(wire[FuseV1Options.OnlyLoadAppFromAsar]).toBe(FuseState.ENABLE);
  expect(wire[FuseV1Options.EnableEmbeddedAsarIntegrityValidation]).toBe(FuseState.ENABLE);
  expect(wire[FuseV1Options.EnableCookieEncryption]).toBe(FuseState.ENABLE);
});

test('the package carries the licence, what others made, and the licences of the npm packages', () => {
  const read = (name: string) => readFileSync(path.join(RESOURCES, name), 'utf8');
  expect(read('LICENSE')).toContain('GNU GENERAL PUBLIC LICENSE');
  expect(read('THIRD_PARTY_NOTICES.md')).toContain('ICBM152');
  const npm = read('THIRD_PARTY_LICENSES.txt');
  for (const name of ['react', '@openai/codex-sdk', 'three', 'mermaid'])
    expect(npm, name).toMatch(new RegExp(`^${name.replace('/', '\\/')} \\d`, 'm'));
  expect(npm).toContain('Permission is hereby granted, free of charge');
  if (PUBLIC) {
    // What only the private edition uses isn't in the public list, nor in the package.
    expect(npm).not.toContain('claude-agent-sdk');
    expect(npm).not.toMatch(/^undici \d/m);
    const files = listPackage(ASAR, { isPack: false }).map((f) => f.replaceAll('\\', '/'));
    expect(files.filter((f) => f.includes('/node_modules/undici/'))).toEqual([]);
  }
});

test('the public edition ships the Codex SDK alone; the private one adds the Claude Agent SDK and both programs', () => {
  expect(existsSync(ASAR), `${ASAR} missing: run npm run package first`).toBe(true);
  const files = listPackage(ASAR, { isPack: false }).map((f) => f.replaceAll('\\', '/'));
  const has = (pkg: RegExp) => files.some((f) => pkg.test(f));
  // The Claude Agent SDK and its platform packages (with Claude Code inside).
  const agentSdk = /\/node_modules\/@anthropic-ai\/claude-agent-sdk(-[^/]+)?\//;
  const programs = files.filter((f) =>
    /\/node_modules\/(@anthropic-ai\/claude-agent-sdk-[^/]+|@openai\/codex(-(?!sdk\/)[^/]+)?)\/package\.json$/.test(f),
  );

  expect(has(/\/node_modules\/@openai\/codex-sdk\/package\.json$/), 'app.asar is missing @openai/codex-sdk').toBe(true);
  if (PUBLIC) {
    // Claude Code runs through Nightport's own client (electron/subscriptions/claude-cli.ts), and the
    // programs are the ones the person installed (electron/subscriptions/exe.ts).
    expect(has(agentSdk), 'public app.asar must not ship the Claude Agent SDK').toBe(false);
    expect(
      extractFile(ASAR, 'package.json').toString(),
      "public app.asar's package.json must not name the Claude Agent SDK",
    ).not.toContain('claude-agent-sdk');
    expect(programs, 'public app.asar must not ship the Claude Code or Codex programs').toEqual([]);
  } else {
    expect(
      has(/\/node_modules\/@anthropic-ai\/claude-agent-sdk\/package\.json$/),
      'private app.asar is missing the Claude Agent SDK',
    ).toBe(true);
    expect(programs.length, 'private app.asar is missing the Claude Code and Codex programs').toBeGreaterThan(0);
    expect(existsSync(UNPACKED_NM), `${UNPACKED_NM} missing: native SDK binaries were not unpacked`).toBe(true);
  }
});

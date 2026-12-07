import { expect, test } from '@playwright/test';
import { listPackage } from '@electron/asar';
import { FuseState, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers';

const OUT = path.join(ROOT, 'out', 'Nightport-win32-x64');
const EXE = path.join(OUT, 'Nightport.exe');
const ASAR = path.join(OUT, 'resources', 'app.asar');
const UNPACKED_NM = path.join(OUT, 'resources', 'app.asar.unpacked', 'node_modules');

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

test('the packaged app.asar includes the subscription SDKs in the private edition and omits them in the public one', () => {
  expect(existsSync(ASAR), `${ASAR} missing: run npm run package first`).toBe(true);
  const files = listPackage(ASAR, { isPack: false }).map((f) => f.replaceAll('\\', '/'));
  const isPublic =
    process.env.NIGHTPORT_EDITION === 'public' || !existsSync(path.join(ROOT, 'electron', 'private', 'layer.ts'));
  const hasClaude = files.some((f) => f.endsWith('/node_modules/@anthropic-ai/claude-agent-sdk/package.json'));
  const hasCodex = files.some((f) => f.endsWith('/node_modules/@openai/codex-sdk/package.json'));

  if (isPublic) {
    expect(hasClaude, 'public app.asar must not ship @anthropic-ai/claude-agent-sdk').toBe(false);
    expect(hasCodex, 'public app.asar must not ship @openai/codex-sdk').toBe(false);
  } else {
    expect(hasClaude, 'private app.asar is missing @anthropic-ai/claude-agent-sdk').toBe(true);
    expect(hasCodex, 'private app.asar is missing @openai/codex-sdk').toBe(true);
    expect(existsSync(UNPACKED_NM), `${UNPACKED_NM} missing: native SDK binaries were not unpacked`).toBe(true);
  }
});

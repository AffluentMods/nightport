import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs release script with no types
import { buildManifest } from '../../scripts/release/sign-manifest.mjs';

const dir = mkdtempSync(path.join(os.tmpdir(), 'np-sign-'));
const file = (name: string) => {
  const p = path.join(dir, name);
  writeFileSync(p, `bytes of ${name}`);
  return p;
};

describe('sign-manifest release files', () => {
  it('lists the .deb for the download page beside the AppImage', async () => {
    const m = await buildManifest({
      version: '1.2.69',
      build: 69,
      notes: 'Notes.',
      critical: false,
      files: {
        windows: file('Nightport-1.2.69-Setup-x64.exe'),
        linux: file('Nightport-1.2.69-x86_64.AppImage'),
        'linux-deb': file('nightport_1.2.69_amd64.deb'),
      },
    });
    expect(Object.keys(m.platforms)).toEqual(['windows', 'linux', 'linux-deb']);
    expect(m.platforms['linux-deb'].url).toMatch(/\/downloads\/nightport_1\.2\.69_amd64\.deb$/);
  });

  it('refuses a file of the wrong kind for its platform', async () => {
    await expect(
      buildManifest({ version: '1.2.69', build: 69, notes: 'N', files: { 'linux-deb': file('x.AppImage') } }),
    ).rejects.toThrow('not a linux-deb release file');
  });
});

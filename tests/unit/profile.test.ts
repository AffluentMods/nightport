import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_NAME, ProfileStore } from '../../electron/profile';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { inVault, obsidianVaults } from '../../electron/vault/obsidian';

// How I appear in Nightport, and which folders Obsidian knows as vaults.

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'nightport-profile-'));

describe('the profile', () => {
  it('starts as the user with no picture, and keeps a name and a picture once set', () => {
    const dir = tmp();
    const store = new Store(openDatabase(':memory:'));
    const p = new ProfileStore(store, path.join(dir, 'profile'));
    expect(p.get()).toEqual({ name: DEFAULT_NAME, picture: null });
    p.setName('  Captain  ');
    p.setPicture(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(p.get().name).toBe('Captain');
    expect(p.get().picture).toBe('data:image/png;base64,iVBORw==');
    // Another store over the same database and folder sees the same.
    expect(new ProfileStore(store, path.join(dir, 'profile')).get().name).toBe('Captain');
    p.removePicture();
    expect(p.get().picture).toBeNull();
    expect(existsSync(path.join(dir, 'profile', 'picture.png'))).toBe(false);
  });
});

describe("Obsidian's vaults", () => {
  it('reads the vault folders from its list, and none when it has no list', () => {
    const dir = tmp();
    const file = path.join(dir, 'obsidian.json');
    expect(obsidianVaults(file)).toEqual([]);
    writeFileSync(
      file,
      JSON.stringify({
        vaults: { a1: { path: 'C:\\Notes', ts: 1 }, b2: { path: 'D:\\Work\\Vault', open: true }, c3: {} },
      }),
    );
    expect(obsidianVaults(file)).toEqual(['C:\\Notes', 'D:\\Work\\Vault']);
    writeFileSync(file, '{not json');
    expect(obsidianVaults(file)).toBeNull();
    mkdirSync(path.join(dir, 'folder.json'));
    expect(obsidianVaults(path.join(dir, 'folder.json'))).toBeNull();
  });

  it('knows a file is in a vault only when it is the vault or under it', () => {
    const vault = path.join(tmp(), 'Nightport');
    expect(inVault(path.join(vault, 'Home.md'), [vault])).toBe(true);
    expect(inVault(vault, [vault])).toBe(true);
    expect(inVault(`${vault}-old${path.sep}Home.md`, [vault])).toBe(false);
    expect(inVault(path.join(vault, 'Home.md'), [])).toBe(false);
    if (process.platform === 'win32') expect(inVault(path.join(vault.toUpperCase(), 'Home.md'), [vault])).toBe(true);
  });
});

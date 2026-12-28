import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assetFile, assetUses, copyAssetTo } from '../../electron/assets/asset-actions';
import { runGit } from '../../electron/git';

let dir: string;
const at = (...rel: string[]) => path.join(dir, ...rel);
const put = (rel: string, text: string) => {
  mkdirSync(path.dirname(at(rel)), { recursive: true });
  writeFileSync(at(rel), text);
};
const git = async (cwd: string, args: string[]) => (await runGit(args, { cwd })).stdout;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'np-asset-actions-'));
  put('game/assets/ui/heart.png', 'heart');
  mkdirSync(at('site'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('an asset on this PC', () => {
  it('is only ever a media file really inside the assets folder', () => {
    put('game/secret.png', 'x');
    put('game/assets/keys.txt', 'x');
    expect(path.basename(assetFile(at('game'), 'assets/ui/heart.png'))).toBe('heart.png');
    for (const no of ['secret.png', 'assets/../secret.png', 'assets/keys.txt', 'assets/gone.png', 'assets'])
      expect(() => assetFile(at('game'), no), no).toThrow("isn't in the project's assets folder");
  });
});

describe('where an asset is used', () => {
  it('names the files that name it, not its licence notes or what git ignores', async () => {
    await git(at('game'), ['init', '-q']);
    put('game/.gitignore', 'build\n');
    put('game/build/out.js', "load('heart.png')");
    put('game/assets/provenance.md', '`assets/ui/heart.png`');
    expect(await assetUses(at('game'), 'assets/ui/heart.png', git)).toEqual({ known: true, files: [], more: 0 });
    put('game/src/hud.js', "load('assets/ui/heart.png')");
    expect(await assetUses(at('game'), 'assets/ui/heart.png', git)).toEqual({
      known: true,
      files: ['src/hud.js'],
      more: 0,
    });
    for (let i = 0; i < 6; i++) put(`game/src/page-${i}.js`, 'heart.png');
    const many = await assetUses(at('game'), 'assets/ui/heart.png', git);
    expect(many.files).toHaveLength(5);
    expect(many.more).toBe(2);
  });

  it('takes a name as plain words, not as a pattern or an option', async () => {
    await git(at('game'), ['init', '-q']);
    put('game/assets/-e.png', 'x');
    put('game/a.js', 'heartXpng');
    expect((await assetUses(at('game'), 'assets/ui/heart.png', git)).files).toEqual([]);
    put('game/b.js', 'see -e.png');
    expect((await assetUses(at('game'), 'assets/-e.png', git)).files).toEqual(['b.js']);
  });

  it("says it can't tell without git", async () => {
    expect((await assetUses(at('game'), 'assets/ui/heart.png', git)).known).toBe(false);
  });
});

describe('copying an asset to another project', () => {
  const copy = () => copyAssetTo({ name: 'Harbor', path: at('game') }, 'assets/ui/heart.png', { path: at('site') });
  const notes = () => readFileSync(at('site/assets/provenance.md'), 'utf8');

  it('puts it in the same place and says where it came from', async () => {
    expect(await copy()).toEqual({ relPath: 'assets/ui/heart.png' });
    expect(readFileSync(at('site/assets/ui/heart.png'), 'utf8')).toBe('heart');
    expect(notes()).toContain('Copied from Harbor | Not recorded');
  });

  it('shares a video twice without making duplicates or changing its source', async () => {
    put('game/assets/clips/demo.mp4', 'video');
    const share = () => copyAssetTo({ name: 'Demo', path: at('game') }, 'assets/clips/demo.mp4', { path: at('site') });
    expect(await share()).toEqual({ relPath: 'assets/clips/demo.mp4' });
    expect(await share()).toEqual({ relPath: 'assets/clips/demo.mp4' });
    expect(readFileSync(at('game/assets/clips/demo.mp4'), 'utf8')).toBe('video');
  });

  it('takes a vector picture too, since it is listed', async () => {
    put('game/assets/logo.svg', '<svg/>');
    const share = copyAssetTo({ name: 'Harbor', path: at('game') }, 'assets/logo.svg', { path: at('site') });
    expect(await share).toEqual({ relPath: 'assets/logo.svg' });
  });

  it('leaves out what my read rules keep from the chats', async () => {
    const mine = at('game/assets/ui/heart.png');
    const share = copyAssetTo(
      { name: 'Harbor', path: at('game') },
      'assets/ui/heart.png',
      { path: at('site') },
      (abs) => abs.endsWith('heart.png'),
    );
    await expect(share).rejects.toThrow('read rules');
    expect(existsSync(at('site/assets'))).toBe(false);
    expect(existsSync(mine)).toBe(true);
  });

  it('leaves nothing half made next to the copy', async () => {
    await copy();
    expect(readdirSync(at('site/assets/ui'))).toEqual(['heart.png']);
    // Its own file, not a second name for a hidden one.
    expect(statSync(at('site/assets/ui/heart.png')).nlink).toBe(1);
  });

  it('brings its licence line along', async () => {
    put(
      'game/assets/provenance.md',
      '| 2026-01-01 | Heart | Pack | CC BY 4.0 | Made by Demo Artist | 12 | `abc` | `assets/ui/heart.png` |\n',
    );
    await copy();
    expect(notes()).toContain('| Copied from Harbor | CC BY 4.0 | Made by Demo Artist | 12 |');
  });

  it('never writes over a file that is there', async () => {
    put('site/assets/ui/heart.png', 'mine');
    expect((await copy()).relPath).not.toBe('assets/ui/heart.png');
    expect(readFileSync(at('site/assets/ui/heart.png'), 'utf8')).toBe('mine');
  });

  it('stays out of a place the assets folder only links to', async () => {
    mkdirSync(at('elsewhere'));
    symlinkSync(at('elsewhere'), at('site/assets'), 'junction');
    await expect(copy()).rejects.toThrow('link to another place');
  });

  it('writes its note in no other file, and through no link that leads nowhere', async () => {
    put('other/list.md', 'mine\n');
    mkdirSync(at('site/assets/ui'), { recursive: true });
    try {
      symlinkSync(at('other/list.md'), at('site/assets/provenance.md'), 'file');
    } catch {
      return; // This account may not make file links (Windows without developer mode).
    }
    await expect(copy()).rejects.toThrow('is a link to another file');
    expect(readFileSync(at('other/list.md'), 'utf8')).toBe('mine\n');
    expect(existsSync(at('site/assets/ui/heart.png'))).toBe(false);
    rmSync(at('site/assets/provenance.md'));
    symlinkSync(at('other/made.png'), at('site/assets/ui/heart.png'), 'file');
    expect((await copy()).relPath).not.toBe('assets/ui/heart.png');
    expect(existsSync(at('other/made.png'))).toBe(false);
  });
});

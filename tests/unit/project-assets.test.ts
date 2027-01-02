import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const looked = vi.hoisted(() => ({ folders: [] as string[], wide: 0, files: {} as Record<string, number> }));
vi.mock('node:fs/promises', async (real) => {
  const fs = await real<typeof import('node:fs/promises')>();
  const readdir = (dir: string, o: object) => {
    looked.folders.push(dir);
    // A folder with so many folders in it, all empty: making them for real takes seconds.
    const one = (name: number) => ({ name: String(name), isDirectory: () => true, isFile: () => false });
    // Files nobody made: 5,000 real ones take half a minute on Windows.
    const made = Object.entries(looked.files).find(([p]) => dir.replaceAll('\\', '/').endsWith(p))?.[1];
    if (made)
      return Promise.resolve(
        Array.from({ length: made }, (_, i) => ({ name: `${i}.png`, isDirectory: () => false, isFile: () => true })),
      );
    if (looked.wide)
      return Promise.resolve(dir.endsWith('assets') ? Array.from({ length: looked.wide }, (_, i) => one(i)) : []);
    return (fs.readdir as unknown as (d: string, o: object) => Promise<unknown>)(dir, o);
  };
  const stat = (p: string) =>
    Object.keys(looked.files).some((x) => path.dirname(p).replaceAll('\\', '/').endsWith(x))
      ? Promise.resolve({ size: 1, mtimeMs: 1 })
      : fs.stat(p);
  return { ...fs, default: fs, readdir, stat };
});

import { MAX_ASSETS, MAX_ASSET_FOLDERS, ProjectAssets, projectMedia } from '../../electron/assets/project-assets';

describe("the files in the projects' assets folders", () => {
  let dir: string;
  let assets: ProjectAssets;
  const project = (id: number) => ({ id, name: `Game ${id}`, path: path.join(dir, `game-${id}`) });
  const put = (id: number, rel: string, minutesAgo = 0) => {
    const file = path.join(project(id).path, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'x'.repeat(minutesAgo + 1));
    const at = new Date(Date.now() - minutesAgo * 60_000);
    utimesSync(file, at, at);
  };
  const names = async (...ids: number[]) => (await assets.list(ids.map(project))).map((a) => a.relPath);

  it('finds clips alongside scan folders without loading videos into memory', async () => {
    put(0, 'assets/Scans/stone.glb', 1);
    put(0, 'assets/Clips/demo.MP4', 2);
    put(1, 'assets/other.webm', 1);
    expect((await assets.list([project(0)])).map((a) => [a.projectId, a.kind])).toEqual([
      [0, '3d'],
      [0, 'video'],
    ]);
    expect(await projectMedia(project(0).path, 'assets/Clips/demo.MP4')).toBeNull();
  });

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'np-assets-'));
    Object.assign(looked, { folders: [], wide: 0 });
    assets = new ProjectAssets();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('lists models, pictures and sounds, newest first, and says what each one is', async () => {
    put(1, 'assets/crate.glb', 3);
    put(1, 'assets/generated/tree.PNG', 1);
    put(1, 'assets/vault/pack/step.wav', 2);
    for (const other of ['assets/readme.md', 'assets/.cache/x.png', 'assets/node_modules/x.png', 'src/x.png'])
      put(1, other);
    put(1, 'assets/1/2/3/4/5/deep.png', 4);
    put(1, 'assets/1/2/3/4/5/6/deeper.png', 4);
    const list = await assets.list([project(1)]);
    expect(list.map((a) => [a.relPath, a.kind, a.source])).toEqual([
      ['assets/generated/tree.PNG', 'image', 'generated'],
      ['assets/vault/pack/step.wav', 'audio', 'vault'],
      ['assets/crate.glb', '3d', 'project'],
      ['assets/1/2/3/4/5/deep.png', 'image', 'project'],
    ]);
    expect(list[0]).toMatchObject({
      id: '1:assets/generated/tree.PNG',
      projectId: 1,
      projectName: 'Game 1',
      name: 'tree.PNG',
      absPath: path.join(project(1).path, 'assets', 'generated', 'tree.PNG'),
      ext: '.png',
      bytes: 2,
    });
    // A project without such a folder has none.
    expect(await names(2)).toEqual([]);
  });

  it('goes through a folder at most twice for all who ask together, and always for what is there by then', async () => {
    put(1, 'assets/a.png', 1);
    expect(await Promise.all([names(1), names(1), names(1)])).toEqual([
      ['assets/a.png'],
      ['assets/a.png'],
      ['assets/a.png'],
    ]);
    expect(looked.folders).toHaveLength(2);
    put(1, 'assets/b.png');
    expect(await names(1)).toEqual(['assets/b.png', 'assets/a.png']);
    expect(looked.folders).toHaveLength(3);
  });

  it('stops at 5,000 files over all projects, and at so many folders', async () => {
    looked.files = { 'game-1/assets': 30, 'game-2/assets': MAX_ASSETS };
    put(3, 'assets/x.png');
    const list = await assets.list([project(1), project(2), project(3)]);
    expect(MAX_ASSETS).toBe(5000);
    expect(list).toHaveLength(MAX_ASSETS);
    expect(list.filter((a) => a.projectId === 1)).toHaveLength(30);
    // There are enough: the third one isn't even looked at.
    expect(looked.folders.some((f) => f.includes('game-3'))).toBe(false);
    looked.folders = [];
    looked.files = {};
    looked.wide = MAX_ASSET_FOLDERS + 50;
    await assets.list([project(4)]);
    expect(looked.folders).toHaveLength(MAX_ASSET_FOLDERS);
  });

  it("reads a card's picture only from inside the assets folder", async () => {
    put(1, 'assets/a.png');
    put(1, 'secret.png');
    put(2, 'assets/b.png');
    symlinkSync(project(2).path, path.join(project(1).path, 'assets', 'link'), 'junction');
    const media = (rel: string) => projectMedia(project(1).path, rel);
    expect(await media('assets/a.png')).toBe(`data:image/png;base64,${Buffer.from('x').toString('base64')}`);
    for (const rel of [
      'secret.png',
      'assets/../secret.png',
      'assets/link/assets/b.png',
      'assets/none.png',
      'assets/a.txt',
    ])
      expect(await media(rel), rel).toBeNull();
    writeFileSync(path.join(project(1).path, 'assets', 'big.png'), Buffer.alloc(4 * 1024 * 1024 + 1));
    expect(await media('assets/big.png')).toBeNull();
  });
});

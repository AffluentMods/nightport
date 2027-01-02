import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cloneWords, folderName, githubRepo, ProjectFolders } from '../../electron/projects/folders';

const temps: string[] = [];
const tmp = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'np-folders-'));
  temps.push(dir);
  return dir;
};
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function folders(place: string, more: Partial<ConstructorParameters<typeof ProjectFolders>[0]> = {}) {
  let own: string | null = null;
  return new ProjectFolders({
    documents: () => place,
    place: { get: () => own, set: (d) => (own = d) },
    home: place,
    ...more,
  });
}

describe('a name for a new folder', () => {
  it('takes what every system takes and says why not', () => {
    expect(folderName('  Skylark 2 ')).toEqual({ ok: true, name: 'Skylark 2' });
    expect(folderName('Wetter für München')).toMatchObject({ ok: true });
    for (const bad of [
      '',
      '  ',
      '..',
      '.git',
      'a/b',
      'a\\b',
      'C:',
      'a?',
      'CON',
      'nul.txt',
      'x.',
      'a\u0000',
      'x'.repeat(81),
    ])
      expect(folderName(bad).ok, JSON.stringify(bad)).toBe(false);
  });

  it('makes it once, and never writes over what is there', async () => {
    const place = tmp();
    const f = folders(place);
    expect(await f.create('Skylark')).toBe(path.join(place, 'Skylark'));
    await expect(f.create('skylark'.replace('s', 'S'))).rejects.toThrow('There is already a "Skylark"');
    await expect(f.create('../out')).rejects.toThrow("can't have any of these");
    expect(readdirSync(place)).toEqual(['Skylark']);
  });

  it('goes to the place I picked, and back to Documents when that is gone', async () => {
    const [docs, other] = [tmp(), tmp()];
    const f = folders(docs);
    f.setPlace(other);
    expect(f.place()).toBe(other);
    rmSync(other, { recursive: true });
    expect(f.place()).toBe(docs);
  });
});

describe('the address of a project on GitHub', () => {
  it('is known in every way people paste it', () => {
    for (const said of [
      'https://github.com/octo/hello.world',
      'github.com/octo/hello.world',
      ' https://www.github.com/octo/hello.world.git ',
      'https://github.com/octo/hello.world/tree/main/src?x=1#readme',
      'git@github.com:octo/hello.world.git',
      'octo/hello.world',
    ])
      expect(githubRepo(said)?.url, said).toBe('https://github.com/octo/hello.world.git');
  });

  it('is nothing else, and never an option or a way out of the folder', () => {
    for (const said of [
      '',
      'hello',
      'https://gitlab.com/a/b',
      'https://github.com.evil.example/a/b',
      'https://github.com/a',
      'https://github.com/a/..',
      'https://github.com/--upload-pack=x/b',
      'ext::sh -c x/y',
      'file:///c/x/y',
      'C:\\code\\x',
      '--config/x',
    ])
      expect(githubRepo(said), said).toBeNull();
  });

  it('says what went wrong in plain words', () => {
    expect(cloneWords('fatal: unable to access: Could not resolve host: github.com')).toContain('internet');
    expect(cloneWords('remote: Repository not found.\nfatal: x')).toContain('private');
    expect(cloneWords('error: something odd')).toContain('something odd');
  });
});

describe('getting one', () => {
  const source = (dir: string) => ({ url: () => dir, protocol: 'file' });
  const repo = () => {
    const dir = tmp();
    const git = (...a: string[]) =>
      execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...a], { cwd: dir, stdio: 'ignore' });
    git('init');
    writeFileSync(path.join(dir, 'README.md'), '# hi\n');
    git('add', '.');
    git('commit', '-m', 'first');
    return dir;
  };

  it('puts it in a folder with its name, with its history', async () => {
    const place = tmp();
    const dir = await folders(place, { source: source(repo()) }).clone('octo/hello');
    expect(dir).toBe(path.join(place, 'hello'));
    expect(existsSync(path.join(dir, 'README.md'))).toBe(true);
    expect(existsSync(path.join(dir, '.git'))).toBe(true);
    expect(readdirSync(place)).toEqual(['hello']);
  });

  it('leaves nothing behind when it fails, is stopped or the name is taken', async () => {
    const place = tmp();
    const f = folders(place, { source: source(path.join(place, 'nowhere')) });
    await expect(f.clone('octo/hello')).rejects.toThrow("Git couldn't get it");
    expect(readdirSync(place)).toEqual([]);

    const g = folders(place, { source: source(repo()) });
    const going = g.clone('octo/hello');
    await expect(g.clone('octo/other')).rejects.toThrow('on its way');
    g.stopClone();
    await expect(going).rejects.toThrow('Stopped');
    expect(readdirSync(place)).toEqual([]);

    mkdirSync(path.join(place, 'hello'));
    writeFileSync(path.join(place, 'hello', 'mine.txt'), 'mine');
    await expect(g.clone('octo/hello')).rejects.toThrow('already');
    expect(readdirSync(path.join(place, 'hello'))).toEqual(['mine.txt']);
  });
});

describe('how the folders are', () => {
  it('tells a folder that is gone, one without Git, one inside a repository and one in a cloud drive', async () => {
    const root = tmp();
    const drive = path.join(root, 'OneDrive');
    for (const d of ['plain', 'repo/.git', 'repo/app', 'OneDrive/site'])
      mkdirSync(path.join(root, d), { recursive: true });
    writeFileSync(path.join(root, 'plain', 'a.txt'), 'a');
    writeFileSync(path.join(root, 'file.txt'), 'a');
    const f = folders(root, { env: { ...process.env, OneDrive: drive } });
    const list = await f.lookAll(
      ['plain', 'repo', 'repo/app', 'OneDrive/site', 'nope', 'file.txt'].map((p, i) => ({
        id: i + 1,
        path: path.join(root, p),
      })),
    );
    // The temp folder itself can lie in a repository on nobody's computer.
    expect(list.map((x) => [x.projectId, x.state, x.git, x.cloud, x.empty])).toEqual([
      [1, 'here', false, false, false],
      [2, 'here', true, false, false],
      [3, 'here', true, false, true],
      [4, 'here', false, true, true],
      [5, 'gone', false, false, false],
      [6, 'gone', false, false, false],
    ]);
  });

  it('answers for sixty of them at once', async () => {
    const root = tmp();
    const f = folders(root);
    const t = performance.now();
    expect(await f.lookAll(Array.from({ length: 60 }, (_, i) => ({ id: i + 1, path: root })))).toHaveLength(60);
    expect(performance.now() - t).toBeLessThan(6_000);
  });
});

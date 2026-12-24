import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { editGuard, holdsSecrets, readGuard, rulePatterns } from '../../electron/providers/read-guard';
import { DEFAULT_DENY_RULES } from '../../electron/settings';
import { accountFolderRules, rulePath, secretFolderRules, vaultDenyRules } from '../../electron/vault/rules';

/** How often a real path was looked up while this thread waited for it. */
const { asked } = vi.hoisted(() => ({ asked: { here: 0 } }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  const native = (p: string) => {
    asked.here += 1;
    return fs.realpathSync.native(p);
  };
  const realpathSync = Object.assign((p: string) => fs.realpathSync(p), { native });
  return { ...fs, realpathSync, default: { ...fs, realpathSync } };
});

// The deny rules as Nightport checks them itself, for models whose steps come to it for an answer. The
// paths are this system's own, so the same tests say it for Windows and for Linux.
const home = path.resolve('/np-guard/home/someone');
const at = (...p: string[]) => path.join(home, ...p);
const project = path.resolve('/np-guard/work/game');

describe('read rules', () => {
  it('the rules Nightport comes with keep my key folders and every sign-in, by any way to write them', () => {
    const guard = readGuard(DEFAULT_DENY_RULES, home);
    for (const file of [
      at('.ssh', 'id_ed25519'),
      at('.ssh'),
      '~/.ssh/config',
      at('.aws', 'credentials'),
      at('.gemini', 'oauth_creds.json'),
      at('.claude', '.credentials.json'),
      at('.claude.json'),
      at('.codex', 'auth.json'),
      path.join(project, '.env'),
      path.join(project, 'server', '.env.production'),
    ])
      expect(guard.denied(file), file).toBe(true);
    for (const file of [at('.sshx', 'a'), at('notes.md'), at('.aws-notes.md'), path.join(project, 'src', 'env.ts')])
      expect(guard.denied(file), file).toBe(false);
    // A search through the text of my home folder would read them.
    expect(guard.denied(home, { folder: true })).toBe(true);
    expect(guard.denied(home)).toBe(false);
    expect(guard.denied(project, { folder: true })).toBe(false);
  });

  it("holds for whole folders on this system: Nightport's keys, the accounts' sign-ins, hidden folders", () => {
    const data = at('data', 'Nightport');
    const guard = readGuard(
      [...secretFolderRules([path.join(data, 'keys')]), ...accountFolderRules(path.join(data, 'claude-accounts'))],
      home,
    );
    expect(guard.denied(path.join(data, 'keys', 'a.key'))).toBe(true);
    expect(guard.denied(path.join(data, 'claude-accounts', 'work', '.credentials.json'))).toBe(true);
    expect(guard.denied(path.join(data, 'claude-accounts', 'work', 'settings.json'))).toBe(true);
    expect(guard.denied(path.join(data, 'claude-accounts', 'work', 'skills', 'a.md'))).toBe(false);
    expect(guard.denied(path.join(data, 'keys-notes.md'))).toBe(false);
  });

  it('follows a link to what a rule closes, and asks the disk nothing about a path known to be real', () => {
    const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'np-guard-')));
    try {
      const [closed, link] = [path.join(dir, 'closed'), path.join(dir, 'link')];
      mkdirSync(closed);
      symlinkSync(closed, link, 'junction');
      const guard = readGuard(['Read(**/closed/**)'], home);
      expect(guard.denied(path.join(link, 'a.txt'))).toBe(true);
      expect(guard.denied(path.join(link, 'a.txt'), { real: true })).toBe(false);
      expect(guard.denied(path.join(closed, 'a.txt'), { real: true })).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('takes a rule however it is written', () => {
    const secret = path.join(project, 'secrets', 'deep', 'a.txt');
    for (const rule of [
      'Read(secrets/**)',
      'Read(./secrets/**)',
      'Read(/secrets/**)',
      'Read(**/secrets/**)',
      'Read(secrets)',
      `Read(${rulePath(project)}/secrets)`,
      'Read(**/deep/*.txt)',
      'Read',
    ])
      expect(readGuard([rule], home).denied(secret), rule).toBe(true);
    if (process.platform === 'win32')
      expect(readGuard([`Read(${path.join(project, 'secrets')}\\**)`], home).denied(secret)).toBe(true);
    for (const rule of [
      'Read(secret/**)',
      'Read(secrets/*.txt)',
      'Readme(secrets/**)',
      'Edit(secrets/**)',
      'Bash(rm:*)',
    ])
      expect(readGuard([rule], home).denied(secret), rule).toBe(false);
    expect(readGuard(['Read(~/.ssh)'], home).denied(at('.ssh', 'id_rsa'))).toBe(true);
    // Not knowing where home is must not open what a rule closes.
    expect(readGuard(['Read(~/.ssh/**)'], null).denied(at('.ssh', 'id_rsa'))).toBe(true);
    expect(rulePatterns(['Read(~)', 'Read(~name/x)'], 'Read', home)).toEqual([rulePath(home), '**/~name/x']);
  });
});

describe('rules against changing a file', () => {
  it("are Edit's and Write's, not Read's", () => {
    const vault = at('Nightport');
    const guard = editGuard([...vaultDenyRules(vault), 'Write(**/migrations/**)', 'Read(**/*.log)'], home);
    expect(guard.denied(path.join(vault, 'library', 'note.md'))).toBe(true);
    expect(guard.denied(path.join(vault, 'memory', 'notes.md'))).toBe(true);
    expect(guard.denied(path.join(vault, 'memory', 'rules.md'))).toBe(false);
    expect(guard.denied('migrations/045.sql', { cwd: project })).toBe(true);
    expect(guard.denied(path.join(project, 'a.log'))).toBe(false);
    // Deleting or moving a folder takes what is in it along.
    expect(guard.denied(vault, { folder: true })).toBe(true);
    expect(guard.denied(project, { folder: true })).toBe(false);
    expect(readGuard(vaultDenyRules(vault), home).denied(path.join(vault, 'library', 'note.md'))).toBe(false);
  });
});

describe.runIf(process.platform === 'win32')('a name Windows reads as another one', () => {
  it('is held to the rules of the file it opens: Windows drops the dots and spaces a name ends in', async () => {
    const tmp = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'np-dots-')));
    try {
      for (const dir of ['src', 'keys']) mkdirSync(path.join(tmp, dir));
      for (const f of ['.env', 'src/a.ts', 'keys/k.txt']) writeFileSync(path.join(tmp, f), 'x');
      symlinkSync(path.join(tmp, 'keys'), path.join(tmp, 'innocent'), 'junction');
      const guard = readGuard(['Read(**/.env)', `Read(${rulePath(path.join(tmp, 'keys'))}/**)`], null);
      const full = path.join(tmp, '.env.');
      const kept = ['.env.', '.env..', '.env .', '.env. ', 'src/../.env.', 'new./.env', 'keys./k.txt', 'KEYS /k.txt'];
      const free = ['src', 'src/', './src/a.ts', 'src./a.ts', '..', '.', 'src/..', 'a..b/c.ts', 'my notes/a. b.md'];
      for (const [names, no] of [
        [[...kept, full, `/${full}`, 'innocent.', 'innocent./k.txt.'], true],
        [free, false],
      ] as const)
        for (const name of names) {
          expect([name, guard.denied(name, { cwd: tmp })]).toEqual([name, no]);
          expect([name, await guard.deniedLater(name, { cwd: tmp })]).toEqual([name, no]);
        }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('the same rules, with the disk asked off this thread', () => {
  it('give the same answer for every way to write a path', async () => {
    const tmp = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'np-guard-')));
    try {
      const work = path.join(tmp, 'A Long Name For Work');
      for (const dir of ['keys', 'keys/deep', 'docs', 'chats (12)'])
        mkdirSync(path.join(work, dir), { recursive: true });
      for (const f of ['keys/a.key', 'keys/deep/b.key', 'docs/plan.md', '.env', 'chats (12)/n.md'])
        writeFileSync(path.join(work, f), 'x');
      // Links that lead to the keys, away from them, to one another and to nowhere.
      symlinkSync(path.join(work, 'keys'), path.join(work, 'innocent'), 'junction');
      symlinkSync(path.join(work, 'docs'), path.join(work, 'keys', 'out'), 'junction');
      symlinkSync(path.join(work, 'innocent'), path.join(work, 'twice'), 'junction');
      mkdirSync(path.join(work, 'gone'));
      symlinkSync(path.join(work, 'gone'), path.join(work, 'dangling'), 'junction');
      rmSync(path.join(work, 'gone'), { recursive: true });
      const rules = [`Read(${rulePath(path.join(work, 'keys'))}/**)`, 'Read(**/.env)', 'Edit(**/docs/**)'];
      const names = [
        'keys',
        'keys/a.key',
        'KEYS/A.KEY',
        'keys/none.key',
        'keys/none/deeper/x',
        'keys/out/plan.md',
        'innocent',
        'innocent/a.key',
        'Innocent/Deep/B.key',
        'innocent/new/file.txt',
        'twice/a.key',
        'twice/deep',
        'dangling',
        'dangling/x.txt',
        'docs/plan.md',
        'docs/../keys/a.key',
        'docs/../innocent/a.key',
        'docs/new/one.md',
        '.env',
        'new/.env',
        'chats (12)/n.md',
        'keys-notes.md',
        '.',
        '',
      ];
      const files = names.flatMap((n) => {
        const abs = path.join(work, n);
        const slashed = abs.split(path.sep).join('/');
        return [abs, `/${slashed}`, n];
      });
      files.push(
        ` ${path.join(work, 'innocent', 'a.key')} `,
        `${path.join(work, 'innocent')}${path.sep}`,
        './innocent/a.key',
        '',
        '  ',
        '~',
        '~/keys',
        '~/innocent/a.key',
        '~x',
        'nul',
        'a\0b',
        path.parse(work).root,
        'Z:\\nowhere\\a.txt',
      );
      for (const odd of ['\\\\?\\', '\\\\.\\', '\\\\server\\share\\', '//'])
        files.push(`${odd}${work}`, `${odd}innocent`);
      if (process.platform === 'win32') {
        // The short name of a folder, on a drive that has them.
        const short = execFileSync('cmd.exe', ['/d', '/c', 'for %I in (.) do @echo %~sI'], { cwd: work })
          .toString()
          .trim();
        files.push(path.join(short, 'innocent', 'a.key'), path.join(short, 'keys', 'a.key'), path.join(short, 'docs'));
      }
      let refused = 0;
      for (const [guard, cwd] of [
        [readGuard(rules, work), work],
        [editGuard(rules, null), undefined],
      ] as const)
        for (const folder of [false, true]) {
          const known = await guard.knowing(files, cwd);
          for (const file of files) {
            const here = guard.denied(file, { cwd, folder });
            refused += Number(here);
            asked.here = 0;
            const later = await guard.deniedLater(file, { cwd, folder });
            expect([file, cwd, folder, later, known.denied(file, { cwd, folder })]).toEqual([
              file,
              cwd,
              folder,
              here,
              here,
            ]);
            expect([file, asked.here]).toEqual([file, 0]);
          }
        }
      expect(refused).toBeGreaterThan(50);
      const guard = readGuard(rules, null);
      expect(await guard.deniedLater('innocent/a.key', { cwd: work })).toBe(true);
      expect(await guard.deniedLater('innocent/new/file.txt', { cwd: work })).toBe(true);
      expect(await guard.deniedLater('docs/plan.md', { cwd: work })).toBe(false);
      // Asked about another file than the ones it knows: the disk says it, as ever.
      const knows = await guard.knowing(['docs/plan.md'], work);
      expect(knows.denied('innocent/a.key', { cwd: work })).toBe(true);
      // A link made afterwards counts for the next answer.
      symlinkSync(path.join(work, 'keys'), path.join(work, 'later'), 'junction');
      expect(await guard.deniedLater('later/a.key', { cwd: work })).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('ask the disk nothing when the name alone is refused', () => {
    const guard = readGuard(DEFAULT_DENY_RULES, home);
    asked.here = 0;
    expect(guard.denied(at('.ssh', 'id_rsa'))).toBe(true);
    expect(guard.denied(path.join(project, '.env'))).toBe(true);
    expect(guard.denied(home, { folder: true })).toBe(true);
    expect(asked.here).toBe(0);
    expect(guard.denied(path.join(project, 'a.ts'))).toBe(false);
    expect(asked.here).toBeGreaterThan(0);
  });
});

describe('files that hold secrets by their name', () => {
  it('knows keys, sign-ins and .env files, not what only sounds like one', () => {
    for (const name of [
      '.env',
      '.env.staging',
      '.envrc',
      'server.pem',
      'ID_RSA',
      'id_ed25519',
      'credentials.json',
      '.credentials.json',
      'service-account.json',
      'my-service_account-2.json',
      'serviceAccountKey.json',
      'game-firebase-adminsdk-x1.json',
      'client_secret_123.json',
      'AuthKey_1.p8',
      'release.keystore',
      '.npmrc',
      '.git-credentials',
    ])
      expect([name, holdsSecrets(`C:\\work\\${name}`), holdsSecrets(`/work/${name}`)]).toEqual([name, true, true]);
    for (const name of [
      '.env.example',
      '.env.local.sample',
      'env.ts',
      'id_rsa.pub',
      'credentials.md',
      'keys.ts',
      'a.json',
    ])
      expect([name, holdsSecrets(`/work/${name}`)]).toEqual([name, false]);
  });
});

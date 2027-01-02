import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitOps } from '../../electron/git-ops';
import {
  LISTED_CHANGES,
  phoneChangeDiff,
  phoneChanges,
  type PhoneChangesDeps,
} from '../../electron/link/phone-changes';
import { isPhoneSecretPath, phoneDiff, phoneInput, phoneText } from '../../electron/link/phone-safe';

let base: string;
let repo: string;
let ops: GitOps;
let deps: PhoneChangesDeps;
const git = (...a: string[]) =>
  execFileSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', ...a], {
    cwd: repo,
    encoding: 'utf8',
  });
const put = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  writeFileSync(path.join(repo, rel), text);
};

describe('the changes a phone may see', () => {
  beforeEach(() => {
    base = mkdtempSync(path.join(os.tmpdir(), 'np-phone-changes-'));
    repo = path.join(base, 'skylark');
    mkdirSync(repo);
    git('init', '-q');
    put('src/a.ts', 'one\n');
    put('.env', 'DB_PASS=harbor-lamp\nB=2\nC=3\n');
    put('.gitignore', 'notes/\n');
    git('add', '-f', '.');
    git('commit', '-qm', 'start');
    ops = new GitOps(path.join(base, 'data'));
    deps = {
      cwd: repo,
      status: () => ops.status(repo, null, false),
      diff: (rel) => ops.diff(repo, rel),
      refused: async () => null,
    };
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  it('lists new, changed and deleted files, and shows one as a diff', async () => {
    put('src/a.ts', 'two\n');
    put('src/new file.ts', 'fresh\n');
    const r = await phoneChanges(deps);
    expect(r.files.map((f) => [f.path, f.kind])).toEqual(
      expect.arrayContaining([
        ['src/a.ts', 'changed'],
        ['src/new file.ts', 'new'],
      ]),
    );
    expect(r).toMatchObject({ total: 2, hiddenCount: 0 });
    expect((await phoneChangeDiff(deps, 'src/a.ts')).diff).toContain('+two');
    expect((await phoneChangeDiff(deps, 'src/new file.ts')).diff).toContain('+fresh');
    rmSync(path.join(repo, 'src/a.ts'));
    expect((await phoneChanges(deps)).files.find((f) => f.path === 'src/a.ts')?.kind).toBe('deleted');
    expect((await phoneChangeDiff(deps, 'src/a.ts')).diff).toContain('-one');
  });

  it("says which of the project's own filters were off", async () => {
    put('src/a.ts', 'two\n');
    expect(await phoneChanges(deps)).not.toHaveProperty('filtersOff');
    git('config', 'filter.caps.clean', 'tr a-z A-Z');
    expect((await phoneChanges(deps)).filtersOff).toEqual(['caps']);
  });

  it('its mark stays while nothing is written, and is another one once a file is, with the same number of lines too', async () => {
    put('src/a.ts', 'two\n');
    const { seen } = await phoneChanges(deps);
    expect((await phoneChanges(deps)).seen).toBe(seen);
    put('src/a.ts', 'three\n');
    const r = await phoneChanges(deps);
    expect(r.files).toMatchObject([{ path: 'src/a.ts', added: 1, removed: 1 }]);
    expect(r.seen).not.toBe(seen);
  });

  it('a file of secrets that got another name stays on the PC', async () => {
    git('mv', '.env', 'settings.txt');
    expect(await phoneChanges(deps)).toMatchObject({ files: [], total: 0, hiddenCount: 1 });
    await expect(phoneChangeDiff(deps, 'settings.txt')).rejects.toThrow('stay on your computer');
  });

  it('shows no file git does not list as changed: an ignored one, an unchanged one', async () => {
    put('notes/private.txt', 'only here\n');
    await expect(phoneChangeDiff(deps, 'notes/private.txt')).rejects.toThrow("isn't changed any more");
    await expect(phoneChangeDiff(deps, 'src/a.ts')).rejects.toThrow("isn't changed any more");
  });

  it('follows no link out of the folder', async () => {
    const away = path.join(base, 'away');
    mkdirSync(away);
    writeFileSync(path.join(away, 'letter.txt'), 'outside\n');
    // A junction needs no rights on Windows; elsewhere it is an ordinary link.
    symlinkSync(away, path.join(repo, 'linked'), 'junction');
    const r = await phoneChanges(deps);
    expect(r.files.filter((f) => f.path.startsWith('linked'))).toEqual([]);
    await expect(phoneChangeDiff(deps, 'linked/letter.txt')).rejects.toThrow();
  });

  it('keeps closed what the app keeps closed', async () => {
    put('src/a.ts', 'two\n');
    const closed = { ...deps, refused: async () => 'no' };
    expect(await phoneChanges(closed)).toMatchObject({ files: [], hiddenCount: 1 });
    await expect(phoneChangeDiff(closed, 'src/a.ts')).rejects.toThrow('stay on your computer');
  });

  it('a file the app keeps closed stays closed under another name', async () => {
    git('mv', 'src/a.ts', 'src/b.ts');
    const closed = {
      ...deps,
      refused: async (abs: string) => (path.basename(abs) === 'a.ts' ? 'no' : null),
    };
    expect((await phoneChanges(deps)).files).toMatchObject([{ path: 'src/b.ts', origPath: 'src/a.ts' }]);
    expect(await phoneChanges(closed)).toMatchObject({ files: [], hiddenCount: 1 });
    await expect(phoneChangeDiff(closed, 'src/b.ts')).rejects.toThrow('stay on your computer');
  });

  it('a diff holds the one file that was picked, whatever signs are in its name', async () => {
    put('x[12].txt', 'one\n');
    put('x1.txt', 'one\n');
    git('add', '.');
    git('commit', '-qm', 'two alike');
    put('x[12].txt', 'picked\n');
    put('x1.txt', 'not picked\n');
    const { diff } = await phoneChangeDiff(deps, 'x[12].txt');
    expect(diff).toContain('+picked');
    expect(diff).not.toContain('not picked');
  });

  it('counts what is past the end of the list, without looking at each on the disk', async () => {
    let looked = 0;
    const many = Array.from({ length: LISTED_CHANGES + 50 }, (_, i) => ({
      path: `src/gone-${i}.ts`,
      index: '?',
      worktree: '?',
      untracked: true,
      origPath: null,
    }));
    const r = await phoneChanges({
      ...deps,
      status: async () => ({ ...(await ops.status(repo, null, false)), files: many }),
      refused: async () => (looked++, null),
    });
    expect(r.files).toHaveLength(LISTED_CHANGES);
    expect(r.total).toBe(LISTED_CHANGES + 50);
    expect(looked).toBe(LISTED_CHANGES);
  });
});

describe('what counts as a secret', () => {
  it('knows the names the app knows, however Windows would open them', () => {
    for (const p of ['.envrc', '.git-credentials', 'keys/AuthKey_AB.p8', 'client_secret_1.json', '.pgpass', '_netrc'])
      expect(isPhoneSecretPath(p), p).toBe(true);
    for (const p of ['demo-firebase-adminsdk-1.json', '.env.', '.ENV', '.env~', '.env-old', 'id_rsa.bak', 'app\\.env'])
      expect(isPhoneSecretPath(p), p).toBe(true);
    for (const p of ['.env.example', '.env.local.sample', 'src/environment.ts', 'id_rsa.pub', 'src/keys.ts'])
      expect(isPhoneSecretPath(p), p).toBe(false);
  });

  it('takes a private key out of a diff, whole or cut off, and out of what a tool printed', () => {
    const body = Array.from({ length: 24 }, () => randomBytes(48).toString('base64'));
    const key = ['-----BEGIN PRIVATE KEY-----', ...body, '-----END PRIVATE KEY-----'];
    const whole = phoneDiff(['+before', ...key.map((l) => `+${l}`), '+after'].join('\n'));
    const cut = phoneDiff(['@@ -4,3 +4,3 @@', ...body.map((l) => ` ${l}`)].join('\n'));
    const printed = phoneText(key.join('\n'), 100_000);
    for (const text of [whole.text, cut.text, printed])
      for (const l of body) expect(text).not.toContain(l.slice(0, 12));
    expect(whole.text).toContain('+before');
    expect(whole.text).toContain('+after');
    expect(whole.cleaned).toBe(true);
    expect(phoneDiff('+const a = 1;').cleaned).toBe(false);
  });

  it('takes out what stands behind a name like password, however it is written', () => {
    for (const [text, safe] of [
      ['+  password: "harbor-lamp"', '+  password: "[hidden]"'],
      ["-const dbPassword = 'harbor lamp';", "-const dbPassword = '[hidden]';"],
      ['+const token: string = "abc";', '+const token: string = "[hidden]";'],
      [' "client_secret": "abc",', ' "client_secret": "[hidden]",'],
      ['+DB_PASS=harbor-lamp', '+DB_PASS=[hidden]'],
      ['+    password: harbor-lamp', '+    password: [hidden]'],
      ['+spring.datasource.password = harbor', '+spring.datasource.password = [hidden]'],
      ['    12\tAPI_KEY: abc', '    12\tAPI_KEY: [hidden]'],
      ['config/a.yml:12:password: harbor', 'config/a.yml:12:password: [hidden]'],
      ['mysql --password=harbor -u demo', 'mysql --password=[hidden] -u demo'],
      ['deploy --token abc --to demo', 'deploy --token [hidden] --to demo'],
      ['https://harbor.test/a?token=abc&page=2', 'https://harbor.test/a?token=[hidden]&page=2'],
      ['postgres://demo:harbor@db.test/x', 'postgres://demo:[hidden]@db.test/x'],
      ['> Authorization: Basic ZGVtbzo=', '> Authorization: Basic [hidden]'],
      ['< set-cookie: sid=abc; theme=dark', '< set-cookie: [hidden]'],
      ['<password>harbor</password>', '<password>[hidden]</password>'],
    ])
      expect(phoneText(text!), text).toBe(safe);
    expect(phoneDiff('+password: "example-only"')).toMatchObject({ text: '+password: "[hidden]"', cleaned: true });
  });

  it('leaves code that only names one as it is', () => {
    for (const text of [
      '  password: string;',
      '  password: string,',
      '  token?: string;',
      'const token = await find();',
      'token=find(x)',
      'self.password = password',
      'open(password=args.password)',
      'password = process.env.DB_PASS',
      'TOKEN: ${{ secrets.TOKEN }}',
      'TOKEN=$OTHER',
      'const authorization = headers.authorization;',
      'maxTokens: 500',
      'the token: it is short',
      'type: "password"',
      'key: "home"',
      'secretary: "Ann"',
      'password=""',
      'isPassword = true',
    ])
      expect(phoneText(text), text).toBe(text);
  });

  it('a card never hides a part of a command that does something', () => {
    for (const command of [
      'TOKEN=$(rm -rf build) npm start',
      'TOKEN="$(rm -rf build)" npm start',
      'TOKEN=`rm -rf build` npm start',
      "echo 'token='; rm -rf build; echo ''",
      'echo "password: "; rm -rf build; echo ""',
      'curl -H Cookie:a=b; rm -rf build',
    ])
      expect(JSON.stringify(phoneInput({ command })), command).toContain('rm -rf build');
    expect(phoneInput({ command: 'PASSWORD=harbor npm start --token "abc"' })).toEqual({
      command: 'PASSWORD=[hidden] npm start --token "[hidden]"',
    });
  });

  it('stays quick on a text full of beginnings with no end', () => {
    const t = performance.now();
    phoneDiff('-----BEGIN PRIVATE KEY-----\n\n\n'.repeat(20_000));
    for (const bit of ['password', 'a-', 'password="', "token: '", 'cookie: a=b;', '://', `${'x'.repeat(59)}.`, '\t '])
      phoneText(bit.repeat(Math.ceil(300_000 / bit.length)));
    expect(performance.now() - t).toBeLessThan(3000);
  });
});

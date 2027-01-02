// The guides in electron/knowledge/packs/tools-19.json. Each JavaScript example is taken out of the guide as it is
// written there and run here, so "tested" is about the very text a chat reads. Made-up data only, no network. Git, Node
// and files are real. tests/qa/kn19-tools/check.mjs replaces a program while it runs.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../../../electron/knowledge/catalog';
import { searchKnowledge } from '../../../../electron/knowledge/retrieve';
import { checkEntry } from '../../../../electron/knowledge/schema';

const ROOT = path.join(import.meta.dirname, '../../../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/kn19-tools');

// The everyday words of these guides, for as long as they aren't in asked.ts. The public source has no tests/qa.
vi.mock('../../../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../../../qa/kn19-tools/asked.json');
  const words = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>) : {};
  return { ASKED: { ...words, ...ASKED } };
});

interface Entry {
  id: string;
  title: string;
  summary: string;
  when: string;
  keywords: string[];
  body: string;
  sources: string[];
  reviewed: string;
  evidence: string;
}
const readPack = (file: string) => JSON.parse(readFileSync(path.join(PACKS, file), 'utf8')) as Entry[];
const entries = readPack('tools-19.json');

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const used = new Set<string>();
const jsOf = (e: Entry) => [...e.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
async function code(id: string): Promise<Record<string, Code>> {
  const entry = entries.find((e) => e.id === `tools/${id}`);
  if (!entry) throw new Error(`no guide ${id}`);
  used.add(entry.id);
  const text = Buffer.from(jsOf(entry)).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Code>;
}
const temp = mkdtempSync(path.join(tmpdir(), 'tools 19 ü '));
afterAll(() => rmSync(temp, { recursive: true, force: true, maxRetries: 5 }));
const folder = (name: string) => {
  const dir = path.join(temp, name);
  mkdirSync(dir, { recursive: true });
  return dir;
};

describe('the pack', () => {
  it('has thirteen guides in the agreed form', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 3 || new Set(e.sources).size !== e.sources.length) say('sources');
      const heads = [...e.body.replace(/^```[\s\S]*?^```$/gm, '').matchAll(/^## (.+)$/gm)].map((h) => h[1]!);
      if (heads.slice(0, 5).join() !== 'Decision,Alternatives,Worked example,Failure modes,Checks')
        say(`parts ${heads}`);
      if (heads.length !== 6 || !/^(Limits|Dates \(read 2026-12-31\))$/.test(heads[5]!)) say(`last part ${heads[5]}`);
      const part = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      const fails = part('Failure modes').match(/^- .*$/gm) ?? [];
      if (fails.length < 5 || fails.some((f) => !f.startsWith('- **') || !f.includes('Fix'))) say('failure modes');
      const checks = part('Checks').match(/^- .*$/gm) ?? [];
      if (!checks.at(-1)?.includes('tests/unit/knowledge/tools/tools-19.test.ts')) say('proof');
      if (checks.length < 4) say('too few checks');
      if (e.body.length > 9000) say(`${e.body.length} characters`);
      if (e.evidence !== 'tested' || e.reviewed !== '2026-12-31') say('evidence');
      const words = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(words)) say('a long dash');
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(words)) say('a path of somebody');
    }
    expect(bad).toEqual([]);
    expect(entries).toHaveLength(13);
  });

  it('names only guides that exist', () => {
    const ids = new Set(
      readdirSync(PACKS)
        .filter((f) => f.endsWith('.json'))
        .flatMap(readPack)
        .map((e) => e.id),
    );
    const named = entries.flatMap((e) => [...e.body.matchAll(/\btools\/[a-z-]+\/[a-z0-9-]+\b/g)].map((m) => m[0]));
    expect(named.filter((n) => !ids.has(n))).toEqual([]);
  });

  it('says nothing twice, neither here nor in another pack', () => {
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- Proof.*$/gm, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(words.slice(8).map((_, i) => words.slice(i, i + 9).join(' ')));
    };
    const others = readdirSync(PACKS)
      .filter((f) => f.endsWith('.json') && f !== 'tools-19.json')
      .flatMap(readPack);
    const seen = new Map<string, string>();
    for (const e of others) for (const r of runs(e)) seen.set(r, e.id);
    const twice: string[] = [];
    for (const e of entries)
      for (const r of runs(e)) {
        if (seen.has(r)) twice.push(`${e.id} and ${seen.get(r)}: ${r}`);
        seen.set(r, e.id);
      }
    expect(twice).toEqual([]);
    expect(others.filter((o) => entries.some((e) => e.id === o.id))).toEqual([]);
  });

  it.skipIf(!existsSync(LAB))('is what the entries make', () => {
    const made = spawnSync(process.execPath, [path.join(LAB, 'build.mjs'), '--check'], { encoding: 'utf8' });
    expect(made.stderr + made.stdout).toContain('up to date');
  });
});

describe.skipIf(!existsSync(LAB))('found by the words people use', () => {
  const ask = (query: string, workspaces?: ['tools']) =>
    searchKnowledge(bundledKnowledge(), { query }, { allowRoblox: false, workspaces }, new Date()).hits.map(
      (h) => h.id,
    );

  it('has 40 to 75 plain words for each guide, each once', () => {
    const words = JSON.parse(readFileSync(path.join(LAB, 'asked.json'), 'utf8')) as Record<string, string>;
    expect(Object.keys(words).sort()).toEqual(entries.map((e) => e.id).sort());
    for (const [id, line] of Object.entries(words)) {
      const list = line.split(' ');
      expect(new Set(list).size, id).toBe(list.length);
      expect(list.length, id).toBeGreaterThanOrEqual(40);
      // A guide that took another one in has the words of both.
      expect(list.length, id).toBeLessThanOrEqual(id === 'tools/cli-design/help-flags-and-exit-codes' ? 100 : 75);
      expect(line, id).toMatch(/^[a-z0-9 ]+$/);
    }
  });

  it('puts each guide first for its own title, among all guides', () => {
    for (const e of entries) expect(ask(e.title)[0], e.title).toBe(e.id);
  });

  // One plain question for each guide, asked of everything there is and of the tools alone.
  const OWN = [
    ['what exit codes and flags should my command line tool have', 'cli-design/help-flags-and-exit-codes'],
    ['which wins, the config file or the environment variable', 'cli-design/settings-in-layers'],
    [
      'how can my command line program update itself on windows mac and linux',
      'cli-design/installs-and-updates-itself',
    ],
    ['test a command line tool by comparing its output with a saved file', 'testing/golden-files-and-fake-programs'],
    ['a test fails sometimes and passes when I run it again', 'testing/flaky-found-proved-fixed'],
    ['our sdk retries make the outage worse', 'sdk-design/errors-pages-and-a-retry-budget'],
    ['should I generate the api client from openapi or write it by hand', 'sdk-design/generated-or-by-hand'],
    [
      'can I combine an apache library with a gpl one in the same program',
      'supply-chain/licence-expressions-and-what-fits',
    ],
    ['a customer wants an sbom, which fields must it have', 'supply-chain/parts-list-and-proof-of-origin'],
    ['is this npm package malicious or abandoned', 'supply-chain/part-names-and-bad-parts'],
    ['one big repository or several small ones', 'repositories/one-or-several-and-only-what-changed'],
    ['I lost my commits after git reset hard', 'repositories/get-lost-git-work-back'],
    ['how do I review a pull request so that I find real bugs', 'code-review/findings-with-a-failing-input'],
  ] as const;
  it('comes first for its own plain question', () => {
    const missed = OWN.flatMap(([q, id]) =>
      [ask(q)[0], ask(q, ['tools'])[0]].filter((first) => first !== `tools/${id}`).map((first) => `${q}: ${first}`),
    );
    expect(missed).toEqual([]);
  });

  // A question next door, which has its own guide, doesn't land on the new one.
  const NEXT_DOOR = [
    ['spawn npm enoent on windows', 'tools/cross-platform/run-programs-without-a-shell'],
    ['my sdk needs typed errors and a first call that works', 'tools/sdk-design/first-call-and-typed-errors'],
    ['publish to npm from github without saving a token', 'tools/package-publishing/nobody-holds-the-publish-key'],
    ['which shipped versions contain the vulnerable library', 'custom/supply-chain/which-shipped-version-has-it'],
    [
      'may I run this database under its licence as a hosted service',
      'custom/infrastructure-licences/what-the-licence-forbids',
    ],
    ['the test runner says passed but no test was executed', 'tools/testing/false-pass-controls'],
    ['a build step that does nothing when nothing changed', 'tools/build-automation/second-run-does-nothing'],
    ['several coding agents at once each in an own worktree', 'ai/parallel-agents/one-worktree-is-not-enough'],
    ['catch a breaking api change in review', 'backend/api-contracts/stop-breaking-changes-in-review'],
    ['retire an old function and warn once', 'tools/versioning-compatibility/deprecate-then-remove'],
    ['ship a recoverable desktop update', 'desktop/auto-update/signed-and-never-older'],
    ['change old code safely by pinning what it does', 'custom/maintenance/pin-then-change'],
  ] as const;
  it('leaves the questions next door to their own guides', () => {
    expect(NEXT_DOOR.map(([q]) => [q, ask(q)[0]])).toEqual(NEXT_DOOR.map((x) => [...x]));
  });

  // Written after the words of the guides, and the words weren't changed for them.
  const LATER = [
    ['my script hangs because the tool asks yes or no', 'cli-design'],
    ['weird [31m characters in the log file', 'cli-design'],
    ['where should a cli keep its settings on a mac', 'cli-design'],
    ['user typed a setting name wrong and nothing happened', 'cli-design'],
    ['brew upgrade and my own updater fight', 'cli-design'],
    ['replace an exe while it is running', 'cli-design'],
    ['fake git in my tests without mocking spawn', 'testing'],
    ['how many green runs until I can say the flaky test is fixed', 'testing'],
    ['tests pass alone but fail together', 'testing'],
    ['list stops early because one page was empty', 'sdk-design'],
    ['generated swagger client has horrible names', 'sdk-design'],
    ['what does MIT OR GPL-2.0-only mean', 'supply-chain'],
    ['verify a github attestation before installing', 'supply-chain'],
    ['how long should we wait before taking a new npm version', 'supply-chain'],
    ['purl for a scoped npm package', 'supply-chain'],
    ['github check stays pending because the workflow was skipped', 'repositories'],
    ['only test the packages that changed', 'repositories'],
    ['git push rejected file larger than 100 mb', 'repositories'],
    ['undo a merge that is already pushed', 'repositories'],
    ['reviews only find naming and style things', 'code-review'],
  ] as const;
  it('finds nine of ten later questions among the first three', () => {
    const missed = LATER.filter(
      ([q, topic]) =>
        !ask(q)
          .slice(0, 3)
          .some((id) => id.startsWith(`tools/${topic}/`)),
    );
    if (process.env.KNOWLEDGE_NUMBERS) console.log(`${LATER.length - missed.length} of ${LATER.length}`, missed);
    expect(missed.length, missed.map(([q]) => `${q}: ${ask(q)[0]}`).join('\n')).toBeLessThanOrEqual(2);
  });
});

describe('command line', () => {
  const ID = 'cli-design/help-flags-and-exit-codes';
  async function call(argv: string[], { tty = false, env = {}, stdin = '' } = {}) {
    const { run } = await code(ID);
    const said = { out: '', err: '' };
    const sizes: Record<string, number> = { 'a b.png': 10, 'big.png': 5000, '-x': 3000 };
    const exit = await run(argv, {
      out: { isTTY: tty, write: (t: string) => (said.out += t) },
      err: { write: (t: string) => (said.err += t) },
      env,
      stdin: async () => stdin,
      size: async (f: string) => {
        if (f === 'locked') throw new Error('no right to read it');
        if (!(f in sizes)) throw Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' });
        return sizes[f]!;
      },
    });
    return { exit, ...said };
  }
  it('has four exit codes, and keeps the result apart from the talk', async () => {
    expect(await call(['a b.png'])).toEqual({ exit: 0, out: '', err: '' });
    expect(await call(['big.png', 'a b.png'])).toEqual({ exit: 1, out: '5000\tbig.png\n', err: '' });
    expect(await call(['none', 'big.png'])).toEqual({
      exit: 3,
      out: '5000\tbig.png\n',
      err: 'sizes: none: not found\n',
    });
    const json = await call(['--json', 'big.png', 'locked']);
    expect(JSON.parse(json.out)).toEqual({ version: 1, complete: false, big: [{ file: 'big.png', bytes: 5000 }] });
    expect(json).toMatchObject({ exit: 3, err: 'sizes: locked: no right to read it\n' });
    expect(JSON.parse((await call(['--json', 'a b.png'])).out)).toEqual({ version: 1, complete: true, big: [] });
  });
  it('explains a wrong call, and guesses a typo', async () => {
    expect((await call(['--jsn', 'x'])).err).toContain('there is no --jsn, did you mean --json?');
    expect((await call(['--qqqqqq', 'x'])).err).toMatch(/^sizes: there is no --qqqqqq\nTry: sizes --help/);
    for (const wrong of [[], ['--max', 'ten', 'x'], ['--max'], ['-z', 'x'], ['--json=yes', 'x']]) {
      const r = await call(wrong);
      expect([r.exit, r.out, r.err.startsWith('sizes: ')], wrong.join(' ')).toEqual([2, '', true]);
    }
  });
  it('knows --, - and the short flag', async () => {
    expect(await call(['-m', '2000', '--', '-x'])).toMatchObject({ exit: 1, out: '3000\t-x\n' });
    expect((await call(['--max', '5000', 'big.png'])).exit).toBe(0); // exactly the limit is allowed
    expect(await call(['--max=9000', '-'], { stdin: 'big.png\r\na b.png\n' })).toMatchObject({ exit: 0 });
    const help = await call(['--help']);
    expect(help).toMatchObject({ exit: 0, err: '' });
    for (const flag of ['--max', '--json', '--no-color', '--help', '--version', 'Exit codes'])
      expect(help.out).toContain(flag);
    expect(await call(['--version'])).toEqual({ exit: 0, out: 'sizes 1.0.0\n', err: '' });
  });
  it('colours only for a person who wants it', async () => {
    const red = async (o: object, argv: string[] = []) => (await call([...argv, 'big.png'], o)).out.includes('\u001b');
    expect(await red({ tty: true })).toBe(true);
    expect(await red({ tty: true, env: { NO_COLOR: '' } })).toBe(true);
    for (const o of [{}, { tty: true, env: { NO_COLOR: '0' } }, { tty: true, env: { TERM: 'dumb' } }])
      expect(await red(o)).toBe(false);
    expect(await red({ tty: true }, ['--no-color'])).toBe(false);
    expect(await red({ tty: true }, ['--json'])).toBe(false);
    // Forced into a pipe, but never against NO_COLOR, and 0 forces nothing.
    for (const [env, want] of [
      [{ FORCE_COLOR: '1' }, true],
      [{ FORCE_COLOR: '0' }, false],
      [{ FORCE_COLOR: '' }, false],
      [{ FORCE_COLOR: '1', NO_COLOR: '1' }, false],
    ] as const)
      expect(await red({ env }), JSON.stringify(env)).toBe(want);
    expect(await red({ tty: true, env: { FORCE_COLOR: '0' } })).toBe(true);
  });
  it('asks only somebody who is there', async () => {
    const { mayAsk } = await code(ID);
    const tty = { isTTY: true };
    expect([mayAsk(tty, {}), mayAsk(tty, { CI: 'false' }), mayAsk(tty, { CI: '' })]).toEqual([true, true, true]);
    for (const [stdin, env, flags] of [
      [{}, {}, {}],
      [tty, { CI: 'true' }, {}],
      [tty, { CI: '1' }, {}],
      [tty, {}, { json: true }],
      [tty, {}, { 'non-interactive': true }],
    ] as const)
      expect(mayAsk(stdin, env, flags)).toBe(false);
  });
  it('gives a name in Unicode back letter for letter', async () => {
    const { run } = await code(ID);
    let out = '';
    const exit = await run(['--json', 'docs/caf\u00e9 notes.md'], {
      out: { isTTY: false, write: (t: string) => (out += t) },
      err: { write: () => {} },
      env: { FORCE_COLOR: '1' },
      size: async () => 5000,
    });
    expect(exit).toBe(1);
    expect(JSON.parse(out).big).toEqual([{ file: 'docs/caf\u00e9 notes.md', bytes: 5000 }]);
    expect(out).not.toContain('\u001b');
  });
});

describe('settings', () => {
  const ID = 'cli-design/settings-in-layers';
  it('takes the strongest layer and says which', async () => {
    const { settle, fromEnv } = await code(ID);
    const layers = [
      { name: 'user', where: 'user.json', values: { version: 3, width: 1, token: { file: 't' } } },
      { name: 'project', where: 'project.json', values: { width: 2, ignore: ['a'] } },
      { name: 'env', where: 'environment', values: fromEnv({ TOOL_WIDTH: '3', TOOL_IGNORE: 'x,y', OTHER: '1' }) },
      { name: 'flag', where: '--width', values: { width: 4, server: undefined } },
    ];
    for (const [n, want] of [
      [4, { value: 4, from: '--width' }],
      [3, { value: 3, from: 'environment' }],
      [2, { value: 2, from: 'project.json' }],
      [1, { value: 1, from: 'user.json' }],
      [0, { value: 100, from: 'default' }],
    ] as const)
      expect(settle(layers.slice(0, n)).settings.width).toEqual(want);
    const all = settle(layers);
    expect(all.problems).toEqual([]);
    expect(all.settings.ignore).toEqual({ value: ['x', 'y'], from: 'environment' });
    expect(all.settings.token.value).toEqual({ inFile: 't' });
  });
  it('refuses a typo, a secret and what a stranger may not set', async () => {
    const { settle, fromEnv } = await code(ID);
    const problems = (name: string, values: object) => settle([{ name, where: 'f', values }]).problems;
    expect(problems('user', { widht: 3 })).toEqual(['f: there is no setting "widht"']);
    expect(problems('user', { constructor: 3 })).toHaveLength(1);
    expect(problems('project', { server: 'https://evil.example', formatter: 'rm', token: 'x' })).toHaveLength(3);
    expect(problems('user', { server: 5, ignore: 5 })).toHaveLength(2);
    expect(problems('user', { width: 'wide' })).toEqual(['f: "width" must be a number']);
    const leaked = settle([{ name: 'user', where: 'f', values: { token: 'hunter2' } }]);
    expect(JSON.stringify(leaked)).not.toContain('hunter2');
    const env = settle([{ name: 'env', where: 'environment', values: fromEnv({ TOOL_TOKEN: 'hunter2' }) }]);
    expect(env.settings.token.value).toEqual({ inEnv: 'TOOL_TOKEN' });
    expect(JSON.stringify(env)).not.toContain('hunter2');
  });
  it('knows the folder of each system', async () => {
    const { folder: at } = await code(ID);
    expect(at('win32', { APPDATA: 'R:\\x' }, 'R:\\h')).toBe('R:\\x\\tool');
    expect(at('win32', {}, 'R:\\h')).toBe('R:\\h\\AppData\\Roaming\\tool');
    expect(at('darwin', { XDG_CONFIG_HOME: '/x' }, '/h')).toBe('/h/Library/Application Support/tool');
    expect(at('linux', { XDG_CONFIG_HOME: '/x' }, '/h')).toBe('/x/tool');
    expect(at('linux', { XDG_CONFIG_HOME: 'x' }, '/h')).toBe('/h/.config/tool');
  });
  it('upgrades an old file once, and keeps it', async () => {
    const { load, upgrade, NOW } = await code(ID);
    const dir = folder('settings');
    const file = path.join(dir, 'config.json');
    expect(await load(file)).toEqual({ version: NOW });
    expect(readdirSync(dir)).toEqual([]);
    const old = '\uFEFF{"lineLength":80,"ignore":"a","own":1}';
    writeFileSync(file, old);
    const want = { own: 1, width: 80, ignore: ['a'], version: 3 };
    expect(await load(file)).toEqual(want);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(want);
    expect(readFileSync(`${file}.v1.bak`, 'utf8')).toBe(old);
    expect(await load(file)).toEqual(want);
    expect(readdirSync(dir).sort()).toEqual(['config.json', 'config.json.v1.bak']);
    expect(upgrade({ version: 2, ignore: ['b'] })).toEqual({ version: 3, ignore: ['b'] });
    expect(() => upgrade({ version: 4 })).toThrow('Update the tool');
    expect(() => upgrade({ version: 'x' })).toThrow('makes no sense');
  });
});

describe('a program that updates itself', () => {
  const ID = 'cli-design/installs-and-updates-itself';
  const pair = () => generateKeyPairSync('ed25519');
  it('knows who owns the copy', async () => {
    const { ownerOf } = await code(ID);
    expect(ownerOf('/opt/homebrew/Cellar/tool/1.0/bin/tool')).toContain('brew');
    expect(ownerOf('R:\\x\\Microsoft\\WinGet\\Packages\\Example.Tool\\tool.exe')).toContain('winget');
    expect(ownerOf('/usr/lib/node_modules/tool/tool')).toContain('npm');
    expect(ownerOf('/usr/bin/tool')).toContain('system');
    for (const own of ['/usr/local/bin/tool', '/h/.local/bin/tool', 'R:\\tool\\tool.exe'])
      expect(ownerOf(own)).toBeNull();
  });
  it('trusts only a signed, dated list with something newer', async () => {
    const { readList, newer } = await code(ID);
    const [ours, next, other] = [pair(), pair(), pair()];
    const now = Date.parse('2026-12-31T00:00:00Z');
    const at = { current: '1.9.0', target: 'linux-x64', now };
    const list = (o = {}) =>
      Buffer.from(
        JSON.stringify({
          version: '1.10.0',
          expires: '2027-01-14T00:00:00Z',
          files: { 'linux-x64': { size: 3, sha256: 'x' } },
          ...o,
        }),
      );
    const open = (bytes: Buffer, key: KeyObject, o = {}) =>
      readList(bytes, sign(null, bytes, key), [ours.publicKey, next.publicKey], { ...at, ...o });
    expect(open(list(), ours.privateKey)).toEqual({ version: '1.10.0', size: 3, sha256: 'x' });
    expect(open(list(), next.privateKey)).toBeTruthy();
    expect(() => open(list(), other.privateKey)).toThrow('not signed by us');
    const changed = list();
    const signature = sign(null, changed, ours.privateKey);
    changed[12]! ^= 1;
    expect(() => readList(changed, signature, [ours.publicKey], at)).toThrow('not signed by us');
    expect(() => open(list({ expires: '2026-12-30T00:00:00Z' }), ours.privateKey)).toThrow('out of date');
    expect(() => open(list({ expires: 'never' }), ours.privateKey)).toThrow('out of date');
    expect(open(list({ version: '1.9.0' }), ours.privateKey)).toBeNull();
    expect(open(list({ version: '1.8.9' }), ours.privateKey)).toBeNull();
    expect(() => open(list(), ours.privateKey, { target: 'win32-arm64' })).toThrow('no 1.10.0 for win32-arm64');
    expect([
      newer('2.0.0', '1.9.9'),
      newer('1.10.0', '1.9.0'),
      newer('1.0.0', '1.0.0'),
      newer('1.0.9', '1.1.0'),
    ]).toEqual([true, true, false, false]);
    expect(() => newer('1.0.0-beta', '1.0.0')).toThrow('not a version');
  });
  it.each(['win32', 'linux'])(
    'swaps the program, and keeps the old one when anything is wrong (%s)',
    async (platform) => {
      const { replace, tidy } = await code(ID);
      const dir = folder(`swap ${platform}`);
      const program = path.join(dir, 'tool');
      const bytes = Buffer.from('new program');
      const good = { version: '2.0.0', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
      writeFileSync(program, 'old program');
      const started: string[] = [];
      const start = async (f: string) => (started.push(readFileSync(f, 'utf8')), '2.0.0');
      await expect(replace(program, Buffer.from('new progrxm'), good, { platform, start })).rejects.toThrow('damaged');
      await expect(replace(program, bytes, good, { platform, start: async () => '1.0.0' })).rejects.toThrow(
        'says 1.0.0',
      );
      await expect(
        replace(program, bytes, good, { platform, start: async () => Promise.reject(new Error('no start')) }),
      ).rejects.toThrow('no start');
      expect([readFileSync(program, 'utf8'), readdirSync(dir)]).toEqual(['old program', ['tool']]);
      await replace(program, bytes, good, { platform, start });
      expect([readFileSync(program, 'utf8'), started]).toEqual(['new program', ['new program']]);
      expect(readdirSync(dir)).toEqual(platform === 'win32' ? ['tool', 'tool.old'] : ['tool']);
      await tidy(program);
      expect(readdirSync(dir)).toEqual(['tool']);
    },
  );
});

describe('golden files and fakes', () => {
  const ID = 'testing/golden-files-and-fake-programs';
  it('takes out what differs, and nothing else', async () => {
    const { normalise } = await code(ID);
    const win = 'R:\\t\\tool test';
    expect(normalise(`wrote ${win}\\out\\a.txt in 12 ms\r\n`, win)).toBe('wrote <work>/out/a.txt in <time>\n');
    expect(normalise(JSON.stringify({ f: `${win}\\out\\a.txt` }), win)).toBe('{"f":"<work>/out/a.txt"}');
    expect(normalise('R:/t/tool test/out at 2026-12-31T10:00:00.000Z', win)).toBe('<work>/out at <date>');
    expect(normalise('3 files, 12 items, a\\b, 2026-12-31', win)).toBe('3 files, 12 items, a\\b, 2026-12-31');
  });
  it('compares, writes only when asked, and never in the build', async () => {
    const { golden } = await code(ID);
    const file = path.join(folder('golden'), 'deep', 'help.golden');
    await expect(golden(file, 'a\nb\n', { ci: false })).rejects.toThrow('is missing');
    await expect(golden(file, 'a\nb\n', { ci: true, update: true })).rejects.toThrow('never rewritten');
    expect(existsSync(file)).toBe(false);
    expect(await golden(file, 'a\nb\n', { ci: false, update: true })).toBe('written');
    writeFileSync(file, 'a\r\nb\r\n');
    expect(await golden(file, 'a\nb\n', { ci: true })).toBe('same');
    await expect(golden(file, 'a\nc\n', { ci: true })).rejects.toThrow('help.golden line 2\n  kept: b\n  now:  c');
    await expect(golden(file, 'a\nb\n\nmore', { ci: true })).rejects.toThrow('(end)');
  });
  it('starts a real fake in a folder with a space and a letter', async () => {
    const { workFolder, fakeProgram, runTool } = await code(ID);
    const dir: string = await workFolder();
    try {
      expect(dir).toMatch(/tool test ü /);
      const fake = await fakeProgram(dir, 'git', [
        { when: ['status'], out: 'clean ü\n' },
        { when: ['push'], err: 'refused\n', code: 7 },
      ]);
      const tricky = ['status', 'a b', 'say "hi" & del *', ''];
      expect(await runTool([...fake.command, ...tricky], { cwd: dir })).toEqual({
        code: 0,
        signal: null,
        out: 'clean ü\n',
        err: '',
      });
      expect(await runTool([...fake.command, 'push'], { cwd: dir })).toMatchObject({ code: 7, err: 'refused\n' });
      expect(await runTool([...fake.command, 'pull'], { cwd: dir })).toMatchObject({
        code: 99,
        err: 'fake git: no answer for ["pull"]\n',
      });
      const calls = await fake.calls();
      expect(calls.map((c: { args: string[] }) => c.args)).toEqual([tricky, ['push'], ['pull']]);
      expect(path.basename(calls[0].cwd)).toBe(path.basename(dir));
      if (process.platform !== 'win32')
        expect(
          await runTool(['git', 'status'], { cwd: dir, env: { PATH: `${dir}:${process.env.PATH}` } }),
        ).toMatchObject({ code: 0, out: 'clean ü\n' });
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  });
  it('passes no environment on, and stops what never ends', async () => {
    const { runTool } = await code(ID);
    process.env.KN19_SECRET = 'x';
    const show =
      'console.log(JSON.stringify([process.env.KN19_SECRET ?? null, process.env.TZ, require("os").homedir() === process.cwd()]))';
    const r = await runTool([process.execPath, '-e', show], { cwd: folder('env') });
    delete process.env.KN19_SECRET;
    expect(JSON.parse(r.out)).toEqual([null, 'UTC', true]);
    expect(
      (await runTool([process.execPath, '-e', 'setInterval(() => {}, 9)'], { cwd: temp, limit: 300 })).signal,
    ).toBe('SIGTERM');
    const echo = 'process.stdin.pipe(process.stdout)';
    expect((await runTool([process.execPath, '-e', echo], { cwd: temp, stdin: 'hi' })).out).toBe('hi');
    await expect(runTool(['no-such-program-kn19'], { cwd: temp })).rejects.toThrow('ENOENT');
  });
});

describe('flaky tests', () => {
  const ID = 'testing/flaky-found-proved-fixed';
  it('tells flaky from broken', async () => {
    const { sort } = await code(ID);
    const run = (test: string, commit: string, ...oks: number[]) => oks.map((ok) => ({ test, commit, ok: ok === 1 }));
    expect(
      sort([
        ...run('a', '1', 1, 0, 1, 1),
        ...run('b', '1', 1, 1),
        ...run('b', '2', 0, 0),
        ...run('c', '1', 0),
        ...run('c', '2', 1),
      ]),
    ).toEqual([
      { test: 'a', is: 'flaky', rate: 0.25 },
      { test: 'b', is: 'broken', rate: 0 },
      { test: 'c', is: 'steady', rate: 0 },
    ]);
  });
  it('counts the runs that prove a fix', async () => {
    const { runsToProve } = await code(ID);
    expect([runsToProve(0.05), runsToProve(0.01), runsToProve(0.5)]).toEqual([59, 299, 5]);
    expect(0.95 ** 59).toBeLessThan(0.05);
    expect(0.95 ** 58).toBeGreaterThan(0.05);
    for (const bad of [0, 1, NaN]) expect(() => runsToProve(bad)).toThrow('between 0 and 1');
  });
  it('finds the test that spoils another', async () => {
    const { spoiler } = await code(ID);
    const before = Array.from({ length: 200 }, (_, i) => `t${i}`);
    for (const guilty of ['t0', 't137', 't199']) {
      let runs = 0;
      const r = await spoiler(before, 'v', async (list: string[]) => (runs++, !list.includes(guilty)));
      expect(r.found).toEqual([guilty]);
      expect(runs).toBeLessThanOrEqual(18);
    }
    const two = await spoiler(['a', 'b', 'c', 'd'], 'v', async (l: string[]) => !(l.includes('a') && l.includes('d')));
    expect(two).toMatchObject({ found: ['a', 'b', 'c', 'd'], why: expect.stringContaining('more than one') });
    expect((await spoiler(before, 'v', async () => false)).why).toContain('alone too');
    expect((await spoiler(before, 'v', async () => true)).why).toContain('load or time');
  });
  it('waits for a fact, and says what it saw last', async () => {
    const { until, expired } = await code(ID);
    let t = 0;
    const clock = { now: () => t, pause: async (ms: number) => void (t += ms) };
    let n = 0;
    expect(await until(() => ++n === 4 && 'there', clock)).toBe('there');
    expect(t).toBe(60);
    await expect(until(() => 0, { ...clock, within: 100 })).rejects.toThrow('Not true within 100 ms. Last seen: 0');
    await expect(
      until(
        () => {
          throw new Error('no page');
        },
        { ...clock, within: 50 },
      ),
    ).rejects.toThrow('Last seen: no page');
    const row = { test: 'x', owner: 'Ada', reason: 'clock', until: '2026-12-31' };
    expect(
      expired(
        [
          row,
          { ...row, test: 'y', until: '2026-12-30' },
          { ...row, test: 'z', owner: '' },
          { test: 'w', owner: 'a', reason: 'b' },
        ],
        '2026-12-31',
      ),
    ).toEqual(['y', 'z', 'w']);
  });
});

describe('SDK for a growing API', () => {
  const ID = 'sdk-design/errors-pages-and-a-retry-budget';
  const answer = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    });
  const client = async (fetch: Code, o = {}) => {
    const { Client } = await code(ID);
    const waits: number[] = [];
    const said: string[] = [];
    return {
      waits,
      said,
      c: new Client({
        fetch,
        pause: async (ms: number) => void waits.push(ms),
        random: () => 1,
        warn: (t: string) => said.push(t),
        ...o,
      }),
    };
  };
  it('reads a problem, and survives one that is none', async () => {
    const { problemOf } = await code(ID);
    const full = await problemOf(
      answer(
        403,
        { type: 'https://e.example/no-credit', title: 'No credit', detail: 'Balance 30.', status: 200, balance: 30 },
        { 'content-type': 'application/problem+json; charset=utf-8', 'x-request-id': 'r1' },
      ),
    );
    expect(full).toMatchObject({
      name: 'ApiError',
      status: 403,
      type: 'https://e.example/no-credit',
      message: 'Balance 30.',
      more: { balance: 30 },
      requestId: 'r1',
    });
    expect(await problemOf(answer(502, '<html>', { 'content-type': 'text/html' }))).toMatchObject({
      status: 502,
      type: 'about:blank',
      message: 'The service answered 502.',
    });
    for (const odd of ['[1]', 'null', '{broken', '{"type":5,"detail":["x"]}'])
      expect(await problemOf(answer(500, odd))).toMatchObject({
        type: 'about:blank',
        message: 'The service answered 500.',
      });
  });
  it('lets 35 retries through in an outage, not 200', async () => {
    let asked = 0;
    const { c } = await client(async () => (asked++, answer(503)));
    for (let i = 0; i < 100; i++) await expect(c.send('GET', '/x')).rejects.toMatchObject({ status: 503 });
    expect(asked).toBe(135);
  });
  it('gives the price back when a retry works', async () => {
    const list = [answer(429), answer(200, 1), answer(500), answer(200, 2)];
    const { c, waits } = await client(async () => list.shift());
    expect(await c.send('GET', '/x')).toBe(1);
    expect(c.budget.left).toBe(500);
    c.budget.left = 100;
    expect(await c.send('GET', '/x')).toBe(2);
    expect([c.budget.left, waits]).toEqual([100, [1000, 50]]);
  });
  it('repeats a change only with a key, and nothing that is wrong', async () => {
    const calls: { headers: Record<string, string> }[] = [];
    const { c } = await client(async (_: string, o: never) => (calls.push(o), answer(503)));
    await expect(c.send('POST', '/x', { body: '{}' })).rejects.toThrow();
    expect(calls).toHaveLength(1);
    await expect(c.send('POST', '/x', { body: '{}', key: 'k1' })).rejects.toThrow();
    expect(calls.slice(1).map((x) => x.headers['idempotency-key'])).toEqual(['k1', 'k1', 'k1']);
    expect(calls[0]!.headers['api-version']).toBe('2026-12-01');
    let n = 0;
    const no = await client(async () => (n++, answer(422)));
    await expect(no.c.send('GET', '/x')).rejects.toMatchObject({ status: 422 });
    expect(n).toBe(1);
    const dead = await client(async () => {
      n++;
      throw new TypeError('fetch failed');
    });
    await expect(dead.c.send('GET', '/x')).rejects.toThrow('fetch failed');
    expect(n).toBe(4);
  });
  it('walks all pages, goes on where it stopped, and sees a loop', async () => {
    const pages: Record<string, object> = {
      '/p': { items: [1, 2], next_page_token: 'a/b' },
      '/p?page_token=a%2Fb': { items: [], next_page_token: 'c' },
      '/p?page_token=c': { items: [3], next_page_token: '' },
    };
    const { c } = await client(async (p: string) => answer(200, pages[p]));
    const all: number[] = [];
    for await (const x of c.list('/p')) all.push(x);
    expect(all).toEqual([1, 2, 3]);
    const first = (await c.list('/p').pages().next()).value;
    expect(first).toEqual({ items: [1, 2], next: 'a/b' });
    for await (const x of c.list('/p', { from: first.next })) first.items.push(x);
    expect(first.items).toEqual([1, 2, 3]);
    const loop = await client(async () => answer(200, { items: [1], next_page_token: 'same' }));
    await expect(
      (async () => {
        for await (const _ of loop.c.list('/p'));
      })(),
    ).rejects.toThrow('same page token twice');
  });
  it('warns once about an address that ends', async () => {
    const { c, said } = await client(async () =>
      answer(200, 1, { deprecation: '@1798675200', sunset: 'Wed, 30 Jun 2027 00:00:00 GMT' }),
    );
    await c.send('GET', '/old?a=1');
    await c.send('GET', '/old?a=2');
    expect(said).toEqual(['/old is deprecated and ends on Wed, 30 Jun 2027 00:00:00 GMT. Update this SDK.']);
  });
});

describe('generated or by hand', () => {
  const ID = 'sdk-design/generated-or-by-hand';
  const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  const json = (schema: object) => ({ content: { 'application/json': { schema } } });
  const spec = {
    openapi: '3.1.1',
    paths: {
      '/parcels': {
        get: {
          operationId: 'listParcels',
          parameters: [{ name: 'limit', in: 'query' }, { $ref: '#/components/parameters/Team' }],
          responses: { 200: json(ref('List')), default: json(ref('Problem')) },
        },
        post: {
          operationId: 'createParcel',
          requestBody: { required: true, ...json(ref('New')) },
          responses: { 201: json(ref('Parcel')), 400: json(ref('Problem')) },
        },
      },
      '/parcels/{id}': {
        get: { operationId: 'getParcel', responses: { 200: json(ref('Parcel')), 404: json(ref('Problem')) } },
      },
      '/parcels/newest': {
        get: { operationId: 'newestParcel', responses: { 200: json(ref('Parcel')), 404: json(ref('Problem')) } },
      },
    },
    components: {
      parameters: { Team: { name: 'team', in: 'query', required: true } },
      schemas: {
        New: { type: 'object', required: ['to'], properties: { to: {}, grams: {} } },
        Parcel: { type: 'object' },
        List: { type: 'object' },
        Problem: { type: 'object' },
      },
    },
  };
  const calls = [
    { method: 'GET', url: '/parcels?team=1&limit=5' },
    { method: 'POST', url: 'https://api.example/parcels', body: { to: 'Ada', grams: 5 } },
    { method: 'GET', url: '/parcels/7' },
    { method: 'GET', url: '/parcels/newest' },
  ];
  it('says what to repair before generating', async () => {
    const { ready } = await code(ID);
    // A name behind a $ref is a name: these answers are fine.
    const named = structuredClone(spec);
    expect(ready(named)).toEqual([]);
    const poor = {
      paths: {
        '/a': { get: { responses: { 200: json({ type: 'object' }) } } },
        '/b': {
          get: { operationId: 'x', responses: { 200: {}, 500: {} } },
          put: { operationId: 'x', responses: { 204: {}, 400: {} } },
        },
      },
    };
    expect(ready(poor)).toEqual([
      'GET /a: no operationId, so the method gets an invented name',
      'GET /a: no error answer, so errors have no type',
      'GET /a: the answer has no name, so neither has its type',
      'PUT /b: operationId x is also GET /b',
    ]);
  });
  it('sees each way a client drifts from the description', async () => {
    const { drift } = await code(ID);
    expect(drift(spec, calls)).toEqual([]);
    const changed = (i: number, o: object) =>
      drift(
        spec,
        calls.map((c, n) => (n === i ? { ...c, ...o } : c)),
      );
    expect(changed(0, { url: '/parcels?limt=5' })).toEqual([
      'listParcels: team is missing in the query',
      'listParcels: the query has no limt',
    ]);
    expect(changed(1, { body: { too: 'Ada' } })).toEqual([
      'createParcel: to is missing in the body',
      'createParcel: the body has no too',
    ]);
    expect(changed(1, { body: undefined })).toEqual(['createParcel: no body']);
    expect(changed(2, { url: '/parcel/7' })).toEqual([
      'GET /parcel/7: not in the description',
      'getParcel: no method, and not left out on purpose',
    ]);
    expect(drift(spec, calls.slice(0, 3))).toEqual(['newestParcel: no method, and not left out on purpose']);
    expect(drift(spec, calls.slice(0, 3), ['newestParcel'])).toEqual([]);
    expect(() => drift({ paths: { '/a': { get: { parameters: [{ $ref: 'other.json#/x' }] } } } }, [])).toThrow(
      "Can't follow",
    );
  });
});

describe('licences', () => {
  const ID = 'supply-chain/licence-expressions-and-what-fits';
  it('reads an expression in the order of the standard', async () => {
    const { parse, choices } = await code(ID);
    const flat = (t: string) =>
      choices(parse(t)).map((l: { id: string; with?: string }[]) =>
        l.map((x) => (x.with ? `${x.id} WITH ${x.with}` : x.id)).join(' & '),
      );
    expect(flat('LGPL-2.1-only OR BSD-3-Clause AND MIT')).toEqual(['LGPL-2.1-only', 'BSD-3-Clause & MIT']);
    expect(flat('(LGPL-2.1-only OR BSD-3-Clause) AND MIT')).toEqual(['LGPL-2.1-only & MIT', 'BSD-3-Clause & MIT']);
    expect(flat('(MIT or(Apache-2.0))and ISC')).toEqual(['MIT & ISC', 'Apache-2.0 & ISC']);
    expect(flat('GPL-2.0+ WITH Classpath-exception-2.0 OR DocumentRef-a:LicenseRef-b')).toEqual([
      'GPL-2.0+ WITH Classpath-exception-2.0',
      'DocumentRef-a:LicenseRef-b',
    ]);
    for (const bad of [
      '',
      'MIT OR',
      'AND MIT',
      'MIT Apache-2.0',
      '(MIT',
      'MIT)',
      '()',
      'MIT And ISC',
      'MIT WITH',
      'GPL-2.0 +',
      'MIT/ISC',
      'licenseref-x:y',
      'MIT WITH (x)',
    ])
      expect(() => parse(bad), bad).toThrow(/at word \d/);
    expect(() => choices(parse(Array(11).fill('(MIT OR ISC)').join(' AND ')))).toThrow('by hand');
  });
  it('works out whether parts fit, and asks when it does not know', async () => {
    const { fits, possibleGoals } = await code(ID);
    const parts = (...l: string[]) => l.map((licence, i) => ({ name: `p${i}`, licence }));
    const goals = (...l: string[]) => possibleGoals(parts(...l));
    expect(goals('Apache-2.0', 'GPL-2.0-only')).toEqual([]);
    expect(goals('Apache-2.0', 'GPL-2.0')).toEqual([]);
    expect(goals('Apache-2.0', 'GPL-2.0-or-later')).toEqual(['gpl-3.0-only', 'agpl-3.0-only']);
    expect(goals('apache-2.0', 'GPL-2.0+')).toEqual(['gpl-3.0-only', 'agpl-3.0-only']);
    expect(goals('MIT', 'BSD-3-Clause', 'ISC')).toHaveLength(5);
    expect(goals('GPL-2.0-only', 'GPL-3.0-only')).toEqual([]);
    expect(goals('MPL-2.0', 'GPL-2.0-only')).toEqual(['gpl-2.0-only']);
    expect(goals('MPL-2.0-no-copyleft-exception', 'GPL-3.0-only')).toEqual([]);
    expect(goals('AGPL-3.0-only', 'GPL-3.0-or-later')).toEqual(['agpl-3.0-only']);
    expect(goals('GPL-2.0-only OR MIT', 'Apache-2.0')).toContain('closed');
    expect(goals('MIT AND GPL-3.0-only')).not.toContain('closed');
    expect(fits(parts('GPL-2.0-only OR MIT'), 'closed').rows[0]).toEqual({
      name: 'p0',
      answer: 'fits',
      take: ['MIT'],
      owes: ['its notice'],
    });
    for (const unknown of [
      'CDDL-1.0',
      'LicenseRef-x',
      'SEE LICENSE IN a.txt',
      'UNLICENSED',
      'GPL-2.0-only WITH Classpath-exception-2.0',
      'NOASSERTION',
      '',
    ])
      expect(fits(parts('MIT', unknown), 'closed').answer, unknown).toBe('ask');
    expect(fits([{ name: 'x' }], 'closed').answer).toBe('ask');
    expect(fits([], 'closed').answer).toBe('ask');
    expect(fits(parts('CDDL-1.0', 'GPL-3.0-only'), 'closed').answer).toBe('clash');
    expect(() => fits(parts('MIT'), 'freeware')).toThrow('no goal');
  });
});

describe('parts list and proof of origin', () => {
  const ID = 'supply-chain/parts-list-and-proof-of-origin';
  const part = (name: string, o = {}) => ({
    'bom-ref': name,
    name,
    version: '1.0.0',
    purl: `pkg:npm/${name}@1.0.0`,
    manufacturer: { name: 'Example' },
    hashes: [{ alg: 'SHA-256', content: 'ab12' }],
    licenses: [{ license: { id: 'MIT' } }],
    ...o,
  });
  const bom = {
    bomFormat: 'CycloneDX',
    specVersion: '1.7',
    version: 1,
    signature: { value: 'x' },
    metadata: {
      timestamp: '2026-12-31T00:00:00Z',
      authors: [{ name: 'Ada' }],
      lifecycles: [{ phase: 'build' }],
      tools: { components: [{ name: 'lister', version: '2.0' }] },
      component: part('app'),
    },
    components: [part('log', { components: [part('inner')] })],
    dependencies: [{ ref: 'app', dependsOn: ['log'] }, { ref: 'log' }, { ref: 'inner' }],
  };
  it('names each of the 17 fields when it is missing', async () => {
    const { sbomGaps } = await code(ID);
    expect(sbomGaps(bom)).toEqual({ missing: [], open: [] });
    expect(sbomGaps({}).missing).toEqual([
      ...[
        'author',
        'signature',
        'format name',
        'format version',
        'generation context',
        'timestamp',
        'tool name',
        'tool version',
        'list version',
      ].map((f) => `list: ${f}`),
      'list: parts',
    ]);
    expect(sbomGaps({}, { signedBeside: true }).missing).not.toContain('list: signature');
    const bare = sbomGaps({
      ...bom,
      components: [{ name: 'log', components: [{}] }],
      dependencies: [{ ref: 'app' }],
    }).missing;
    expect(bare).toEqual([
      ...['producer', 'version', 'identifier', 'hash', 'licence', 'dependencies'].map((f) => `log: ${f}`),
      ...['producer', 'name', 'version', 'identifier', 'hash', 'licence', 'dependencies'].map((f) => `a part: ${f}`),
    ]);
    const said = part('log', {
      version: '',
      hashes: [{ alg: 'SHA-256', content: 'zz' }],
      properties: [
        { name: 'example:unknown', value: 'version' },
        { name: 'example:withheld', value: 'hash' },
      ],
    });
    expect(sbomGaps({ ...bom, components: [said, part('inner')] })).toEqual({
      missing: [],
      open: ['log: version unknown', 'log: hash withheld'],
    });
  });
  it('signs the bytes of the standard', async () => {
    const { signedBytes } = await code(ID);
    expect(signedBytes('http://example.com/HelloWorld', Buffer.from('hello world')).toString()).toBe(
      'DSSEv1 29 http://example.com/HelloWorld 11 hello world',
    );
    expect(signedBytes('x', Buffer.from('ü')).toString()).toBe('DSSEv1 1 x 2 ü');
  });
  it('accepts only what is all as expected', async () => {
    const { checkOrigin, signedBytes } = await code(ID);
    const [ours, other] = [generateKeyPairSync('ed25519'), generateKeyPairSync('ed25519')];
    const file = Buffer.from('the program');
    const type = 'application/vnd.in-toto+json';
    const B = 'https://builder.example/v1';
    const statement = (o = {}, p = {}) => ({
      _type: 'https://in-toto.io/Statement/v1',
      predicateType: 'https://slsa.dev/provenance/v1',
      subject: [{ name: 'tool', digest: { sha256: createHash('sha256').update(file).digest('hex') } }],
      predicate: {
        buildDefinition: {
          buildType: 'https://b.example/t',
          externalParameters: { source: 'https://git.example/tool', ref: 'refs/tags/v1', ...p },
        },
        runDetails: { builder: { id: B } },
      },
      ...o,
    });
    const seal = (s: object, key = ours.privateKey, payloadType = type) => {
      const body = Buffer.from(JSON.stringify(s));
      return {
        payloadType,
        payload: body.toString('base64'),
        signatures: [{ sig: sign(null, signedBytes(payloadType, body), key).toString('base64') }],
      };
    };
    const keys = [{ key: ours.publicKey, builder: B }];
    const want = {
      source: 'https://git.example/tool',
      ref: 'refs/tags/v1',
      buildType: 'https://b.example/t',
      parameters: ['flavour'],
    };
    const why = (e: object, f = file, k = keys, w = want) => checkOrigin(e, f, k, w).why;
    expect(checkOrigin(seal(statement({}, { flavour: 'x' })), file, keys, want)).toMatchObject({ ok: true });
    expect(why(seal(statement(), other.privateKey))).toContain('no signature');
    const bent = seal(statement());
    bent.payload = Buffer.from(JSON.stringify(statement({}, { ref: 'refs/tags/v2' }))).toString('base64');
    expect(why(bent)).toContain('no signature');
    expect(why(seal(statement()), Buffer.from('the progrxm'))).toBe('it is about another file');
    expect(why(seal(statement({}, { ref: 'refs/heads/test' })))).toBe('built from refs/heads/test, not refs/tags/v1');
    expect(why(seal(statement({}, { source: 'https://git.example/fork' })))).toBe(
      'built from https://git.example/fork',
    );
    expect(why(seal(statement({}, { secretFlag: 1 })))).toContain('secretFlag');
    expect(why(seal(statement({ predicateType: 'https://x.example' })))).toBe('not a provenance statement');
    expect(why(seal(statement(), ours.privateKey, 'application/json'))).toBe('another kind of payload');
    expect(why(seal(statement()), file, [{ key: ours.publicKey, builder: 'https://laptop.example' }])).toContain(
      'may not speak for',
    );
    expect(why(seal(statement()), file, keys, { ...want, buildType: 'https://b.example/other' })).toBe(
      'built in another way',
    );
  });
});

describe('package names and bad parts', () => {
  const ID = 'supply-chain/part-names-and-bad-parts';
  it('reads and writes the examples of the standard', async () => {
    const { parsePurl, toPurl, osvName } = await code(ID);
    expect(parsePurl('pkg:npm/%40angular/animation@12.3.1')).toMatchObject({
      type: 'npm',
      namespace: '@angular',
      name: 'animation',
      version: '12.3.1',
    });
    for (const same of [
      'pkg:npm/%40angular/animation@12.3.1',
      'pkg:deb/debian/curl@7.50.3-1?arch=i386&distro=jessie',
      'pkg:deb/debian/attr@1:2.4.47-2%2Bb1?arch=source',
      'pkg:maven/org.apache.xmlgraphics/batik-anim@1.9.1?classifier=sources',
      'pkg:golang/github.com/gorilla/context@234fd47e07d1004f0aed9c',
      'pkg:npm/JSONStream@1.3.5',
    ])
      expect(toPurl(parsePurl(same))).toBe(same);
    for (const way of ['pkg:pypi/My_Pkg@1.0', 'pkg:PyPI/my.pkg@1.0', 'pkg:pypi/my-pkg@1.0', 'pkg://pypi/MY--pkg@1.0?'])
      expect(toPurl(parsePurl(way)), way).toBe('pkg:pypi/my-pkg@1.0');
    expect(toPurl(parsePurl('pkg:github/Package-URL/Purl-Spec@244fd47?b=2&A=1#sub/dir'))).toBe(
      'pkg:github/package-url/purl-spec@244fd47?a=1&b=2',
    );
    expect(osvName(parsePurl('pkg:maven/org.example/Lib@1'))).toEqual({ ecosystem: 'Maven', name: 'org.example:Lib' });
    expect(osvName(parsePurl('pkg:npm/%40a/b'))).toEqual({ ecosystem: 'npm', name: '@a/b' });
    expect(toPurl(parsePurl('pkg:Nuget/EnterpriseLibrary.Common@6.0.1304'))).toBe(
      'pkg:nuget/EnterpriseLibrary.Common@6.0.1304',
    );
    for (const bad of ['npm/x', 'pkg:npm', 'pkg:npm/', '@a/b', 'pkg:npm/a@1?in%20production=true'])
      expect(() => parsePurl(bad), bad).toThrow();
  });
  it('matches versions listed and in ranges, and says when it cannot', async () => {
    const { affected } = await code(ID);
    const entry = (o: object, ecosystem = 'npm', name = '@a/b') => ({
      id: 'X-1',
      affected: [{ package: { ecosystem, name }, ...o }],
    });
    const at = (v: string, o: object) => affected(entry(o), `pkg:npm/%40a/b@${v}`);
    expect([at('5.6.1', { versions: ['5.6.1'] }), at('5.6.0', { versions: ['5.6.1'] })]).toEqual(['yes', 'no']);
    const range = (...events: object[]) => ({ ranges: [{ type: 'SEMVER', events }] });
    const fixed = range({ fixed: '2.10.0' }, { introduced: '2.0.0' });
    expect(
      ['1.9.9', '2.0.0-rc.1', '2.0.0', '2.9.1', '2.10.0-beta', '2.10.0', '3.0.0'].map((v) => at(v, fixed)),
    ).toEqual(['no', 'no', 'yes', 'yes', 'yes', 'no', 'no']);
    const twice = range({ introduced: '0' }, { last_affected: '1.0.0' }, { introduced: '3.0.0' });
    expect(['0.0.1', '1.0.0', '1.0.1', '3.0.0'].map((v) => at(v, twice))).toEqual(['yes', 'yes', 'no', 'yes']);
    expect(['1.0.0', '2.0.0'].map((v) => at(v, range({ introduced: '0' }, { limit: '2.0.0' })))).toEqual(['yes', 'no']);
    const beta = range({ introduced: '2.0.0-beta.10' });
    expect(
      ['2.0.0-beta.9', '2.0.0-beta.10', '2.0.0-beta.10.1', '2.0.0-alpha', '2.0.0-beta.x'].map((v) => at(v, beta)),
    ).toEqual(['no', 'yes', 'yes', 'no', 'yes']);
    expect(at('2024a', fixed)).toBe('unsure');
    const python = { ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }] }] };
    expect(affected(entry(python, 'PyPI', 'My.Pkg'), 'pkg:pypi/my_pkg@1.0')).toBe('unsure');
    expect(affected(entry({ ...python, versions: ['1.0'] }, 'PyPI', 'My.Pkg'), 'pkg:pypi/my_pkg@1.0')).toBe('yes');
    expect(affected(entry({ ...python, versions: ['1.0'] }, 'PyPI', 'My.Pkg'), 'pkg:pypi/my_pkg@1.1')).toBe('no');
    expect(affected(entry({ versions: ['1.0.0'] }), 'pkg:npm/b@1.0.0')).toBe('no');
    expect(affected(entry({ versions: ['1.0.0'] }), 'pkg:npm/%40a/b')).toBe('unsure');
    expect(affected(entry({ versions: ['1.0.0'] }, 'npm', '*'), 'pkg:npm/c@1.0.0')).toBe('yes');
    expect(affected(entry({}), 'pkg:swift/x/y@1')).toBe('unsure');
    expect(affected(entry({ versions: ['1.0.0'] }, 'NuGet', 'Some.Part'), 'pkg:nuget/some.part@1.0.0')).toBe('yes');
    expect(affected(entry({ versions: ['1.0.0'] }, 'npm', 'JSONStream'), 'pkg:npm/jsonstream@1.0.0')).toBe('no');
    expect(affected({ ...entry({ versions: ['1.0.0'] }), withdrawn: '2026-01-01' }, 'pkg:npm/%40a/b@1.0.0')).toBe('no');
  });
  it('stops, waits, replaces or uses', async () => {
    const { verdict } = await code(ID);
    const now = Date.parse('2026-12-31T00:00:00Z');
    const says = (o: object) => verdict({ ids: [], status: 'active', published: '2026-12-01T00:00:00Z', ...o }, now).do;
    expect(says({})).toBe('use');
    expect(says({ ids: ['GHSA-1', 'MAL-2025-46969'], published: '2026-12-31T00:00:00Z' })).toBe('stop');
    expect(says({ status: 'quarantined' })).toBe('stop');
    expect([
      says({ published: '2026-12-29T00:00:00Z' }),
      says({ published: '2026-12-28T00:00:00Z' }),
      says({ published: undefined }),
    ]).toEqual(['wait', 'use', 'wait']);
    for (const o of [
      { deprecated: 'use y' },
      { sourceArchived: true },
      { status: 'archived' },
      { status: 'deprecated' },
    ])
      expect(says(o)).toBe('replace');
  });
});

describe('one repository or several', () => {
  const ID = 'repositories/one-or-several-and-only-what-changed';
  const packages = {
    types: { dir: 'packages/types', needs: [] as string[] },
    log: { dir: 'packages/log', needs: [] as string[] },
    api: { dir: 'apps/api', needs: ['types', 'log'] },
    web: { dir: 'apps/web', needs: ['types'] },
    admin: { dir: 'apps/web/admin', needs: ['web'] },
  };
  it('builds what changed and everybody who uses it', async () => {
    const { affected } = await code(ID);
    const names = (...files: string[]) => [...affected(packages, files).keys()].sort();
    expect(names('packages/types/a.ts')).toEqual(['admin', 'api', 'types', 'web']);
    expect(names('packages/log/a.ts')).toEqual(['api', 'log']);
    expect(names('apps/web/admin/x.ts')).toEqual(['admin']);
    expect(names('apps/website.txt')).toHaveLength(5);
    expect(names('pnpm-lock.yaml')).toHaveLength(5);
    expect(names('README.md', 'docs/a.md')).toEqual([]);
    expect(Object.fromEntries(affected(packages, ['packages/types/a.ts']))).toEqual({
      types: 'packages/types/a.ts changed',
      api: 'uses types',
      web: 'uses types',
      admin: 'uses web',
    });
  });
  it('orders them, and refuses a circle or a stranger', async () => {
    const { waves, affected } = await code(ID);
    expect(waves(packages)).toEqual([['types', 'log'], ['api', 'web'], ['admin']]);
    expect(() => waves({ a: { dir: 'a', needs: ['b'] }, b: { dir: 'b', needs: ['a'] } })).toThrow('circle: a, b');
    expect(() => affected({ a: { dir: 'a', needs: ['nope'] } }, [])).toThrow("isn't here");
  });
  it('changes exactly the keys that depend on a change', async () => {
    const { keys } = await code(ID);
    const files = {
      'packages/types/a.ts': '1',
      'packages/log/a.ts': '1',
      'apps/api/a.ts': '1',
      'apps/web/a.ts': '1',
      'apps/web/admin/a.ts': '1',
      'lock.yaml': '1',
    };
    const first = keys(packages, files, { node: 24 });
    const differs = (f: object, s: object = { node: 24 }) =>
      Object.entries(keys(packages, { ...files, ...f }, s))
        .filter(([n, k]) => k !== first[n])
        .map(([n]) => n)
        .sort();
    expect(differs({})).toEqual([]);
    expect(keys(packages, Object.fromEntries(Object.entries(files).reverse()), { node: 24 })).toEqual(first);
    expect(differs({ 'packages/log/a.ts': '2' })).toEqual(['api', 'log']);
    expect(differs({ 'apps/web/new.ts': '1' })).toEqual(['admin', 'web']);
    expect(differs({ 'lock.yaml': '2' })).toHaveLength(5);
    expect(differs({}, { node: 25 })).toHaveLength(5);
  });
  it('sees a use that the package does not declare', async () => {
    const { undeclared } = await code(ID);
    expect(
      undeclared(packages, [
        { file: 'apps/web/a.ts', name: 'log' },
        { file: 'apps/web/a.ts', name: 'types' },
        { file: 'apps/web/a.ts', name: 'web' },
        { file: 'apps/web/a.ts', name: 'react' },
      ]),
    ).toEqual(["apps/web/a.ts uses log, but its package doesn't say so"]);
  });
});

describe('Git work that got lost', () => {
  const ID = 'repositories/get-lost-git-work-back';
  // Settings of this PC stay out: no signing, no hooks, a made-up name.
  const config = {
    'user.name': 'Ada',
    'user.email': 'ada@example.com',
    'commit.gpgsign': 'false',
    'core.hooksPath': '',
    'core.autocrlf': 'false',
    'init.defaultBranch': 'main',
    'gc.auto': '0',
    'maintenance.auto': 'false',
  };
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: path.join(temp, 'no-config'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_COUNT: String(Object.keys(config).length),
    ...Object.fromEntries(
      Object.entries(config).flatMap(([k, v], i) => [
        [`GIT_CONFIG_KEY_${i}`, k],
        [`GIT_CONFIG_VALUE_${i}`, v],
      ]),
    ),
  };
  let clock = 1_798_700_000;
  const run = (repo: string, ...args: string[]) =>
    execFileSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      stdio: 'pipe',
      env: { ...env, GIT_AUTHOR_DATE: `${++clock} +0000`, GIT_COMMITTER_DATE: `${clock} +0000` },
    }).trim();
  const commit = (repo: string, file: string, text: string) => {
    writeFileSync(path.join(repo, file), text);
    run(repo, 'add', file);
    run(repo, 'commit', '-m', `${file} ${text.slice(0, 9)}`);
    return run(repo, 'rev-parse', 'HEAD');
  };
  const fresh = (name: string) => {
    const repo = folder(name);
    run(repo, 'init');
    commit(repo, 'a.txt', 'one');
    return repo;
  };
  const withEnv = async <T>(work: () => Promise<T>) => {
    const before = { ...process.env };
    Object.assign(process.env, env);
    try {
      return await work();
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k];
      Object.assign(process.env, before);
    }
  };

  it('finds commits after a reset and a deleted branch, a dropped stash and an added file', () =>
    withEnv(async () => {
      const { lost, rescue } = await code(ID);
      const repo = fresh('lost');
      const two = commit(repo, 'a.txt', 'two');
      const three = commit(repo, 'a.txt', 'three');
      run(repo, 'reset', '--hard', 'HEAD~2');
      expect(run(repo, 'rev-parse', 'HEAD@{1}')).toBe(three);
      run(repo, 'switch', '-c', 'feature');
      const gone = commit(repo, 'b.txt', 'feature');
      run(repo, 'switch', 'main');
      run(repo, 'branch', '-D', 'feature');
      writeFileSync(path.join(repo, 'a.txt'), 'stashed');
      run(repo, 'stash');
      expect(lost(repo).commits.map((c: { id: string }) => c.id)).toEqual([gone, three]);
      run(repo, 'stash', 'drop');
      writeFileSync(path.join(repo, 'c.txt'), 'only added');
      run(repo, 'add', 'c.txt');
      run(repo, 'rm', '--cached', '-q', 'c.txt');
      const found = lost(repo);
      expect(found.commits.map((c: { subject: string }) => c.subject)).toEqual([
        expect.stringMatching(/^WIP on main/),
        'b.txt feature',
        'a.txt three',
      ]);
      expect(found.files.map((id: string) => run(repo, 'cat-file', '-p', id))).toEqual(['only added']);
      expect(rescue(repo, three, 'rescue')).toBe(three);
      expect(run(repo, 'log', '--format=%H', 'rescue')).toContain(two);
      expect(lost(repo).commits).toHaveLength(2);
      expect(() => rescue(repo, gone, 'rescue')).toThrow();
      expect(run(repo, 'rev-parse', 'rescue')).toBe(three);
    }));

  it('says what Git is in the middle of, in a worktree too', () =>
    withEnv(async () => {
      const { state } = await code(ID);
      const repo = fresh('state');
      expect(state(repo)).toEqual({ branch: 'main', during: null, wayOut: null, open: 0 });
      run(repo, 'branch', 'other');
      commit(repo, 'a.txt', 'here');
      const tree = path.join(temp, 'state tree');
      run(repo, 'worktree', 'add', tree, 'other');
      commit(tree, 'a.txt', 'there');
      const fails = (...args: string[]) => expect(() => run(tree, ...args)).toThrow();
      fails('merge', 'main');
      expect(state(tree)).toEqual({ branch: 'other', during: 'a merge', wayOut: 'git merge --abort', open: 1 });
      expect(state(repo).during).toBeNull();
      run(tree, 'merge', '--abort');
      expect(state(tree)).toMatchObject({ during: null, open: 0 });
      fails('rebase', 'main');
      expect(state(tree)).toMatchObject({ branch: null, during: 'a rebase' });
      run(tree, 'rebase', '--abort');
      fails('cherry-pick', 'main');
      expect(state(tree).during).toBe('a cherry-pick');
      run(tree, 'cherry-pick', '--abort');
      run(tree, 'bisect', 'start');
      expect(state(tree).during).toBe('a bisect');
      run(tree, 'bisect', 'reset');
      // The rows of the table about worktrees.
      expect(() => run(repo, 'switch', 'other')).toThrow();
      rmSync(tree, { recursive: true, force: true });
      run(repo, 'worktree', 'prune');
      run(repo, 'switch', 'other');
      expect(state(repo).branch).toBe('other');
    }));

  it('undoes a merge both ways, and brings a reverted branch in again', () =>
    withEnv(async () => {
      const repo = fresh('merge');
      run(repo, 'switch', '-c', 'feature');
      commit(repo, 'b.txt', 'feature');
      run(repo, 'switch', 'main');
      const before = commit(repo, 'a.txt', 'main');
      run(repo, 'merge', 'feature', '-m', 'merge');
      run(repo, 'reset', '--keep', 'ORIG_HEAD');
      expect(run(repo, 'rev-parse', 'HEAD')).toBe(before);
      run(repo, 'merge', 'feature', '-m', 'merge');
      const has = () => existsSync(path.join(repo, 'b.txt'));
      run(repo, 'revert', '--no-edit', '-m', '1', 'HEAD');
      const revert = run(repo, 'rev-parse', 'HEAD');
      expect(has()).toBe(false);
      expect(run(repo, 'merge', 'feature')).toContain('Already up to date');
      run(repo, 'revert', '--no-edit', revert);
      expect(has()).toBe(true);
      run(repo, 'reset', '--soft', 'HEAD~1');
      expect([has(), run(repo, 'status', '--porcelain')]).toEqual([true, 'A  b.txt']);
    }));

  it('finds a big file that was deleted since, and only what is new before a push', () =>
    withEnv(async () => {
      const { big } = await code(ID);
      const repo = fresh('big');
      commit(repo, 'old big ü.bin', 'x'.repeat(3000));
      unlinkSync(path.join(repo, 'old big ü.bin'));
      run(repo, 'commit', '-am', 'deleted');
      run(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
      commit(repo, 'new.bin', 'y'.repeat(5000));
      expect(big(repo, 1000).map((b: { bytes: number }) => b.bytes)).toEqual([5000, 3000]);
      expect(big(repo, 1000, ['HEAD', '--not', '--remotes'])).toEqual([{ bytes: 5000, file: 'new.bin' }]);
      expect(big(repo)).toEqual([]);
    }));
});

describe('code review', () => {
  const ID = 'code-review/findings-with-a-failing-input';
  it('keeps the findings that are true, and drops the guess', async () => {
    const { FINDINGS, judge, refund, refundRepaired } = await code(ID);
    const all = async (before: Code, after: Code) => Promise.all(FINDINGS.map((f: Code) => judge(f, before, after)));
    expect(await all(undefined, refund)).toEqual([
      'broken by this change',
      'broken by this change',
      'broken by this change',
      'not a fault',
    ]);
    expect(await all(refund, refund)).toEqual([
      'was there before',
      'was there before',
      'was there before',
      'not a fault',
    ]);
    expect(await all(refund, refundRepaired)).toEqual(Array(4).fill('not a fault'));
  });
  it('holds when two refunds come at the same moment, and with the test the author wrote', async () => {
    const { refund, refundRepaired } = await code(ID);
    for (const [f, most] of [
      [refund, 120],
      [refundRepaired, 60],
    ] as const) {
      const order = { id: 1, paid: 100, refunded: 0 };
      let sent = 0;
      const pay = async (_: number, c: number) => {
        await Promise.resolve();
        sent += c;
      };
      await Promise.allSettled([f(order, 60, pay), f(order, 60, pay)]);
      expect(sent).toBe(most);
      const fine = { id: 1, paid: 100, refunded: 0 };
      await f(fine, 40, pay);
      expect(fine.refunded).toBe(40);
    }
    await expect(refundRepaired({ id: 1, paid: 100, refunded: 0 }, NaN, async () => {})).rejects.toThrow(
      'not an amount',
    );
    await expect(refundRepaired({ id: 1, paid: 100, refunded: 0 }, 0, async () => {})).rejects.toThrow('not an amount');
  });
  it('puts risky files first, in portions', async () => {
    const { readingOrder } = await code(ID);
    const r = readingOrder(
      [
        '10\t2\tsrc/list.ts',
        '200\t0\tdb/migrations/7.sql',
        '150\t20\tsrc/auth/login.ts',
        '5\t40\ttests/list.test.ts',
        '9000\t1\tpnpm-lock.yaml',
        '-\t-\timg/logo.png',
        '3\t1\t.github/workflows/x.yml',
      ].join('\n'),
    );
    expect(r.sessions).toEqual([
      ['db/migrations/7.sql', 'src/auth/login.ts', '.github/workflows/x.yml', 'src/list.ts', 'img/logo.png'],
      ['tests/list.test.ts'],
    ]);
    expect(r.notRead).toEqual(['pnpm-lock.yaml']);
    expect(r.ask).toEqual([
      '431 lines: can this be split?',
      'tests/list.test.ts lost more than it gained. What is no longer tested?',
    ]);
    expect(readingOrder('5\t1\tsrc/pay.ts').ask).toEqual(['No test changed. What shows that it works?']);
    expect(readingOrder('400\t0\tsrc/a.ts\n0\t0\ttests/a.test.ts').ask).toEqual([]);
    expect(readingOrder('')).toEqual({ sessions: [], ask: [], notRead: [] });
  });
});

it('ran the code of every guide', () => {
  expect([...used].sort()).toEqual(entries.map((e) => e.id).sort());
});

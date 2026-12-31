// The guides on desktop, mobile, web and subscription products (electron/knowledge/packs/depth-clients.json). Each
// JavaScript example is taken out of the guide as it is written there and run here, so "tested" is about the very text
// a chat reads. Made-up data only: no network, no store, no signing service, no phone and no database server.
// tests/qa/depth-clients/postgres.mjs runs the SQL. What stays untried stands in each guide under "Not tried here".
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { searchKnowledge } from '../../electron/knowledge/retrieve';
import { checkEntry } from '../../electron/knowledge/schema';
import type { WorkspaceId } from '../../electron/shared/workspace';

const ROOT = path.join(import.meta.dirname, '../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/depth-clients');

// The everyday words of these guides, for as long as they aren't in asked.ts. The public source has no tests/qa.
vi.mock('../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../qa/depth-clients/asked.json');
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
const entries = readPack('depth-clients.json');

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const used = new Set<string>();
async function code(id: string): Promise<Record<string, Code>> {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`no guide ${id}`);
  used.add(id);
  const js = [...entry.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
  const text = Buffer.from(js).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Code>;
}
/** A seeded random source of the test's own. */
function chance(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (((s >>> 8) ^ (s << 5)) >>> 0) / 4294967296;
  };
}
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const TODAY = '2026-12-30';

describe('the pack', () => {
  it('has guides in the agreed format', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      if (!/^(desktop|mobile|web|saas)\/[a-z0-9]+(-[a-z0-9]+)*\/[a-z0-9]+(-[a-z0-9]+)*$/.test(e.id)) say('id');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 2 || e.sources.some((s) => !s.startsWith('https://'))) say('sources');
      const heads = [...e.body.replace(/^```[\s\S]*?^```$/gm, '').matchAll(/^## (.+)$/gm)].map((h) => h[1]);
      if (heads.join() !== 'Decision,Alternatives,Worked example,Failure modes,Checks') say(`parts ${heads}`);
      const part = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      if ((part('Alternatives').match(/^- /gm) ?? []).length < 3) say('too few alternatives');
      if ((part('Failure modes').match(/^- /gm) ?? []).length < 4) say('too few failure modes');
      const checks = (part('Checks').match(/^- .*$/gm) ?? []).filter((c) => !/^- (Proof|Not tried here):/.test(c));
      if (checks.length < 3) say('too few checks');
      for (const c of checks) if (!/\d/.test(c)) say(`a check without a number: ${c}`);
      if (e.body.length > 7000) say(`${e.body.length} characters`);
      if (e.evidence !== 'tested' || !e.body.includes('- Proof: tests/unit/depth-clients.test.ts')) say('proof');
      if (!/^- Not tried here: .{10}/m.test(e.body)) say('does not say what was not tried');
      const words = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(words)) say('a long dash');
      // The folders inside Windows Sandbox belong to the example. Nothing else may name a place on a disk.
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(words.replace(/C:\\\\(in|out)\b/g, ''))) say('a path');
    }
    expect(bad).toEqual([]);
    const count = (w: string) => entries.filter((e) => e.id.startsWith(`${w}/`)).length;
    expect([count('desktop'), count('mobile'), count('web'), count('saas')]).toEqual([11, 11, 6, 3]);
  });

  it('says nothing twice, neither here nor in another pack', () => {
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- Proof.*$/gm, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(upTo(Math.max(0, words.length - 8)).map((i) => words.slice(i, i + 9).join(' ')));
    };
    const others = readdirSync(PACKS)
      .filter((f) => f.endsWith('.json') && f !== 'depth-clients.json')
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
    const ids = [...others, ...entries].map((e) => e.id);
    expect(ids.length - new Set(ids).size).toBe(0);
  });

  it('points only to guides that exist', () => {
    const known = bundledKnowledge().entries;
    const link = /\((?:[^()]*\s)?((?:ai|backend|custom|data|desktop|mobile|saas|web)\/[a-z0-9-]+\/[a-z0-9-]+)\)/g;
    const links = entries.flatMap((e) => [...e.body.matchAll(link)].map((m) => m[1]!));
    expect(links.length).toBeGreaterThan(20);
    expect(links.filter((l) => !known.has(l))).toEqual([]);
  });

  it.skipIf(!existsSync(LAB))('is what the entries make', () => {
    const made = spawnSync(process.execPath, [path.join(LAB, 'build.mjs'), '--check'], { encoding: 'utf8' });
    expect(made.stderr + made.stdout).toContain('up to date');
  });
});

describe.skipIf(!existsSync(LAB))('found by the words people use', () => {
  const ask = (query: string, workspace: WorkspaceId) =>
    searchKnowledge(bundledKnowledge(), { query }, { allowRoblox: false, workspaces: [workspace] }, new Date());
  const words = existsSync(LAB)
    ? (JSON.parse(readFileSync(path.join(LAB, 'asked.json'), 'utf8')) as Record<string, string>)
    : {};

  it('has 40 to 75 plain words for each guide, each once', () => {
    expect(Object.keys(words).sort()).toEqual(entries.map((e) => e.id).sort());
    for (const [id, line] of Object.entries(words)) {
      const list = line.split(' ');
      expect(new Set(list).size, id).toBe(list.length);
      expect(list.length, id).toBeGreaterThanOrEqual(40);
      expect(list.length, id).toBeLessThanOrEqual(75);
      expect(line, id).toMatch(/^[a-z0-9 ]+$/);
    }
  });

  it('puts each guide first for its own title', () => {
    for (const e of entries) expect(ask(e.title, e.id.split('/')[0] as WorkspaceId).hits[0]?.id, e.title).toBe(e.id);
  });

  // Written after the words of the guides, and the words weren't changed for them.
  const QUESTIONS = [
    ['desktop', 'should our windows tool use wpf or something newer', 'desktop/framework-choice'],
    ['desktop', 'my tauri app only shows a white rectangle on ubuntu', 'desktop/system-webviews'],
    ['desktop', 'windows says unknown publisher when people download my exe', 'desktop/installers-signing'],
    ['desktop', 'do i have to pay for wix now', 'desktop/installer-tools'],
    ['desktop', 'apple says my app status invalid after notarytool', 'desktop/mac-release'],
    ['desktop', 'mac build was missing from the last github release', 'desktop/release-pipeline'],
    ['desktop', 'how can i try my setup on a fresh windows', 'desktop/testing'],
    ['desktop', 'customer sent logs and there was a password in them', 'desktop/crash-diagnostics'],
    ['desktop', 'what do i do with this dmp file', 'desktop/crash-diagnostics'],
    ['desktop', 'app hangs for ten seconds when saving to the network drive', 'desktop/performance'],
    ['desktop', 'a university wants a vpat from us', 'desktop/accessibility'],
    ['mobile', 'flutter or react native for a small team', 'mobile/framework-choice'],
    ['mobile', 'the save button is under the android navigation bar', 'mobile/navigation-layout'],
    ['mobile', 'do i need powersync or is a cache enough', 'mobile/sync-choice'],
    ['mobile', 'google play warning about 16 kb', 'mobile/native-libraries'],
    ['mobile', 'maestro or appium', 'mobile/device-testing'],
    ['mobile', 'i lost my keystore', 'mobile/release-signing'],
    ['mobile', 'app rejected because users cannot delete their account', 'mobile/account-deletion'],
    ['mobile', 'email from apple itms-91053', 'mobile/privacy-declarations'],
    ['mobile', 'fix a js bug without waiting for app review', 'mobile/over-the-air'],
    ['mobile', 'version code has already been used', 'mobile/release-pipeline'],
    ['mobile', 'let my coding assistant use firebase', 'mobile/assistant-tools'],
    ['web', 'astro or next for a company site with a blog', 'web/framework-choice'],
    ['web', 'is shadcn better than a normal component library', 'web/component-foundation'],
    ['web', 'stop chatgpt from training on my site', 'web/crawler-control'],
    ['web', 'why is my vercel bill so high', 'web/edge-hosting'],
    ['web', 'can an agent use my logged in chrome', 'web/agent-browser'],
    ['web', 'the page does not look like the figma file', 'web/design-handoff'],
    ['saas', 'clerk or auth0 when customers want saml', 'saas/identity'],
    ['saas', 'one customer could see rows of another in supabase', 'saas/tenancy'],
    ['saas', 'lemon squeezy shuts down what now', 'saas/subscription-billing'],
  ] as const;
  it('finds nine of ten everyday questions among the first three', () => {
    const mine = new Set(entries.map((e) => e.id));
    const missed = QUESTIONS.filter(([workspace, query, topic]) => {
      const hits = ask(query, workspace).hits.slice(0, 3);
      return !hits.some((h) => mine.has(h.id) && h.id.startsWith(`${topic}/`));
    });
    expect(missed.length, missed.map((q) => q[1]).join('; ')).toBeLessThanOrEqual(QUESTIONS.length / 10);
  });
});

describe('desktop', () => {
  it('framework: a hard requirement strikes, and what nobody looked up stays a question', async () => {
    const { shortlist } = await code('desktop/framework-choice/rule-out-then-build-the-hard-part');
    const needs = { systems: ['windows', 'macos'], must: ['tray'], today: TODAY, untouchedMonths: 12 };
    const both = ['windows', 'macos', 'linux'];
    const r = shortlist(needs, [
      { name: 'browser', systems: both, can: { tray: true }, monthsPerMajor: 6 },
      { name: 'kit', systems: both, can: { tray: true }, patchedUntil: '2031-09-30' },
      { name: 'winonly', systems: ['windows'], can: { tray: true }, patchedUntil: '2031-09-30' },
      { name: 'unknown', systems: both, can: {} },
      { name: 'plug', systems: both, can: { tray: 'plugin' }, patchedUntil: '2029-01-01' },
      { name: 'cannot', systems: both, can: { tray: false }, patchedUntil: '2029-01-01' },
    ]);
    expect(r.left.map((x: { name: string }) => x.name)).toEqual(['kit', 'plug', 'unknown']);
    expect(r.left[2].ask).toHaveLength(2);
    expect(r.struck.map((x: { out: string[] }) => x.out[0])).toEqual([
      'patched for 6 months, you want to leave it for 12',
      'does not run on macos',
      "can't do: tray",
    ]);
    expect(r.next).toBe('add a hard requirement');
    expect(shortlist(needs, []).next).toBe('drop a requirement');
    const one = (patchedUntil: string) =>
      shortlist(needs, [{ name: 'x', systems: both, can: { tray: true }, patchedUntil }]);
    expect(one('soon').left[0].ask).toEqual(['how long is a version patched?']);
    expect(one('2026-01-01').struck[0].out[0]).toContain('patched for 0 months');
    expect(one('2028-02-30').left[0].ask).toEqual(['how long is a version patched?']);
    for (const today of ['now', '2026-02-30']) expect(() => shortlist({ ...needs, today }, [])).toThrow();
    expect(() => shortlist({ ...needs, untouchedMonths: undefined }, [])).toThrow();
  });

  it('web views: a broken probe counts as missing, and the Linux steps come in the order that keeps speed', async () => {
    const { missing, startWith, nextTry } = await code('desktop/system-webviews/one-page-three-engines');
    const bad = () => {
      throw new Error('x');
    };
    expect(missing({ yes: () => true, no: () => false, odd: () => 'true', bad })).toEqual(['no', 'odd', 'bad']);
    const nice = { blur: () => false };
    expect(startWith({ need: { a: () => true }, nice, system: 'linux' })).toEqual({ run: true, simpler: ['blur'] });
    const stop = startWith({ need: { a: () => false }, nice, system: 'macos' });
    expect(stop.run).toBe(false);
    expect(stop.say).toMatch(/^Update macOS.*Missing: a\.$/);
    expect(startWith({ need: { a: () => false }, nice, system: 'bsd' }).say).toContain('Update your system');
    const all = (seen: object) => {
      const tried: string[] = [];
      for (let n = nextTry(seen, tried); n && tried.length < 9; n = nextTry(seen, tried)) tried.push(n.set);
      return tried;
    };
    const last = ['WEBKIT_DISABLE_DMABUF_RENDERER=1', 'WEBKIT_DISABLE_COMPOSITING_MODE=1'];
    expect(all({ nvidia: false, wayland: true })).toEqual(last);
    expect(all({ nvidia: true, driver: 535, wayland: true })).toEqual([
      'nvidia_drm.modeset=1',
      '__NV_DISABLE_EXPLICIT_SYNC=1',
      ...last,
    ]);
    expect(all({ nvidia: true, driver: 570, wayland: false })).toEqual(last);
  });

  it('signature: files are counted, a missing number is no price, and a file without a timestamp fails', async () => {
    const m = await code('desktop/installers-signing/what-a-windows-signature-buys');
    const files = m.filesSigned({ files: 6, architectures: 2, buildsPerMonth: 40 });
    expect(files).toBe(480);
    expect(m.yearly({ base: 10, included: 5000, more: null }, files)).toBe(120);
    expect(m.yearly({ base: 10, included: 5000, more: null }, 5001)).toBe(null);
    expect(m.yearly({ base: 20, included: 20, more: 1 }, files)).toBe(5760);
    expect(() => m.yearly({ base: 10 }, 1)).toThrow();
    expect(() => m.yearly({ base: 10, included: 5 }, Number.NaN)).toThrow();
    const good = { status: 'Valid', publisher: 'Example Ltd', timestamp: '2026-12-01', digest: 'sha256' };
    expect(m.signatureProblems(good, 'Example Ltd')).toEqual([]);
    expect(m.signatureProblems({ ...good, timestamp: undefined }, 'Example Ltd')).toHaveLength(1);
    expect(m.signatureProblems({}, 'Example Ltd')).toHaveLength(4);
    expect(() => m.signatureProblems({}, undefined)).toThrow();
    expect(m.renewal({ issued: '2026-06-01', days: 460 })).toEqual({ ends: '2027-09-04', order: '2027-08-07' });
    expect(() => m.renewal({ issued: '2026-03-01', days: 461 })).toThrow(/460/);
    expect(m.renewal({ issued: '2026-02-28', days: 1095 }).ends).toBe('2029-02-27');
    expect(() => m.renewal({ issued: 'soon', days: 30 })).toThrow();
    expect(() => m.filesSigned({ files: 6, architectures: 2 })).toThrow();
    expect(() => m.renewal({ issued: '2027-02-30', days: 30 })).toThrow();
    for (const c of [{ days: 0 }, { days: 1.5 }, { days: undefined }, { days: 30, weeks: -1 }])
      expect(() => m.renewal({ issued: '2026-06-01', ...c }), JSON.stringify(c)).toThrow();
  });

  it('installer tool: a dead version is out, and an unknown end is said', async () => {
    const { pickTool, wixFee } = await code('desktop/installer-tools/licence-and-upkeep-first');
    const fee = (revenue: number, employees: number) => wixFee({ revenue, employees });
    expect([fee(9999, 1), fee(1e4, 19), fee(1e6, 20), fee(1e6, 100), fee(1e6, 101)]).toEqual([0, 120, 480, 480, 720]);
    const free = () => 0;
    const tools = [
      { name: 'old', version: 5, makes: ['msi'], open: [], fixesUntil: '2026-02-05', fee: free },
      { name: 'soon', version: 6, makes: ['msi'], open: [], fixesUntil: '2027-02-05', fee: free },
      { name: 'new', version: 7, makes: ['msi'], open: [], fixesUntil: '2028-02-05', fee: wixFee },
      { name: 'exe', version: 1, makes: ['exe'], fixesUntil: null, open: ['a report'], fee: free },
      { name: 'quiet', version: 2, makes: ['msi'], open: [], fee: free },
      { name: 'odd', version: 3, makes: ['msi'], open: [], fixesUntil: 'later', fee: free },
    ];
    const use = { makes: 'msi', selfUpdate: false, revenue: 50_000, employees: 3, today: TODAY };
    const r = pickTool(tools, use);
    const by = (n: string) => r.find((t: { name: string }) => t.name.startsWith(n));
    expect(r[0]).toMatchObject({ name: 'new 7', no: [], look: [], fee: 120 });
    expect(by('soon').look).toEqual(['fixes end in 37 days']);
    expect(by('old').no).toEqual(['gets no security fixes any more']);
    expect(by('odd').no).toHaveLength(1);
    expect(by('quiet').look).toHaveLength(1);
    expect(by('exe')).toMatchObject({ no: ['makes no msi'], look: ['open security report: a report'] });
    const wrong = [{ revenue: undefined }, { revenue: Infinity }, { today: '2026-02-30' }, { makes: undefined }];
    for (const c of wrong) expect(() => pickTool(tools, { ...use, ...c }), JSON.stringify(c)).toThrow();
    const one = (c: object) => pickTool([{ ...tools[2], ...c }], use)[0];
    expect(one({ fixesUntil: '2028-02-30' }).no).toHaveLength(1);
    expect(one({ open: undefined }).look).toEqual(['nobody looked for open security reports']);
    expect(one({ fee: () => Number.NaN }).no).toEqual(['nobody knows what it costs']);
  });

  it('notarize: only Accepted counts, and only for this build and this very file', async () => {
    const m = await code('desktop/mac-release/notarized-stapled-or-stopped');
    const said = (o: object) => JSON.stringify({ id: 'a1', ...o });
    expect(m.verdict(said({ status: 'Accepted' }), 0)).toEqual({ ok: true, id: 'a1' });
    for (const [text, exit] of [
      [said({ status: 'Invalid' }), 0],
      [said({ status: 'In Progress' }), 0],
      [said({}), 0],
      [said({ status: 'Accepted' }), 1],
      [said({ status: 'Accepted' }), undefined],
      ['', 0],
      ['null', 0],
      [JSON.stringify({ status: 'Accepted' }), 0],
    ] as const)
      expect(m.verdict(text, exit).ok, text).toBe(false);
    const log = m.explainLog({
      issues: [
        { severity: 'error', path: 'App/helper', message: 'The signature does not include a secure timestamp.' },
        { severity: 'warning', path: 'App/x', message: 'Something new' },
      ],
    });
    expect(log[0].fix).toContain('--timestamp');
    expect(log[1].fix).toBe('look the message up');
    expect(m.explainLog({ issues: null })).toEqual([]);
    const file = { name: 'App.dmg', build: 7, sha256: sha('new') };
    const step = (name: string, sha256 = 'old') => ({ name, file: 'App.dmg', build: 7, ok: true, sha256 });
    const done = [
      ...['signed inside out', 'notarized', 'log read'].map((n) => step(n)),
      ...['stapled', 'opened offline'].map((n) => step(n, sha('new'))),
    ];
    expect(m.mayRelease(file, done)).toEqual({ ok: true, missing: [] });
    for (const i of upTo(5)) {
      const without = done.filter((_, j) => j !== i);
      const older = done.map((s, j) => (j === i ? { ...s, build: 6 } : s));
      for (const steps of [without, older, [...done, { ...done[i]!, ok: false }]])
        expect(m.mayRelease(file, steps).ok, done[i]!.name).toBe(false);
    }
    expect(m.mayRelease({ ...file, sha256: sha('touched') }, done).ok).toBe(false);
    // What is unknown on both sides is equal, and proves nothing.
    for (const c of [{ name: undefined }, { build: undefined }, { sha256: undefined }, { sha256: 'new' }]) {
      const both = done.map((s) => ({ ...s, ...('name' in c ? { file: undefined } : c) }));
      expect(m.mayRelease({ ...file, ...c }, both).missing, JSON.stringify(c)).toEqual([
        'name, build or hash of the file',
      ]);
    }
  });

  it('release: one missing, old or unsigned file stops all of it, and the feed goes last', async () => {
    const m = await code('desktop/release-pipeline/all-platforms-or-none');
    const files = [
      { name: 'latest.json', system: 'all', feed: true },
      { name: 'app.exe', system: 'windows' },
      { name: 'app.dmg', system: 'macos' },
    ];
    const plan = { version: '2.0.0', files };
    const same = { version: '2.0.0', size: 5, signed: true };
    const got = files.map((f) => ({ ...same, name: f.name, sha256: sha(f.name), tested: !f.feed }));
    expect(m.readyToPublish(plan, got)).toEqual({ ok: true, problems: [] });
    expect(m.readyToPublish(plan, got.slice(0, 2)).problems).toEqual(['app.dmg: missing for macos']);
    const change = (c: object) => m.readyToPublish(plan, [got[0], { ...got[1], ...c }, got[2]]).ok;
    for (const c of [
      { version: '1.9.0' },
      { size: 0 },
      { size: Number.NaN },
      { sha256: 'x' },
      { signed: 'yes' },
      { tested: undefined },
    ])
      expect(change(c), JSON.stringify(c)).toBe(false);
    expect(m.readyToPublish(plan, [...got, got[1]]).problems).toEqual(['app.exe: there more than once']);
    expect(m.readyToPublish(plan, [...got, { name: 'debug.zip' }]).ok).toBe(false);
    expect(m.readyToPublish({ version: '2.0.0', files: [] }, got).ok).toBe(false);
    // Unknown on both sides, planned twice, or a kind of value that isn't one: none of it is a yes.
    const unversioned = got.map((g) => ({ ...g, version: undefined }));
    expect(m.readyToPublish({ files }, unversioned).problems).toEqual(['the plan names no version']);
    for (const version of ['', ' ', ' 2.0.0', null, 2])
      expect(
        m.readyToPublish(
          { version, files },
          got.map((g) => ({ ...g, version })),
        ).ok,
        `${version}`,
      ).toBe(false);
    expect(m.readyToPublish({ ...plan, files: [...files, files[1]] }, got).problems).toEqual([
      'app.exe: planned more than once',
    ]);
    const nowhere = m.readyToPublish({ ...plan, files: [...files, { name: 'app.deb' }] }, [
      ...got,
      { ...got[1], name: 'app.deb' },
    ]);
    expect(nowhere.problems).toEqual(['app.deb: no name or no system']);
    const planned = (c: object) =>
      m.readyToPublish({ ...plan, files: [files[0], { ...files[1], ...c }, files[2]] }, got);
    expect(planned({ feed: false })).toEqual({ ok: true, problems: [] });
    for (const c of [{ feed: 'no' }, { feed: 1 }, { feed: null }, { system: undefined }, { name: '' }])
      expect(planned(c).ok, JSON.stringify(c)).toBe(false);
    const blank = m.readyToPublish({ ...plan, files: [...files, { system: 'linux' }] }, [
      ...got,
      { ...got[1], name: undefined },
    ]);
    expect(blank.ok).toBe(false);
    for (const size of [-1, 1.5, Infinity, '5', 2 ** 53]) expect(change({ size }), `${size}`).toBe(false);
    expect(m.readyToPublish({ ...plan, files: [files[0]] }, [got[0]]).problems).toEqual([
      'the plan has nothing to install',
    ]);
    expect(() => m.runCost([{ runner: 'linux', seconds: Infinity }], { linux: 1 })).toThrow();
    expect(m.goLive(plan)).toEqual(['app.exe', 'app.dmg', 'latest.json']);
    const live = new Map([['app.exe', sha('app.exe')]]);
    expect(m.feedProblems([{ name: 'app.exe', sha256: sha('app.exe') }], live)).toEqual([]);
    expect(m.feedProblems([{ name: 'app.exe', sha256: sha('other') }], live)).toHaveLength(1);
    expect(m.feedProblems([{ name: 'gone.exe' }], live)).toHaveLength(1); // two unknowns are not a match
    expect(m.feedProblems([], live)).toHaveLength(1);
    const price = { linux: 0.006, macos: 0.062 };
    expect(m.runCost(Array(10).fill({ runner: 'linux', seconds: 61 }), price)).toBeCloseTo(0.12);
    expect(m.runCost([{ runner: 'macos', seconds: 600 }], price)).toBeCloseTo(0.62);
    expect(() => m.runCost([{ runner: 'windows', seconds: 1 }], price)).toThrow();
  });

  it('sandbox: the file keeps the installer read-only, and silence is never a pass', async () => {
    const m = await code('desktop/testing/clean-windows-in-a-minute');
    const run = m.newRun();
    const give = { installers: 'D:\\build & co', results: 'D:\\out', script: 'test.ps1', run };
    const file = m.sandboxFile(give);
    expect(file).toContain('<Networking>Disable</Networking>');
    expect(file).toContain('<HostFolder>D:\\build &#38; co</HostFolder>');
    expect(file.match(/<ReadOnly>true/g)).toHaveLength(1);
    expect(file.indexOf('<ReadOnly>true')).toBeLessThan(file.indexOf('D:\\out'));
    expect(file).toContain(`-Run ${run} -Out C:\\out`);
    const wrong = [{ results: 'D:\\BUILD & CO' }, { run: undefined }, { script: '..\\x.ps1' }, { installers: 'here' }];
    for (const c of wrong) expect(() => m.sandboxFile({ ...give, ...c }), JSON.stringify(c)).toThrow();
    const steps = Object.fromEntries(['install', 'start', 'window', 'uninstall'].map((s) => [s, { exit: 0 }]));
    const good = { run, version: '2.0.0', steps, left: [] };
    const want = { run, version: '2.0.0' };
    const judge = (r: object) => m.judge(JSON.stringify(r), want).state;
    expect(judge(good)).toBe('passed');
    expect(m.judge(`\uFEFF${JSON.stringify(good)}`, want).state).toBe('passed');
    expect(m.judge(null, want).state).toBe('not finished');
    expect(m.judge('{"run":', want).state).toBe('not finished');
    expect(judge({ ...good, run: m.newRun() })).toBe('not finished');
    expect(m.judge('{}', {}).state).toBe('not finished');
    expect(m.judge('null', want).state).toBe('not finished');
    expect(m.judge(JSON.stringify({ ...good, version: undefined }), { run }).state).toBe('not finished');
    for (const c of [
      { version: '1.0.0' },
      { steps: { ...steps, window: undefined } },
      { steps: { ...steps, install: { exit: 3010 } } },
      { left: undefined },
      { left: ['x'] },
    ])
      expect(judge({ ...good, ...c }), JSON.stringify(c)).toBe('failed');
  });

  it('support bundle: unlisted fields never get in, and a planted secret is found in every spelling', async () => {
    const m = await code('desktop/crash-diagnostics/a-report-the-person-can-read-first');
    const log = m.logger({ 'connect.failed': { after: 'ms', code: ['timeout', 'refused'], app: 'version' } });
    const r = log('connect.failed', { after: 12, code: 'timeout', app: '1.2.3', host: 'db.example.com' });
    expect(JSON.parse(r.line)).toEqual({ event: 'connect.failed', after: 12, code: 'timeout', app: '1.2.3' });
    expect(r.dropped).toEqual(['host']);
    expect(log('connect.failed', { code: 'no route to db.example.com', after: Number.NaN }).dropped).toHaveLength(2);
    expect(log('constructor', { a: 1 })).toEqual({ line: null, dropped: ['event'] });
    const odd = JSON.parse('{"__proto__": 1, "constructor": true}') as object;
    expect(log('connect.failed', odd).line).toBe('{"event":"connect.failed"}');
    const kinds = m.logger({ e: { n: 'count', t: 'ms', b: 'flag', v: 'version' } });
    const keeps = (o: object) => kinds('e', o).dropped.length === 0;
    for (const o of [{ n: 0 }, { n: 7 }, { t: 0 }, { t: 1.5 }, { b: false }, { b: true }, { v: '10.0.1' }])
      expect(keeps(o), JSON.stringify(o)).toBe(true);
    for (const o of [{ n: -1 }, { n: 1.5 }, { n: '7' }, { t: -1 }, { t: Infinity }, { b: 'a name' }, { v: 'kim' }])
      expect(keeps(o), JSON.stringify(o)).toBe(false);
    expect([keeps({ v: 10.1 }), keeps({ v: ['1.2'] })]).toEqual([false, false]);
    const rnd = chance(5);
    for (const n of upTo(200)) {
      const s = upTo(10)
        .map(() => 'ab?>~"/+ü9'[Math.floor(rnd() * 10)])
        .join('');
      const before = 'x'.repeat(n % 7);
      const text = Buffer.from(`${before}${s}tail`);
      const forms = [
        text,
        Buffer.from(text.toString(), 'utf16le'),
        ...(['base64', 'base64url', 'hex'] as const).map((k) => Buffer.from(text.toString(k))),
        Buffer.from(JSON.stringify({ a: text.toString() })),
        Buffer.from(`q=${before}${encodeURIComponent(s)}`),
      ];
      for (const [i, bytes] of forms.entries())
        expect(m.leaks(new Map([['a.log', bytes]]), { s }), `${i} ${s}`).toHaveLength(1);
    }
    const s = 'made-up-secret';
    expect(m.leaks(new Map([['a.log', Buffer.from('nothing here')]]), { s })).toEqual([]);
    expect(m.leaks(new Map([[`${s}.txt`, Buffer.from('')]]), { s })).toHaveLength(1);
    expect(() => m.leaks(new Map([['a', Buffer.from('a')]]), {})).toThrow();
    expect(() => m.leaks(new Map(), { s })).toThrow();
    expect(() => m.leaks(new Map([['a', Buffer.from('a')]]), { s: 'test' })).toThrow();
    const two = new Map([
      ['b', Buffer.from('1')],
      ['a', Buffer.from('22')],
    ]);
    expect(m.manifest(two)).toEqual([
      { name: 'a', bytes: 2, sha256: sha('22') },
      { name: 'b', bytes: 1, sha256: sha('1') },
    ]);
  });

  it('dump: the crash is placed in its module, names in paths are shown, and a cut file is refused', async () => {
    const { readDump, names } = await code('desktop/crash-diagnostics/what-is-in-this-dump');
    const dump = ({ flags = 0n, address = 0x140001234n, big = false } = {}) => {
      const b = Buffer.alloc(1024);
      b.write('MDMP', 0, 'latin1');
      b.writeUInt32LE(big ? 3 : 2, 8);
      b.writeUInt32LE(32, 12);
      b.writeBigUInt64LE(flags, 24);
      const part = (i: number, ...values: number[]) =>
        values.forEach((v, d) => b.writeUInt32LE(v, 32 + i * 12 + d * 4));
      part(0, 4, 4 + 108, 100);
      part(1, 6, 168, 300);
      if (big) part(2, 9, 16, 500);
      b.writeUInt32LE(1, 100);
      b.writeBigUInt64LE(0x140000000n, 104);
      b.writeUInt32LE(0x10000, 112);
      b.writeUInt32LE(600, 124);
      const name = Buffer.from('D:\\Users\\alice\\app\\tool.exe', 'utf16le');
      b.writeUInt32LE(name.length, 600);
      name.copy(b, 604);
      b.writeUInt32LE(42, 300);
      b.writeUInt32LE(0xc0000005, 308);
      b.writeBigUInt64LE(address, 324);
      return b;
    };
    const d = readDump(dump());
    expect(d.crash).toEqual({ thread: 42, code: '0xc0000005', meaning: 'access violation', where: 'tool.exe+0x1234' });
    expect([d.everything, names(d)]).toEqual([false, ['alice']]);
    expect(readDump(dump({ address: 0x140010000n })).crash.where).toBe('outside every module');
    for (const o of [{ flags: 2n }, { flags: 0x200n }, { big: true }]) expect(readDump(dump(o)).everything).toBe(true);
    expect(readDump(dump({ flags: 4n })).holds).toContain('open handles, with their names');
    expect(() => readDump(dump().subarray(0, 400))).toThrow('cut off');
    expect(() => readDump(Buffer.from('MZ and more text than thirty-two bytes'))).toThrow('not a minidump');
  });

  it('freeze: the chain ends at the cause, a ring is a deadlock, and sleep is no freeze', async () => {
    const { chain, freezes } = await code('desktop/performance/what-a-frozen-window-waits-for');
    const t = (id: number, owner?: number | null, busy = false) => ({
      id,
      name: `t${id}`,
      busy,
      waitsFor: owner === undefined ? null : { what: `lock ${id}`, owner },
    });
    expect(chain([t(1, 7), t(7, null)], 1)).toMatchObject({ kind: 'waits outside', cause: 'lock 7' });
    expect(chain([t(1, 2), t(2, 3), t(3, 2)], 1)).toMatchObject({ kind: 'deadlock', ring: ['t2', 't3'] });
    expect(chain([t(1, 2), t(2, undefined, true)], 1)).toMatchObject({ kind: 'works', cause: 't2' });
    expect(chain([t(1)], 1).kind).toBe('idle');
    expect(chain([t(1, 9)], 1).kind).toBe('unknown');
    expect(() => chain([], 1)).toThrow();
    const beats = [0, 100, 800, 900, 3000].map((at) => ({ at, doing: `step ${at}` }));
    expect(freezes(beats)).toEqual([
      { ms: 2000, doing: 'step 900' },
      { ms: 600, doing: 'step 100' },
    ]);
    expect(freezes(beats, { asleep: [{ from: 1000, to: 2900 }] })).toHaveLength(1);
    expect(chain([{ id: 1, name: 't1', busy: false }], 1).kind).toBe('unknown');
    for (const wrong of [[{ at: 5 }, { at: 1 }], [{ at: 5 }, {}], [{ at: 5 }], []])
      expect(() => freezes(wrong)).toThrow();
    expect(freezes([{ at: 5 }, { at: 105 }])).toEqual([]);
  });

  it('conformance report: an untried line has no word, and old tries do not count', async () => {
    const { line, notReady } = await code('desktop/accessibility/a-conformance-report-without-guesses');
    const c = { id: '2.1.1', level: 'A', needs: ['keyboard', 'screen reader'] };
    const t = (how: string, ok = true) => ({ build: '3.1', on: '2026-12-01', how, task: 'sign in', ok });
    const [keys, reader, fails] = [t('keyboard'), t('screen reader'), t('keyboard', false)];
    const all = [keys, reader];
    const good = line(c, all, '3.1');
    expect(good).toMatchObject({ term: 'Supports', remark: '2 tries, keyboard, screen reader, 2026-12-01' });
    expect(line(c, [keys], '3.1')).toMatchObject({ term: null, open: ['screen reader'] });
    expect(line(c, all, '3.2').term).toBe(null);
    expect(line({ ...c, needs: [] }, all, '3.1').term).toBe(null);
    expect(line({ ...c, level: 'AAA' }, [], '3.1').term).toBe('Not Evaluated');
    expect(line(c, [...all, fails], '3.1').term).toBe('Partially Supports');
    expect(line(c, [fails, reader, fails], '3.1').term).toBe('Does Not Support');
    expect(line(c, [{ ...keys, ok: undefined }, reader], '3.1').term).toBe(null);
    expect(line({ ...c, absent: 'no sound in the app' }, [], '3.1').term).toBe('Not Applicable');
    const about = { product: 'x', version: '3.1', contact: 'a', methods: 'b', edition: 'INT', tested: '2026-12-01' };
    expect(notReady([good], ['2.1.1'], about, TODAY)).toEqual([]);
    expect(notReady([good], ['2.1.1', '2.1.2'], about, TODAY)).toEqual(['2.1.2: missing']);
    expect(notReady([line(c, [], '3.1')], ['2.1.1'], about, TODAY)[0]).toContain('not tried with keyboard');
    const says = (term: string, remark = '') => notReady([{ id: '2.1.1', term, remark }], ['2.1.1'], about, TODAY);
    expect(says('Partially Supports')).toEqual(['2.1.1: no explanation']);
    for (const l of [says('Supports'), says('Not Evaluated'), says('Partially Supports', 'one tab')])
      expect(l).toEqual([]);
    expect(says('supports')).toEqual(['2.1.1: "supports" is no word of the form']);
    expect(notReady([good, { ...good, term: 'Does Not Support' }], ['2.1.1'], about, TODAY)).toHaveLength(1);
    expect(notReady([good], [], about, TODAY)).toEqual(['no list of criteria']);
    const nowhere = all.map((x) => ({ ...x, build: undefined }));
    expect(() => line(c, nowhere, undefined)).toThrow();
    expect(
      line(
        c,
        all.map((x) => ({ ...x, on: '2026-02-30' })),
        '3.1',
      ).term,
    ).toBe(null);
    for (const tested of [undefined, '2025-12-01', '2027-02-01', '2026-11-31'])
      expect(notReady([good], ['2.1.1'], { ...about, tested }, TODAY)).toHaveLength(1);
  });
});

/** A 64-bit library with one LOAD segment of this alignment. */
function library(align: number) {
  const b = Buffer.alloc(200);
  b.writeUInt32BE(0x7f454c46, 0);
  b[4] = 2;
  b[5] = 1;
  b.writeBigUInt64LE(64n, 32);
  b.writeUInt16LE(56, 54);
  b.writeUInt16LE(1, 56);
  b.writeUInt32LE(1, 64);
  b.writeBigUInt64LE(BigInt(align), 64 + 48);
  return b;
}
/** A zip whose files begin where `at` says. */
function zip(files: { name: string; data: Buffer; packed?: boolean; at?: number }[]) {
  const [parts, list]: [Buffer[], Buffer[]] = [[], []];
  let pos = 0;
  for (const f of files) {
    const data = f.packed ? deflateRawSync(f.data) : f.data;
    const name = Buffer.from(f.name);
    const pad = f.at === undefined ? 0 : f.at - pos - 30 - name.length;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(name.length, 26);
    head.writeUInt16LE(pad, 28);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(f.packed ? 8 : 0, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(pos, 42);
    parts.push(head, name, Buffer.alloc(pad), data);
    list.push(entry, name);
    pos += 30 + name.length + pad + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(pos, 16);
  return Buffer.concat([...parts, ...list, end]);
}

describe('mobile', () => {
  it('framework: what is shared is counted, and an estimate nobody made stays open', async () => {
    const { effort, packageProblems, buildFirst } = await code('mobile/framework-choice/count-what-is-really-shared');
    const features = [
      { name: 'forms', days: 12, shared: { flutter: 1 }, doubt: 0.1 },
      { name: 'camera', days: 10, shared: { flutter: 0.2 }, doubt: 0.9 },
      { name: 'maps', days: 4, shared: {} },
    ];
    expect(effort(features.slice(0, 2), 'native')).toEqual({ days: 44, open: [] });
    expect(effort(features.slice(0, 2), 'flutter')).toEqual({ days: 30, open: [] });
    expect(effort(features, 'flutter')).toEqual({ days: 30, open: ['maps'] });
    expect(effort([{ name: 'x', days: 1, shared: { flutter: 1.5 } }], 'flutter').open).toEqual(['x']);
    expect(() => effort([{ name: 'x' }], 'native')).toThrow();
    expect(() => effort([{ name: 'x', days: Infinity }], 'native')).toThrow();
    expect(buildFirst(features)).toEqual(['camera', 'maps']);
    expect(buildFirst([...features, { name: 'new', shared: {} }])).toEqual(['new', 'camera']);
    const p = { lastRelease: '2026-11-01', systems: ['ios', 'android'], people: 3, licence: 'MIT', ready16kb: true };
    const rules = { today: TODAY, systems: ['ios', 'android'], licences: ['MIT'], core: true };
    expect(packageProblems({ ...p, plan: 'our own' }, rules)).toEqual([]);
    expect(packageProblems(p, rules)).toHaveLength(1);
    expect(packageProblems({}, rules)).toHaveLength(7);
    const dated = packageProblems({ ...p, plan: 'x', lastRelease: '2026-11-31' }, rules);
    expect(dated).toEqual(['last release not known']);
    expect(packageProblems({ ...p, lastRelease: '2025-01-01' }, { ...rules, core: false })[0]).toContain('23 months');
  });

  it('bars: the larger inset counts, and covered buttons are found on each side', async () => {
    const m = await code('mobile/navigation-layout/content-under-the-bars');
    const side = (top: number, right: number, bottom: number, left: number) => ({ top, right, bottom, left });
    const [bars, cutout] = [side(24, 0, 48, 0), side(40, 0, 0, 0)];
    expect(m.largest(bars, cutout)).toEqual(side(40, 0, 48, 0));
    expect(m.largest(bars, undefined)).toEqual(bars);
    expect(() => m.largest({ top: Number.NaN })).toThrow();
    expect(m.rest(bars, side(24, 0, 60, 0))).toEqual(side(0, 0, 0, 0));
    expect(m.listEnd({ bars: 48, keyboard: 300, floating: 72 })).toBe(388);
    const insets = { bars, cutout, gestures: side(0, 30, 48, 30) };
    const t = (name: string, x: number, y: number, drags = false) => ({ name, x, y, width: 48, height: 48, drags });
    const at = (...targets: object[]) => m.covered(targets, { width: 360, height: 800 }, insets);
    expect(at(t('ok', 100, 100), t('edge', 0, 100), t('just', 100, 704))).toEqual([]);
    expect(at(t('save', 100, 705))).toEqual(['save: under the bar or notch (bottom)']);
    expect(at(t('menu', 0, 30))).toEqual(['menu: under the bar or notch (top)']);
    expect(at(t('slider', 10, 300, true))).toEqual(['slider: dragging fights with the system gesture (left)']);
    expect(at({ name: 'lost', x: 1 })).toEqual(['lost: no position']);
    const low = [t('save', 100, 790)];
    expect(() => m.covered(low, { width: 360 }, insets)).toThrow();
    for (const k of ['bars', 'gestures'])
      expect(() => m.covered(low, { width: 360, height: 800 }, { ...insets, [k]: undefined }), k).toThrow();
  });

  it('sync: the lowest step that is enough, and trials nobody counted are not passed', async () => {
    const { step, firstSync, trialProblems } = await code('mobile/sync-choice/cache-outbox-or-engine');
    const none = { readOffline: false, writeOffline: false, searchOffline: false, sameRecordAtOnce: false, devices: 1 };
    const at = (c: object) => step({ ...none, ...c }).step;
    expect(at({})).toBe('online only');
    expect(at({ readOffline: true })).toBe('cache');
    expect(at({ readOffline: true, writeOffline: true })).toBe('outbox');
    expect(at({ writeOffline: true, devices: 2 })).toBe('local data');
    expect(at({ searchOffline: true })).toBe('local data');
    expect(at({ writeOffline: true, sameRecordAtOnce: true, mergeable: true })).toBe('merging');
    const booking = step({ ...none, writeOffline: true, sameRecordAtOnce: true, mergeable: false });
    expect([booking.step, booking.why.at(-1)]).toEqual(['outbox', expect.stringContaining('able to refuse')]);
    expect(() => step({ readOffline: true })).toThrow('answer first');
    expect(() => at({ writeOffline: true, devices: undefined })).toThrow('devices');
    expect(() => at({ writeOffline: true, sameRecordAtOnce: true })).toThrow('mergeable');
    expect(at({ sameRecordAtOnce: true, mergeable: true })).toBe('online only');
    expect(firstSync({ rowsPerPerson: 20, bytesPerRow: 1, bytesPerSecond: 1 }).split).toBe(false);
    const load = { rowsPerPerson: 50_000, bytesPerRow: 200, bytesPerSecond: 125_000 };
    expect(firstSync(load)).toEqual({ seconds: 80, split: true });
    expect(() => firstSync({ rowsPerPerson: 5 })).toThrow();
    for (const c of [{ patience: Number.NaN }, { patience: 0 }, { bytesPerSecond: Infinity }])
      expect(() => firstSync({ ...load, ...c }), Object.keys(c)[0]).toThrow();
    expect(trialProblems({})).toHaveLength(7);
    const fine = { lost: 0, twice: 0, stuck: 0, seen: 'as expected' };
    const names = trialProblems({}).map((l: string) => l.split(':')[0]);
    const all = Object.fromEntries(names.map((n: string) => [n, fine]));
    expect(trialProblems(all)).toEqual([]);
    expect(trialProblems({ ...all, 'answer lost': { ...fine, twice: 1 } })).toEqual(['answer lost: 1 twice']);
    expect(trialProblems({ ...all, 'answer lost': { ...fine, lost: undefined } })).toHaveLength(1);
  });

  it('16 KB: the segment, the place in the zip and the kind of package each count', async () => {
    const { pageProblems, loadAlignments } = await code('mobile/native-libraries/ready-for-16-kb-pages');
    const [good, old] = [library(16_384), library(4096)];
    const so = (name: string, data: Buffer, more = {}) => ({ name: `lib/${name}`, data, ...more });
    const check = (file: Parameters<typeof zip>[0][number], kind = 'apk') => pageProblems(zip([file]), kind);
    expect(loadAlignments(library(65_536))).toEqual([65_536]);
    expect(check(so('arm64-v8a/a.so', good, { at: 16_384 }))).toEqual({ checked: 1, problems: [] });
    expect(check(so('arm64-v8a/a.so', good, { at: 4096 })).problems[0]).toContain('starts at 4096');
    expect(check(so('arm64-v8a/a.so', good, { at: 4096 }), 'aab').problems).toEqual([]);
    const packed = check(so('x86_64/a.so', old, { packed: true }));
    expect(packed.problems).toEqual(['lib/x86_64/a.so: built for pages of 4096']);
    expect(check(so('armeabi-v7a/a.so', old))).toEqual({ checked: 0, problems: [] });
    expect(check(so('arm64-v8a/a.so', Buffer.from('text'), { packed: true })).problems).toHaveLength(1);
    expect(() => pageProblems(zip([]), undefined)).toThrow();
    expect(() => pageProblems(Buffer.from('not a zip, but long enough'), 'apk')).toThrow('not a zip');
  });

  it('devices: small doubts add up over a run, and minutes are rounded on every phone', async () => {
    const m = await code('mobile/device-testing/a-driver-and-a-device-bill');
    expect(m.greenRun(40, 0.99)).toBeCloseTo(0.669, 3);
    expect(m.greenRun(40, 0.99, 1)).toBeGreaterThan(0.995);
    expect(() => m.greenRun(10, 99)).toThrow();
    const runs = { runsPerDay: 4, devices: 6, seconds: 420 };
    const firebase = m.farmMonth({ perMinute: 5 / 60, freePerDay: 30 }, runs);
    expect([Math.round(firebase), Math.round(m.farmMonth({ perMinute: 0.17 }, runs))]).toEqual([253, 628]);
    expect(m.farmMonth({ perMinute: 1, days: 1 }, { runsPerDay: 1, devices: 2, seconds: 61 })).toBe(4);
    expect(m.farmMonth({ perMinute: 1, freePerDay: 99 }, { runsPerDay: 1, devices: 1, seconds: 60 })).toBe(0);
    expect(() => m.farmMonth({ perMinute: undefined }, runs)).toThrow();
    expect(m.ownPhones({ price: 800, hourly: 60, care: 2 }, 628)).toBe(2);
    expect(m.ownPhones({ price: 800, hourly: 60, care: 5 }, 253)).toBe(null);
    expect(() => m.ownPhones({ price: 800, hourly: 60 }, 253)).toThrow();
    expect(() => m.ownPhones({ price: 800, hourly: -60, care: 2 }, 253)).toThrow();
    expect([m.ownPhones({ price: 800, hourly: 10, care: 10 }, 100), m.greenRun(9, 1)]).toEqual([null, 1]);
    const h = (flow: string, commit: string, ok: boolean) => ({ flow, commit, ok });
    const history = [h('buy', 'a', true), h('buy', 'a', false), h('login', 'a', true), h('login', 'b', false)];
    expect(m.flaky(history)).toEqual(['buy']);
    expect(m.flaky([h('buy', 'a', true), { flow: 'buy', commit: 'a' }])).toEqual([]);
    for (const retries of [-1, Number.NaN]) expect(() => m.greenRun(10, 0.9, retries)).toThrow();
  });

  it('keys: the store token verifies and lasts 20 minutes at most, and an unopened copy is no copy', async () => {
    const { storeToken, keyProblems } = await code('mobile/release-signing/keys-you-can-lose-and-keys-you-cannot');
    const pair = (namedCurve: string) => {
      const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve });
      return { p8: privateKey.export({ type: 'pkcs8', format: 'pem' }), publicKey };
    };
    const { p8, publicKey } = pair('P-256');
    const give = { keyId: 'K1', issuer: 'I1', p8, seconds: 1000, scope: ['GET /v1/apps'] };
    const [head, claims, signature] = storeToken(give).split('.');
    const read = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString()) as object;
    expect(read(head)).toEqual({ alg: 'ES256', kid: 'K1', typ: 'JWT' });
    const want = { iss: 'I1', iat: 1000, exp: 1600, aud: 'appstoreconnect-v1', scope: ['GET /v1/apps'] };
    expect(read(claims)).toEqual(want);
    const bytes = Buffer.from(signature, 'base64url');
    expect(bytes).toHaveLength(64);
    const key = { key: publicKey, dsaEncoding: 'ieee-p1363' as const };
    expect(verify('sha256', Buffer.from(`${head}.${claims}`), key, bytes)).toBe(true);
    expect(read(storeToken({ ...give, minutes: 20 }).split('.')[1])).toMatchObject({ exp: 2200 });
    const wrong = [
      { minutes: 21 },
      { minutes: Number.NaN },
      { seconds: 1.5 },
      { issuer: '' },
      { p8: pair('P-384').p8 },
    ];
    for (const c of wrong) expect(() => storeToken({ ...give, ...c }), Object.keys(c)[0]).toThrow();
    const [safe, vault] = ['safe', 'vault'].map((place) => ({ place, openedOn: '2026-10-01' }));
    const k = {
      name: 'app',
      copies: [safe, vault],
      people: 2,
      ends: null,
      replaceable: false,
      role: 'x',
      on: ['release'],
    };
    expect(keyProblems([k], TODAY)).toEqual([]);
    const one = (c: object) => keyProblems([{ ...k, ...c }], TODAY).length;
    for (const c of [
      { copies: [safe, safe] },
      { copies: [safe, { place: 'x', openedOn: '2025-01-01' }] },
      { copies: [safe, { place: 'x' }] },
      { people: undefined },
      { ends: undefined },
      { ends: '2027-01-10' },
      { ends: 'soon' },
      { role: 'Admin' },
      { on: ['release', 'pull request'] },
      { on: undefined },
      { role: undefined },
      { ends: '2028-02-30' },
      { copies: [safe, { ...vault, place: undefined }] },
      { copies: [safe, { ...vault, openedOn: '2026-09-31' }] },
    ])
      expect(one(c), JSON.stringify(c)).toBe(1);
    expect(one({ copies: [], replaceable: true })).toBe(0);
    expect(one({ role: null })).toBe(0);
    for (const openedOn of [TODAY, '2025-12-30']) expect(one({ copies: [safe, { ...vault, openedOn }] })).toBe(0);
    expect(keyProblems([], TODAY)).toEqual(['the list is empty']);
    expect(() => keyProblems([k], '2026-02-30')).toThrow();
  });

  it('account: it goes on after any fault, and the account itself goes last', async () => {
    const m = await code('mobile/account-deletion/revoke-first-erase-last');
    const order = m.ORDER as string[];
    expect([order.indexOf('revoke sign-in') < order.indexOf('content'), order.at(-1)]).toEqual([true, 'account']);
    for (const broken of order) {
      const ran: string[] = [];
      let job = { id: 'u1', done: [] as string[] };
      let fails = true;
      const act = (s: string) => async () => {
        if (s === broken && fails) throw new Error('down');
        ran.push(s);
      };
      const does = Object.fromEntries(order.map((s) => [s, act(s)]));
      const save = async (j: typeof job) => {
        job = j;
      };
      expect(await m.erase(job, does, save)).toEqual({ state: 'again later', step: broken, why: 'down' });
      expect(ran).not.toContain('account');
      fails = false;
      expect(await m.erase(job, does, save)).toEqual({ state: 'deleted' });
      expect(ran).toEqual(order);
    }
    await expect(m.erase({ id: 'u', done: [] }, {}, async () => {})).rejects.toThrow('nobody wrote');
    await expect(m.erase({ done: [] }, {}, async () => {})).rejects.toThrow('whose account');
    const sent: { url: string; body: string }[] = [];
    const send = (status: number) => async (url: string, o: { body: string }) => {
      sent.push({ url, body: o.body });
      return { status };
    };
    const who = { clientId: 'com.example.app', secret: 's', token: 't/1' };
    expect(await m.revokeApple(who, send(200))).toBe('revoked');
    expect(sent[0]).toEqual({
      url: 'https://appleid.apple.com/auth/revoke',
      body: 'client_id=com.example.app&client_secret=s&token=t%2F1&token_type_hint=refresh_token',
    });
    await expect(m.revokeApple(who, send(400))).rejects.toThrow('400');
    expect(await m.revokeApple({ ...who, token: null }, send(500))).toBe('nothing to revoke');
    for (const c of [{ token: undefined }, { token: '' }, { secret: undefined }, { clientId: '' }])
      await expect(m.revokeApple({ ...who, ...c }, send(200)), JSON.stringify(c)).rejects.toThrow('needed');
    expect(() => m.lastWords({})).toThrow();
    const kept = [{ what: 'invoices', why: 'tax law', until: '2036' }];
    expect(m.lastWords({ subscription: 'Apple', finalOn: '5 January', kept })).toHaveLength(3);
    expect(() => m.lastWords({ finalOn: 'x', kept: [{ what: 'logs' }] })).toThrow();
    for (const k of ['what', 'why', 'until'])
      expect(() => m.lastWords({ finalOn: 'x', kept: [{ ...kept[0], [k]: '' }] }), k).toThrow();
  });

  it('privacy: a library answers for itself, and a wrong code is no reason', async () => {
    const { manifestProblems, formProblems } = await code('mobile/privacy-declarations/what-the-binary-says');
    const says = (group: string, ...reasons: string[]) => {
      const type = `NSPrivacyAccessedAPICategory${group}`;
      const one = { NSPrivacyAccessedAPIType: type, NSPrivacyAccessedAPITypeReasons: reasons };
      return { NSPrivacyAccessedAPITypes: [one] };
    };
    const check = (kind: string, symbols: string[] | undefined, manifest: object | null) =>
      manifestProblems([{ name: 'x', kind, symbols, manifest }]);
    const defaults = ['_OBJC_CLASS_$_NSUserDefaults'];
    expect(check('app', defaults, says('UserDefaults', 'CA92.1'))).toEqual([]);
    expect(check('app', defaults, null)).toEqual(['x: uses NSUserDefaults and gives no reason for UserDefaults']);
    expect(check('app', defaults, says('UserDefaults'))).toHaveLength(1);
    expect(check('app', defaults, says('UserDefaults', '35F9.1'))).toEqual(['x: 35F9.1 is no reason for UserDefaults']);
    expect(check('app', ['_stat'], says('FileTimestamp', '0A2A.1'))).toEqual(['x: 0A2A.1 is for libraries only']);
    expect(check('library', ['_stat'], says('FileTimestamp', '0A2A.1'))).toEqual([]);
    expect(check('app', ['_statistics'], null)).toEqual([]);
    expect(check('app', undefined, null)).toEqual(['x: nobody read its symbols']);
    expect(check('app', ['_main'], says('Weather', 'CA92.1'))).toHaveLength(1);
    expect(check('app', ['_main'], { NSPrivacyTracking: true })).toHaveLength(1);
    expect(check('app', [], null)).toEqual(['x: nobody read its symbols']);
    expect(check('App', ['_stat'], says('FileTimestamp', '0A2A.1'))).toHaveLength(1);
    expect(manifestProblems([])).toEqual(['no bundle was read']);
    expect(() => formProblems([], {})).toThrow();
    const two = manifestProblems([
      { name: 'app', kind: 'app', symbols: defaults, manifest: says('UserDefaults', 'CA92.1') },
      { name: 'lib', kind: 'library', symbols: defaults, manifest: null },
    ]);
    expect(two).toEqual(['lib: uses NSUserDefaults and gives no reason for UserDefaults']);
    const flows = [
      { data: 'email', leavesDevice: true },
      { data: 'notes', leavesDevice: false },
      { data: 'device id' },
    ];
    expect(formProblems(flows, { apple: ['email', 'device id'], google: ['email', 'location'] })).toEqual([
      'google: does not name device id',
      'google: names location, and the table does not',
    ]);
  });

  it('over the air: a wrong download is refused, and a bundle that crashes takes itself out', async () => {
    const m = await code('mobile/over-the-air/right-runtime-or-the-built-in-one');
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const bytes = Buffer.from('script');
    const pack = (c = {}, key = privateKey) => {
      const note = JSON.stringify({ id: 'b1', runtime: 'r1', sha256: sha(bytes), made: 5, ...c });
      return { note, signature: sign(null, Buffer.from(note), key), bytes };
    };
    const app = { runtime: 'r1', publicKey, newest: 4 };
    expect(m.accept(pack(), app)).toEqual({ ok: true, id: 'b1', made: 5 });
    const bad = [
      pack({ runtime: 'r2' }),
      pack({ made: 4 }),
      pack({ made: undefined }),
      pack({ made: '9' }),
      pack({ made: 9.5 }),
      pack({ id: undefined }),
      { ...pack(), bytes: Buffer.from('scripT') },
      { ...pack(), note: pack({ made: 9 }).note },
      pack({}, generateKeyPairSync('ed25519').privateKey),
    ];
    for (const b of bad) expect(m.accept(b, app).ok, b.note).toBe(false);
    expect(m.accept(pack({ runtime: undefined }), { ...app, runtime: undefined }).ok).toBe(false);

    const bundle = { id: 'b1', runtime: 'r1' };
    const start = m.take({ bundle: null, starts: 0, good: false, bad: [] }, bundle);
    let state = start;
    const next = () => {
      const r = m.atStart(state, 'r1');
      state = r.state;
      return r.run;
    };
    expect(upTo(4).map(next)).toEqual(['b1', 'b1', 'built in', 'built in']);
    expect(m.take(state, bundle)).toBe(state);
    expect(m.take(state, { id: 'b2', runtime: 'r1' }).bundle.id).toBe('b2');
    state = m.works(m.atStart(start, 'r1').state);
    expect(new Set(upTo(9).map(next))).toEqual(new Set(['b1']));
    expect(m.atStart({ bundle, good: true }, undefined).run).toBe('built in');
    const nameless = { bundle: { id: 'b1' }, starts: 0, good: true, bad: [] };
    expect(m.atStart(nameless, undefined).run).toBe('built in');
    for (const lost of [{ starts: undefined }, { starts: Number.NaN }, { bad: undefined, starts: 2 }])
      expect(m.atStart({ ...start, ...lost }, 'r1'), JSON.stringify(lost)).toMatchObject({
        run: 'built in',
        state: { bad: ['b1'] },
      });
    expect(m.atStart(state, 'r2')).toMatchObject({ run: 'built in', state: { bundle: null } });
  });

  it('mobile release: numbers come from both stores, and only the tested file goes on', async () => {
    const { nextBuild, stages, mayPromote } = await code('mobile/release-pipeline/one-build-from-test-to-store');
    expect(nextBuild({ google: [3, 41], apple: [40] })).toBe(42);
    expect(nextBuild({ google: [], apple: [] })).toBe(1);
    const wrong = [undefined, { google: [1] }, { google: [Number.NaN], apple: [] }, { google: [2.1e9], apple: [] }];
    for (const seen of wrong) expect(() => nextBuild(seen)).toThrow();
    expect(stages(['docs/a.txt', 'README.md'])).toEqual([['words']]);
    const flat = (files: string[], o?: object) => stages(files, o).flat();
    expect(flat(['android/x'])).toEqual(['format', 'analyse', 'unit tests', 'android build']);
    expect(flat(['ios/x'])).toEqual(['format', 'analyse', 'unit tests', 'ios build (mac)']);
    for (const f of [['lib/a.dart'], ['pubspec.lock'], ['server/new.ts'], []]) expect(flat(f)).toHaveLength(5);
    expect(flat(['README.md'], { release: true })).toHaveLength(5);
    const chosen = { system: 'android', build: 42, sha256: sha('aab'), commit: 'b'.repeat(40), version: '2.0.0' };
    const t = { ...chosen, since: '2026-12-20', crashFree: 0.999, updatedFromLast: true };
    const may = (file: object, c: object) => mayPromote(file, [{ ...t, ...c }], { version: '2.0.0', today: TODAY });
    expect(may(chosen, {})).toEqual({ ok: true, no: [] });
    for (const c of [
      { build: 41 },
      { sha256: sha('other') },
      { commit: 'c'.repeat(40) },
      { version: '1.9.0' },
      { version: undefined },
      { since: '2026-12-29' },
      { since: '2026-11-31' },
      { since: '2027-01-05' },
      { since: undefined },
      { crashFree: undefined },
      { crashFree: 0.99 },
      { crashFree: 1.01 },
      { crashFree: 99.9 },
      { crashFree: '1' },
      { crashFree: Infinity },
      { updatedFromLast: undefined },
    ])
      expect(may(chosen, c).ok, JSON.stringify(c)).toBe(false);
    for (const crashFree of [0.995, 1]) expect(may(chosen, { crashFree }).ok).toBe(true);
    // What is missing or impossible on both sides is equal, and proves nothing.
    for (const c of [
      { system: undefined },
      { system: 'web' },
      { build: undefined },
      { build: '42' },
      { build: 0 },
      { sha256: undefined },
      { sha256: 'h' },
      { commit: undefined },
      { commit: 'main' },
    ]) {
      const r = may({ ...chosen, ...c }, c);
      expect([r.ok, r.no.length], JSON.stringify(c)).toEqual([false, 1]);
    }
    const [hash, commit] = ['a'.repeat(64), 'b'.repeat(40)];
    const nameless = { sha256: hash, commit, since: '2026-12-01', updatedFromLast: true, crashFree: 1 };
    const said = mayPromote({ sha256: hash, commit }, [nameless], { today: '2026-12-10' });
    expect(said.no).toEqual(
      expect.arrayContaining(['no system', 'no build number', 'nobody said which version goes out']),
    );
    expect(said.ok).toBe(false);
    const all = { ...nameless, system: 'ios', build: 7, version: '3.1' };
    const day = (today: string, more = {}) => mayPromote(all, [all], { version: '3.1', today, ...more });
    expect(day('2026-12-10')).toEqual({ ok: true, no: [] });
    expect([day('2026-12-03').ok, day('2026-12-02').ok, day('2026-12-01', { minDays: 0 }).ok]).toEqual([
      true,
      false,
      true,
    ]);
    for (const today of ['2026-12-32', '2027-02-30', 'later', '']) expect(day(today).ok, today).toBe(false);
    for (const minDays of [-9, Number.NaN, null]) expect(() => day('2026-12-10', { minDays })).toThrow();
    expect(mayPromote(all, [all, all], { version: '3.1', today: '2026-12-10' }).ok).toBe(false);
    const other = { ...all, system: 'android' };
    expect(mayPromote(all, [other, all], { version: '3.1', today: '2026-12-10' }).ok).toBe(true);
  });

  it('assistant tools: a loose server is named, and only listed tools go through', async () => {
    const { leashProblems, rule } = await code('mobile/assistant-tools/one-project-not-your-account');
    const one = (s: object) => leashProblems({ mcpServers: { x: s } });
    const args = ['-y', 'firebase-tools@16.0.1', 'mcp', '--dir', '/work/my-app', '--only', 'crashlytics'];
    expect(one({ command: 'npx', args })).toEqual([]);
    const example = entries.find((e) => e.id.startsWith('mobile/assistant-tools/'))!.body;
    expect(leashProblems(JSON.parse(/```json\n([\s\S]*?)```/.exec(example)![1]!))).toEqual([]);
    expect(one({ command: 'npx', args: args.slice(0, 5) })).toHaveLength(1);
    expect(one({ command: 'npx', args: [...args.slice(0, 5), '--only='] })).toHaveLength(1);
    expect(one({ command: 'npx', args: ['-y', 'tool@latest'] })).toHaveLength(1);
    expect(one({ command: 'cmd', args: ['/c', 'npx', 'tool'] })).toHaveLength(1);
    expect(one({ command: 'tool', env: { API_KEY: 'abc' } })).toEqual(['x: API_KEY stands in the file']);
    expect(one({ command: 'tool', env: { API_KEY: '${API_KEY}', LANG: 'en' } })).toEqual([]);
    expect(one({ url: 'http://example.com/mcp' })).toHaveLength(1);
    expect(one({ url: 'http://localhost.example.com/mcp' })).toHaveLength(1);
    expect(one({ url: 'http://localhost:3000/mcp' })).toEqual([]);
    expect(leashProblems({})).toEqual([]);
    const lists = { look: ['read_log', 'publish_notes'], here: ['write_file'] };
    const tools = ['read_log', 'write_file', 'other', 'publish_notes', 'firestore_delete_document'];
    expect(tools.map((t) => rule(t, lists))).toEqual([
      'allow',
      'allow in the test project',
      'ask',
      'not connected',
      'not connected',
    ]);
  });
});

describe('web', () => {
  it('framework: each page finds its way, and the list decides for the project', async () => {
    const { way, kind, tooHeavy } = await code('web/framework-choice/how-often-does-the-page-change');
    const page = (more = {}) => ({ path: '/', sameForAll: true, maxAge: Infinity, count: 10, ...more });
    const app = page({ app: true, signIn: true, sameForAll: false, maxAge: 0 });
    const w = (more: object) => way(page(more)).way;
    expect([w({}), w({ count: 50_000 }), w({ maxAge: 600 })]).toEqual(['build', 'kept', 'kept']);
    expect([w({ maxAge: 0 }), w({ sameForAll: false }), w({ maxAge: undefined })]).toEqual([
      'request',
      'request',
      null,
    ]);
    expect([way(app).way, way({ ...app, search: true }).way]).toEqual(['browser', 'request']);
    expect(kind([page(), page()]).kind).toBe('site from files');
    expect(kind([app]).kind).toBe('app in the browser');
    expect(kind([page(), app]).kind).toContain('two projects');
    expect(kind([...upTo(9).map(() => page()), page({ maxAge: 60 })]).kind).toContain('with a few pages');
    expect(kind([page(), page({ sameForAll: false })]).kind).toBe('framework with a server');
    expect(kind([page(), page({ sameForAll: undefined, path: '/x' })])).toEqual({ kind: null, open: ['/x'] });
    expect(kind([]).kind).toBe(null);
    expect(tooHeavy({ '/a': 100_000, '/b': 250_000, '/c': undefined })).toEqual(['/b: 250 kB', '/c: not measured']);
    expect(tooHeavy({ '/a': '5', '/b': -1 })).toHaveLength(2);
  });

  it('components: three versions say what to do, and a missing date is not support', async () => {
    const { compare, native } = await code('web/component-foundation/copied-parts-are-yours');
    const map = (o: object) => new Map(Object.entries(o));
    const r = compare(
      map({ same: '1', ours: '1', theirs: '1', both: '1', removed: '1', gone: '1', ends: 'a\r\nb' }),
      map({ same: '1', ours: '2', theirs: '1', both: '2', gone: '1', own: '1', lost: '1', ends: 'a\nb' }),
      map({ same: '1', ours: '1', theirs: '2', both: '3', removed: '1', fresh: '1', lost: '2', ends: 'a\nb' }),
    );
    expect(Object.fromEntries(r.map((x: { name: string; what: string }) => [x.name, x.what]))).toEqual({
      same: 'same',
      ends: 'same',
      ours: 'only you changed it',
      theirs: 'take theirs',
      both: 'merge by hand',
      removed: 'you removed it',
      gone: 'gone there: it is yours alone now',
      own: 'your own',
      lost: 'nobody wrote down which version you took',
      fresh: 'new there',
    });
    const f = (since: string | null | undefined, fallback?: string, share?: number) =>
      native({ since, fallback }, TODAY, share);
    expect([f('2022-03-14'), f('2025-01-27', undefined, 0.99)]).toEqual(['use it', 'use it']);
    expect([f('2025-01-27', 'script'), f(null, 'x')]).toEqual(['with a fallback', 'with a fallback']);
    const no = [
      f('2025-01-27'),
      f(null),
      f(undefined, 'x', 0.99),
      f('2027-05-01', 'x', 0.99),
      f('2025-01-27', undefined, 98), // a percentage, not a share
      f('2022-02-30'),
    ];
    expect(new Set(no)).toEqual(new Set(['not yet']));
  });

  it('robots: the standard rules, and each robot by its own group only', async () => {
    const { mayFetch, robotsProblems } = await code('web/crawler-control/found-but-not-trained-on');
    const text = [
      '\uFEFF# comment',
      'User-agent: GPTBot',
      'User-agent: ClaudeBot # both',
      'Disallow: /',
      'Allow: /docs/',
      '',
      'User-agent: *',
      'Disallow: /private/',
      'Disallow: /*.pdf$',
      'Allow: /private/open',
      'Disallow: /same',
      'Allow: /same',
      'Disallow:',
      'User-agent: gptbot',
      'Disallow: /docs/secret',
    ].join('\r\n');
    const may = (agent: string, ...paths: string[]) => paths.map((p) => mayFetch(text, agent, p));
    expect(may('GPTBot', '/', '/docs/a', '/docs/secret/x', '/robots.txt')).toEqual([false, true, false, true]);
    expect(may('ClaudeBot', '/docs/secret', '/a')).toEqual([true, false]);
    expect(may('Googlebot', '/private/x', '/private/open/x', '/private')).toEqual([false, true, true]);
    expect(may('x', '/a/b.pdf', '/a/b.pdf?x', '/same')).toEqual([false, true, true]);
    expect(mayFetch('', 'x', '/a')).toBe(true);
    expect(mayFetch('User-agent: *\nDisallow: /a%3cd', 'x', '/a%3Cd')).toBe(false);
    const ask = (more: object) => robotsProblems({ status: 200, text, ...more });
    expect(ask({ wanted: { Googlebot: [['/', true]], GPTBot: [['/', false]] } })).toEqual([]);
    expect(ask({ wanted: { GPTBot: [['/', true]] } })).toEqual(["GPTBot can't fetch /"]);
    expect(ask({ pages: [{ path: '/private/x', noindex: true }] })).toHaveLength(1);
    expect(ask({ pages: [{ path: '/x', private: true }] })).toHaveLength(1);
    expect(robotsProblems({ status: 503, text })).toHaveLength(1);
    expect(robotsProblems({ status: 400, wanted: { x: [['/', true]] } })).toEqual([]);
    for (const status of [undefined, 301, Number.NaN])
      expect(robotsProblems({ status, text, wanted: { x: [['/', true]] } }), `${status}`).toHaveLength(1);
    expect(ask({ text: '#'.repeat(500 * 1024) })).toEqual([]);
    expect(ask({ text: '#'.repeat(500 * 1024 + 1) })).toHaveLength(1);
    expect(robotsProblems({ status: 404, text, wanted: { GPTBot: [['/', true]] } })).toEqual([]);
  });

  it('edge: the sums of the guide, and one slow request in a thousand is seen', async () => {
    const m = await code('web/edge-hosting/computing-costs-waiting-may-not');
    const use = { requests: 5e6, cpuMs: 5, waitMs: 800, memoryGb: 2 };
    expect(m.workersMonth(use)).toBe(5);
    expect(m.workersMonth({ requests: 20e6, cpuMs: 10 })).toBeCloseTo(5 + 3 + 3.4);
    expect(m.vercelMonth(use)).toBeCloseTo(3 + 0.889 + 23.703, 2);
    expect(m.vercelMonth({ ...use, together: 10 })).toBeCloseTo(3 + 0.889 + 2.37, 2);
    expect(() => m.vercelMonth({ ...use, waitMs: undefined })).toThrow();
    expect(() => m.vercelMonth({ ...use, together: 0 })).toThrow();
    for (const requests of [-1, Infinity, '5']) expect(() => m.workersMonth({ requests, cpuMs: 1 })).toThrow();
    const times = [...Array(998).fill(2), 40, 41];
    expect([m.under(times, 0.5), m.under(times, 0.999), m.under(times, 1)]).toEqual([2, 40, 41]);
    expect(() => m.under([], 0.5)).toThrow();
    const fits = (cpuMs: number[], memoryMb?: number) => m.fits({ cpuMs, memoryMb }, { cpuMs: 10, memoryMb: 128 });
    expect(fits(times, 30)).toEqual(['1 in 1000 needs 40 ms of processor, 10 are allowed']);
    expect(fits([4], 100)).toEqual(['100 MB of 128']);
    expect(fits([6], 30)).toHaveLength(1);
    expect(() => fits([1])).toThrow();
    expect(() => m.fits({ cpuMs: [400], memoryMb: 900 }, {})).toThrow();
    for (const t of [undefined, -1, Infinity]) expect(() => m.under([1, t], 0.5), `${t}`).toThrow();
    for (const share of [0, 1.1, undefined]) expect(() => m.under([1], share), `${share}`).toThrow();
    expect(m.under([0, 0], 1)).toBe(0);
    expect(() => m.vercelMonth({ ...use, together: Infinity })).toThrow();
  });

  it('agent browser: a borrowed sign-in is named, and dear or foreign steps ask', async () => {
    const { startProblems, mayRun } = await code('web/agent-browser/a-profile-with-nothing-in-it');
    expect(startProblems(['--isolated', '--headless'], 'public')).toEqual([]);
    expect(startProblems(['--isolated', '--storage-state=test.json'], 'test account')).toEqual([]);
    expect(startProblems(['--isolated'], 'test account')).toHaveLength(1);
    expect(startProblems(['--isolated', '--storage-state'], 'test account')).toHaveLength(1);
    expect(startProblems(['--isolated', '--storage-state', 'me.json'], 'public')).toHaveLength(1);
    expect(startProblems(['--isolated', '--caps', 'storage'], 'public')).toHaveLength(1);
    expect(startProblems([], 'public')).toEqual(['keeps its profile: add --isolated']);
    for (const a of [
      '--extension',
      '--cdp-endpoint=http://127.0.0.1:9222',
      '--browserUrl=http://127.0.0.1:9222',
      '--browser-url',
      '--autoConnect',
      '--no-sandbox',
      '--allow-unrestricted-file-access',
      '--ignore-https-errors',
      '--caps=vision,storage',
      '--config=x.json',
      '--user-data-dir=x',
      '--userDataDir=x',
    ])
      expect(startProblems(['--isolated', a], 'public'), a).toHaveLength(1);
    expect(startProblems(['--extension'], 'watched')).toEqual([]);
    expect(() => startProblems([], undefined)).toThrow();
    const task = { sites: ['test.example.com', 'localhost'], read: ['browser_snapshot'] };
    const at = (url: string, more = {}) => mayRun({ tool: 'browser_click', url, label: 'Next', ...more }, task);
    const home = 'https://test.example.com/a';
    expect([at(home), at('http://localhost:3000/')]).toEqual(['run', 'run']);
    expect(at(home, { tool: 'browser_snapshot', label: undefined })).toBe('run');
    expect(at(home, { label: undefined })).toMatch(/^ask/);
    expect(at(home, { tool: undefined })).toMatch(/^ask/);
    expect(at(home, { label: 'Buy now' })).toBe('ask: "Buy now"');
    for (const u of ['https://test.example.com.evil.example/', 'https://example.com/', ''])
      expect(at(u), u).toMatch(/^ask/);
    for (const u of ['http://test.example.com/', 'file:///x', 'https://a:b@test.example.com/'])
      expect(at(u), u).toMatch(/^stop/);
    expect(at(home, { tool: 'browser_run_code_unsafe' })).toMatch(/^stop/);
  });

  it('design: values without a name, states nobody drew and boxes that moved', async () => {
    const { openQuestions, notDrawn, moved } = await code('web/design-handoff/names-not-pixel-values');
    const known = { tokens: new Set(['text/muted', 'space/3']), parts: new Map([['Button', 'Button']]) };
    const text = (token: string) => ({ text: { value: '#777', token } });
    const tree = {
      name: 'Card',
      values: { fill: { value: '#fff' }, gap: { value: 12, token: 'space/3' }, radius: { value: 0 } },
      children: [
        { name: 'Save', part: 'Button', values: text('text/muted') },
        { name: 'Tag', part: 'Chip', values: text('text/old') },
      ],
    };
    const questions = [
      'Card: fill #fff has no name',
      'Card > Tag: no code for "Chip"',
      'Card > Tag: "text/old" is not in the code',
    ];
    expect(openQuestions(tree, known)).toEqual({ questions, bound: 0.5 });
    expect(openQuestions({ name: 'Empty' }, known).bound).toBe(null);
    const agreed = { loading: 'grey lines', failed: 'a sentence' };
    expect(notDrawn('list', ['filled', 'empty'], agreed)).toEqual(['one item', 'very many']);
    expect(() => notDrawn('page', [])).toThrow();
    const boxes = (o: Record<string, number>) =>
      new Map(Object.entries(o).map(([k, x]) => [k, { x, y: 0, width: 10, height: 10 }]));
    expect(moved(new Map(), boxes({ a: 0 }))).toEqual(['nothing was measured in the design']);
    const built = boxes({ a: 2, b: 3, d: Number.NaN });
    expect(moved(boxes({ a: 0, b: 0, c: 0, d: 0 }), built)).toEqual([
      'b: x 3, designed 0',
      'c: not on the page',
      'd: x NaN, designed 0',
    ]);
  });
});

describe('subscription products', () => {
  it('sign-in: connections make the price, and an unanswered question is a lock', async () => {
    const { OFFERS, month, ownMonth, lockIn } = await code('saas/identity/buy-sign-in-or-run-it');
    const all = (use: object) => OFFERS.map((o: object) => month(o, use));
    expect(all({ users: 10_000, ssoUsers: 2000, connections: 20 })).toEqual([1450, 2500, 54]);
    expect(all({ users: 1_000_001, ssoUsers: 0, connections: 0 })).toEqual([19_025, 2500, 2950]);
    expect(() => month(OFFERS[0], { users: 5 })).toThrow();
    const own = { setupHours: 80, monthlyHours: 4, hourly: 90, mail: 10 };
    expect(ownMonth({ ...own, years: 2 })).toBe(670);
    expect(() => ownMonth(own)).toThrow();
    for (const o of [{ mail: -1 }, { hourly: undefined }, { years: 0 }, { years: Infinity }])
      expect(() => ownMonth({ ...own, years: 2, ...o }), JSON.stringify(o)).toThrow();
    expect(lockIn({})).toHaveLength(5);
    const yes = { ownUserId: true, exportsHashes: true, ownDomain: true, exportsFactors: true, triedExport: true };
    expect(lockIn(yes)).toEqual([]);
    expect(lockIn({ ...yes, triedExport: 'planned' })).toHaveLength(1);
  });

  it('row policies: each quiet way round them is named', async () => {
    const { policyProblems } = await code('saas/tenancy/row-policies-that-really-apply');
    const app = { name: 'app', super: false, bypass: false };
    const rule = '(tenant = (current_setting(...))::uuid)';
    const own = { name: 'own', permissive: true, cmd: '*', using: rule, check: rule };
    const table = { name: 'note', kind: 'r', on: true, forced: true, owner: 'boss', options: '', policies: [own] };
    const one = (c: object, role: object = app) => policyProblems([{ ...table, ...c }], role);
    expect(one({})).toEqual([]);
    for (const c of [
      { on: false },
      { on: undefined },
      { policies: [] },
      { owner: 'app', forced: false },
      { policies: [{ ...own, using: 'true', check: null }] },
      { policies: [{ ...own, using: '(archived = false)', check: null }] },
      { policies: [{ ...own, using: null, check: null }] },
      { policies: [own, { ...own, name: 'two' }] },
      { kind: 'm' },
      { kind: 'v' },
      { on: 'yes' },
      { owner: undefined, forced: undefined },
      { policies: [{ ...own, permissive: false }] },
      { policies: [{ ...own, permissive: undefined, using: 'true', check: null }] },
    ])
      expect(one(c), JSON.stringify(c)).toHaveLength(1);
    expect(one({ policies: [own, { ...own, name: 'also', permissive: false, using: '(not locked)' }] })).toEqual([]);
    expect(one({ kind: 'v', options: '{security_invoker=true}' })).toEqual([]);
    expect(one({}, { name: 'app' })).toEqual(['app gets round every policy']);
    expect(policyProblems([], app)).toHaveLength(1);
    expect(policyProblems([table], { ...app, name: undefined })).toHaveLength(1);
    expect(one({ owner: 'app' })).toEqual([]); // forced, so bound as well
    expect(one({ name: 'constructor', on: false })).toHaveLength(1);
    const country = { ...table, name: 'country', on: false };
    expect(policyProblems([country], app, { country: 'the same for all' })).toEqual([]);
  });

  it('moving subscriptions: exactly one side may charge, and each difference is listed', async () => {
    const m = await code('saas/subscription-billing/move-subscriptions-without-charging-twice');
    const plan = { today: '2027-01-10', last: '2027-03-31' };
    const c = { id: 1, method: 'card', country: 'DE', state: 'active', renews: '2027-03-01' };
    const route = (more: object) => m.route({ ...c, ...more }, plan);
    expect(route({})).toEqual({ id: 1, way: 'moves by itself', tellBy: '2027-02-15', late: false });
    expect(route({ renews: '2027-11-01' }).tellBy).toBe('2027-03-17');
    expect(route({ renews: '2027-01-20' }).late).toBe(true);
    for (const o of [
      { method: 'paypal' },
      { method: 'paypal', country: undefined },
      { country: 'IN' },
      { method: undefined },
    ])
      expect(route(o).way).toBe('enters it again');
    for (const country of [undefined, null, '', 'in', 'India'])
      expect(route({ country }), `${country}`).toEqual({ id: 1, way: 'ask first', why: 'country not known' });
    expect(route({ state: 'cancelled' }).way).toBe('let it end');
    for (const state of ['unpaid', undefined]) expect(route({ state }).way).toBe('ask first');
    for (const renews of ['soon', '2027-02-30', '2027-13-01', undefined]) expect(() => route({ renews })).toThrow();
    for (const p of [{ today: '2027-02-30' }, { last: '2027-04-31' }, { notice: Number.NaN }])
      expect(() => m.route(c, { ...plan, ...p }), JSON.stringify(p)).toThrow();

    const side = (status: string | undefined, nextCharge: unknown = '2027-03-01') => ({ status, nextCharge });
    const over = side('cancelled', null);
    expect(m.chargers(side('active'), side('trialing'))).toBe('BOTH');
    expect(m.chargers(side('past_due'), side('active'))).toBe('BOTH');
    expect(m.chargers(side('active', null), side('trialing'))).toBe('one');
    for (const gone of [over, side('canceled', null), side('expired', null), null]) {
      expect(m.chargers(gone, side('active'))).toBe('one');
      expect(m.chargers(side('active'), gone)).toBe('one');
      expect(m.chargers(gone, over)).toBe('none');
    }
    const unread = [
      { status: 'active' },
      side('active', '2027-02-30'),
      side('paused', null),
      side(undefined, null),
      side('cancelled'),
      undefined,
    ];
    for (const s of unread)
      for (const other of [side('active'), over]) {
        expect(m.chargers(other, s), JSON.stringify(s)).toBe('unknown');
        expect(m.chargers(s, other), JSON.stringify(s)).toBe('unknown');
      }

    const sub = {
      subscription: 's1',
      customer: 'a',
      amount: 900,
      currency: 'EUR',
      interval: 'month',
      taxIncluded: true,
      nextCharge: '2027-03-01',
    };
    const second = { ...sub, subscription: 's2' };
    expect(m.compareMove([sub], [sub])).toEqual([]);
    expect(m.compareMove([sub, second], [second, sub])).toEqual([]);
    expect(m.compareMove([sub, second], [sub])).toEqual(['s2: missing at the new one']);
    expect(m.compareMove([sub], [{ ...sub, amount: 1200 }])).toEqual(['s1: amount was 900, is 1200']);
    expect(m.compareMove([sub], [{ ...sub, customer: 'b' }])).toEqual(['s1: customer was a, is b']);
    expect(m.compareMove([{ ...sub, discountEnds: '2027-05-01' }], [sub])).toHaveLength(1);
    expect(m.compareMove([sub, sub], [sub])).toEqual(['old: twice, s1']);
    expect(m.compareMove([sub], [sub, sub])).toEqual(['new: twice, s1']);
    expect(m.compareMove([sub], [])).toEqual(['s1: missing at the new one']);
    expect(m.compareMove([sub], [sub, second])).toEqual(['s2: was not there before']);
    expect(m.compareMove([], [])).toEqual(['the old list is empty']);
    const free = { ...sub, amount: 0, nextCharge: null, discountEnds: null };
    expect(m.compareMove([free], [free])).toEqual([]);
    expect(m.compareMove([sub], [{ ...sub, amount: undefined }])).toEqual(['s1: amount is not known']);
    expect(route({ renews: '2027-01-24' }).late).toBe(false); // told today is in time
    // Rows by customer alone, two at the old one and one at the new one.
    const { subscription: _, ...customer } = sub;
    expect(m.compareMove([customer, customer], [customer])).toEqual([
      'old: no id, a',
      'old: no id, a',
      'new: no id, a',
    ]);
    for (const c of [
      { customer: '' },
      { amount: undefined },
      { amount: 9.5 },
      { currency: undefined },
      { interval: undefined },
      { taxIncluded: undefined },
      { nextCharge: undefined },
      { nextCharge: '2027-02-30' },
      { discountEnds: 'may' },
    ])
      expect(m.compareMove([{ ...sub, ...c }], [{ ...sub, ...c }]), JSON.stringify(c)).toEqual([
        `s1: ${Object.keys(c)[0]} is not known`,
      ]);
  });
});

it('has run the code of every guide', () => {
  expect(entries.filter((e) => !used.has(e.id)).map((e) => e.id)).toEqual([]);
});

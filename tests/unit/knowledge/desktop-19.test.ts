// The desktop guides of 1.9 (electron/knowledge/packs/desktop-19.json): toolkits, secrets, documents in two windows,
// recent files, printing, spelling, HDR and Wayland. The JavaScript of each guide is taken out of the pack as a chat
// reads it and run here. The C# and C++ and what real programs said are in tests/qa/kn19-desktop/results.json, which
// run-labs.mjs writes; here it is checked that those results are about the code in the guide. Made-up data only.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../../electron/knowledge/catalog';
import { searchKnowledge } from '../../../electron/knowledge/retrieve';
import { checkEntry } from '../../../electron/knowledge/schema';

const ROOT = path.join(import.meta.dirname, '../../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/kn19-desktop');
// The public source has no tests/qa.
const lab = existsSync(LAB);

// The everyday words of these guides, for as long as they aren't in asked.ts.
vi.mock('../../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../../qa/kn19-desktop/asked.json');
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
const entries = readPack('desktop-19.json');
const IDS = {
  xaml: 'desktop/native-toolkits/one-model-wpf-avalonia-winui',
  qt: 'desktop/native-toolkits/qt-model-and-worker',
  secrets: 'desktop/secrets/the-systems-own-store',
  documents: 'desktop/documents/two-windows-one-undo',
  recent: 'desktop/recent-files/lists-the-system-keeps',
  printing: 'desktop/printing/pages-that-fit-the-paper',
  spelling: 'desktop/system-text/spelling-and-dictation',
  colour: 'desktop/colour/hdr-next-to-sdr',
  wayland: 'desktop/window-lifecycle/wayland-size-and-session',
};
const guide = (id: string) => entries.find((e) => e.id === id)!;
const blocks = (e: Entry, language: string) =>
  [...e.body.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)].filter((m) => m[1] === language).map((m) => m[2]!);

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const used = new Set<string>();
async function code(id: string): Promise<Record<string, Code>> {
  used.add(id);
  const text = Buffer.from(blocks(guide(id), 'js').join('\n')).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Code>;
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('the pack', () => {
  it('has the nine guides, in the agreed format', () => {
    expect(entries.map((e) => e.id).sort()).toEqual(Object.values(IDS).sort());
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      const { entry, problems } = checkEntry(e, 'desktop-19.json');
      if (!entry || problems.length) say(problems.map((p) => p.message).join());
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 2 || new Set(e.sources).size !== e.sources.length) say('sources');
      const prose = e.body.replace(/^```[\s\S]*?^```$/gm, '');
      const heads = [...prose.matchAll(/^## (.+)$/gm)].map((h) => h[1]);
      if (heads.join() !== 'Decision,Alternatives,Worked example,Failure modes,Checks') say(`parts ${heads.join()}`);
      const part = (name: string) => prose.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      if ((part('Alternatives').match(/^- /gm) ?? []).length < 3) say('too few alternatives');
      const failures = part('Failure modes').match(/^- .*$/gm) ?? [];
      // What you see in bold, then why, then what to do.
      if (failures.length < 5 || failures.some((f) => !/^- \*\*.+\*\*.* .+[.`]$/.test(f))) say('failure modes');
      const checks = part('Checks').match(/^- (?!Proof|Not tried).*$/gm) ?? [];
      if (checks.length < 4 || checks.some((c) => !/\d/.test(c))) say('a check without a number');
      if (!/^- Proof: .*tests\/unit\/knowledge\/desktop-19\.test\.ts/m.test(e.body)) say('no proof');
      if (!/^- Not tried: \S.{30}/m.test(e.body)) say('does not say what was not tried');
      if (e.body.length > 9000) say(`${e.body.length} characters`);
      if (e.evidence !== 'tested') say('evidence');
      const all = JSON.stringify(e);
      if (/[\u2013\u2014]/.test(all)) say('a long dash');
      if (/\b[A-Z]:\\\\|\/home\/|\/Users\/|@[a-z]+\.(com|dev)|localhost/.test(all)) say('a path or address');
    }
    expect(bad).toEqual([]);
  });

  it('cites makers and standards only, and links guides that exist', () => {
    const own =
      /^https:\/\/(learn\.microsoft|support\.microsoft|developer\.apple|developer\.chrome|github)\.com\/|^https:\/\/(docs\.avaloniaui\.net|doc\.qt\.io|www\.electronjs\.org|specifications\.freedesktop\.org|www\.freedesktop\.org|flatpak\.github\.io|systemd\.io|man\.archlinux\.org|docs\.gtk\.org|release\.gnome\.org|wayland\.app|www\.w3\.org|developer\.mozilla\.org)\//;
    expect(entries.flatMap((e) => e.sources).filter((s) => !own.test(s))).toEqual([]);
    const known = bundledKnowledge().entries;
    const links = entries.flatMap((e) => e.body.match(/\b(?:desktop|mobile|web|custom)(?:\/[a-z0-9-]+){2}\b/g) ?? []);
    expect(links.length).toBeGreaterThan(4);
    expect(links.filter((l) => !known.has(l))).toEqual([]);
  });

  it('says nothing twice, in this pack or in another', () => {
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/^```[\s\S]*?^```$/gm, ' ')
        .replace(/^- (Proof|Not tried).*$/gm, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(range(Math.max(0, words.length - 8)).map((i) => words.slice(i, i + 9).join(' ')));
    };
    const seen = new Map<string, string>();
    const others = readdirSync(PACKS)
      .filter((f) => f.endsWith('.json') && f !== 'desktop-19.json')
      .flatMap(readPack);
    for (const e of others) for (const r of runs(e)) seen.set(r, e.id);
    const twice: string[] = [];
    for (const e of entries)
      for (const r of runs(e)) {
        if (seen.has(r)) twice.push(`${e.id} and ${seen.get(r)}: ${r}`);
        seen.set(r, e.id);
      }
    expect(twice).toEqual([]);
  });

  it.skipIf(!lab)('is what the entries make', () => {
    const made = spawnSync(process.execPath, [path.join(LAB, 'build.mjs'), '--check'], { encoding: 'utf8' });
    expect(made.stderr + made.stdout).toContain('up to date');
  });
});

describe.skipIf(!lab)('found by the words people use', () => {
  const ask = (query: string) =>
    searchKnowledge(bundledKnowledge(), { query }, { allowRoblox: false, workspaces: ['desktop'] }, new Date()).hits;
  const words = lab ? (JSON.parse(readFileSync(path.join(LAB, 'asked.json'), 'utf8')) as Record<string, string>) : {};

  it('has 40 to 75 plain words for each guide, each once', () => {
    expect(Object.keys(words).sort()).toEqual(Object.values(IDS).sort());
    for (const [id, line] of Object.entries(words)) {
      const list = line.split(' ');
      expect(new Set(list).size, id).toBe(list.length);
      expect(list.length, id).toBeGreaterThanOrEqual(40);
      expect(list.length, id).toBeLessThanOrEqual(75);
      expect(line, id).toMatch(/^[a-z0-9 ]+$/);
    }
  });

  // The first of each are the questions the gaps were written down with (tests/qa/knowledge-lineage/findings.json).
  const QUESTIONS: [string, string][] = [
    ['how do I structure a WPF or Avalonia app with view models', IDS.xaml],
    ['my wpf list hangs while it fills although the work is in a task', IDS.xaml],
    ['which binding do I write in winui so the label updates', IDS.xaml],
    ['qt list view with a background thread in c++', IDS.qt],
    ['my qt program will not start on a friends pc, platform plugin missing', IDS.qt],
    ['where do I keep an api key on Windows and Linux', IDS.secrets],
    ['remember the login token of my electron app safely', IDS.secrets],
    ['linux machine has no keyring, where does the password go', IDS.secrets],
    ['two windows show the same document and share undo', IDS.documents],
    ['ask to save only when the last window of a file closes', IDS.documents],
    ['recent files in the jump list', IDS.recent],
    ['add my own entries to the right click menu of the dock icon', IDS.recent],
    ['print a document with page setup', IDS.printing],
    ['printout is cut off at the right edge', IDS.printing],
    ['page numbers at the bottom of the pdf we export', IDS.printing],
    ['spell check in my own text box', IDS.spelling],
    ['people want to dictate into our editor', IDS.spelling],
    ['hdr colours look washed out on the second monitor', IDS.colour],
    ['show p3 photos correctly on a normal and a wide gamut screen', IDS.colour],
    ['window position is not restored on wayland', IDS.wayland],
    ['can gnome reopen my windows where they were after a reboot', IDS.wayland],
  ];
  it('puts the guide first for its own questions and its title', () => {
    const missed = [...QUESTIONS, ...entries.map((e): [string, string] => [e.title, e.id])]
      .map(([query, id]) => ({ query, id, first: ask(query)[0]?.id }))
      .filter((r) => r.first !== r.id);
    expect(missed).toEqual([]);
  });

  // Next to these subjects, but the answer is elsewhere. Written down with the guide that has it.
  const NEIGHBOURS: [string, RegExp][] = [
    ['which desktop framework should I choose, electron or qt or winui', /^desktop\/framework-choice\//],
    ['window opens off screen after I unplugged a monitor', /^desktop\/(window-lifecycle\/restore-bounds$|displays\/)/],
    ['lines are blurry at 150 percent scaling', /^desktop\/displays\//],
    ['register my file type so a double click opens my app', /^desktop\/(file-types|native-integration)\//],
    ['copy an image to the clipboard in several formats', /^desktop\/clipboard\//],
    ['japanese input does not work in my text field', /^desktop\/text-input\//],
    ['keep the settings file safe when the power goes out', /^desktop\/preferences\//],
    ['tray icon is missing on gnome', /^desktop\/background\/tray/],
    ['sign my windows installer', /^desktop\/(installers-signing|installer|cross-platform)/],
    ['ask about unsaved work when the computer shuts down', /^desktop\/background\/close-quit/],
    ['find out why the window is not responding', /^desktop\/performance\//],
    ['context menu on a row in my list', /^desktop\/(native-menus|ui-patterns)\//],
  ];
  it('leaves the neighbours their questions', () => {
    const wrong = NEIGHBOURS.map(([query, want]) => ({ query, want, first: ask(query)[0]?.id ?? '' })).filter(
      (r) => !r.want.test(r.first),
    );
    expect(wrong).toEqual([]);
  });
});

describe.skipIf(!lab)('what real programs said', () => {
  interface Result {
    ran: string;
    files: Record<string, string>;
    said: string[];
  }
  const results = lab
    ? (JSON.parse(readFileSync(path.join(LAB, 'results.json'), 'utf8')) as Record<string, Result>)
    : {};
  const text = (file: string) => readFileSync(path.join(LAB, file), 'utf8').replace(/\r\n/g, '\n');
  const value = (name: string, key: string, from = '') => {
    const { said } = results[name]!;
    const start = from ? said.indexOf(from) : 0;
    expect(start, from).toBeGreaterThanOrEqual(0);
    return said
      .slice(start)
      .find((l) => l.startsWith(`${key}=`))
      ?.slice(key.length + 1);
  };
  const number = (name: string, key: string) => Number(value(name, key));

  it('is about the code that is in the guides now', () => {
    const old: string[] = [];
    for (const [name, r] of Object.entries(results))
      for (const [file, want] of Object.entries(r.files)) {
        const now = createHash('sha256').update(text(file)).digest('hex').slice(0, 16);
        if (now !== want) old.push(`${name}: ${file} changed, run tests/qa/kn19-desktop/run-labs.mjs`);
      }
    expect(old).toEqual([]);
    expect(Object.keys(results).sort()).toEqual(['avalonia', 'desktop', 'electron', 'qt', 'secrets', 'windows', 'wpf']);
    used.add(IDS.xaml).add(IDS.qt);
    expect(blocks(guide(IDS.xaml), 'csharp')).toEqual([`${text('examples/FilesModel.cs').trim()}\n`]);
    expect(blocks(guide(IDS.qt), 'cpp')).toEqual([`${text('examples/files_model.h').trim()}\n`]);
    expect(blocks(guide(IDS.qt), 'cmake')).toEqual([`${text('examples/CMakeLists.txt').trim()}\n`]);
  });

  it('WPF and Avalonia: one model, correct and without a long wait', () => {
    for (const name of ['wpf', 'avalonia']) {
      expect(value(name, 'rows')).toBe('50000');
      expect(value(name, 'changes on a wrong thread')).toBe('0');
      expect(number(name, 'longest wait ms')).toBeLessThan(300);
      expect(number(name, 'rows with a control of their own')).toBeLessThan(30);
      expect(value(name, 'after a second load')).toBe('300 True 300 files');
      expect(value(name, 'after a failure')).toBe('400 Stopped after 400: the drive is gone');
    }
    const paused = number('wpf', 'longest wait with Task.Delay(1)');
    expect(number('wpf', 'longest wait with Task.Yield')).toBeGreaterThan(20 * paused);
    expect(value('wpf', 'add from another thread')).toBe('NotSupportedException');
    expect(value('avalonia', 'add from another thread')).toBe('no error');
    expect(value('wpf', 'wrong name')).toBe("text '', traced True");
    expect(value('avalonia', 'wrong name')).toContain('AVLN2000');
    expect(value('avalonia', 'WPF trimmed')).toContain('NETSDK1168');
    expect(value('avalonia', 'trimmed runs')).toContain('50000 files');
  });

  it('Qt: a clean model, a quick close and a package that starts after a move', () => {
    expect(value('qt', 'rows')).toBe('50000');
    expect(number('qt', 'longest wait ms')).toBeLessThan(100);
    expect(number('qt', 'longest wait ms with the tester')).toBeGreaterThan(1000);
    expect(value('qt', 'after a second load')).toBe('300 1');
    expect(value('qt', 'warnings of the model tester')).toBe('0');
    expect(value('qt', 'closing while it reads, under 200 ms')).toBe('true');
    expect(value('qt', 'moving a child')).toMatch(/^stayed/);
    expect(value('qt', 'platform plugins')).toContain('libqwayland.so');
    expect(value('qt', 'moved, on X11')).toBe('rows=50000');
    expect(value('qt', 'moved, on Wayland')).toBe('rows=50000');
  });

  it('secrets: "available" on Linux also without a keyring, and only the mark tells', () => {
    const at = (title: string) => (key: string) => value('secrets', key, `== ${title}`);
    for (const [title, mark, open] of [
      ['no keyring, desktop unknown', 'v10', 'true'],
      ['keyring open, GNOME', 'v11', 'false'],
      ['keyring open, desktop unknown', 'v11', 'false'],
    ] as const) {
      const say = at(title);
      const got = [say('async available'), say('starts with'), say('opened with the fixed key')];
      expect(got).toEqual(['true', mark, open]);
    }
    // GNOME without its keyring: the name of the backend says the opposite of what happens.
    const gone = results.secrets!.said.slice(results.secrets!.said.indexOf('== the same profile, keyring gone'));
    expect(gone.slice(4, 9)).toEqual([
      'backend=gnome_libsecret',
      'async available=true',
      'starts with=v10',
      'plain text inside=false',
      'opened with the fixed key=true',
    ]);
    expect(at('Windows, exit')('error')).toContain('Error while decrypting');
    expect(at('Windows, quit')('read back')).toContain('made-up-secret');
    expect(Number(at('Windows, wait')('key on disk after s'))).toBeGreaterThan(5);
  });

  it('two Electron windows on one document, paper sizes, P3, launcher, spelling and Wayland', () => {
    expect(value('electron', 'window 1')).toBe('one!!! | TWO | changed undo:Typing | a');
    expect(value('electron', 'after one undo in window 1')).toBe('one!!! | two | changed undo:Typing | b');
    expect(value('electron', 'after two')).toBe('one | two | saved undo:null | b');
    expect(value('electron', 'a4.pdf')).toBe(
      'Pages: 6 Page size: 594.96 x 841.92 pts (A4) heads 6, rows 120, numbers 6, button 0',
    );
    expect(value('electron', 'a4-no-option.pdf')).toContain('612 x 792');
    expect(results.electron!.said.filter((l) => l.startsWith('split'))).toEqual([]);
    expect(value('electron', 'largest difference')).toBe('0');
    expect(value('electron', 'the same, read as p3')).toBe('[234,51,35]');
    expect(value('desktop', 'validate')).toBe('ok');
    expect(results.desktop!.said).toContain('item=secret.note private True exists True');
    expect(results.desktop!.said).toContain('compositor has it at=opaque: (251, 386) -> (951, 886)');
    expect(value('desktop', 'after setSize')).toBe('{"x":50,"y":60,"width":700,"height":500}');
    expect(value('windows', "check '😀 smal'")).toMatch(/^3\+4/);
    expect(results.desktop!.said.some((l) => l.startsWith('& smal 5 2:'))).toBe(true);
    expect(value('windows', "check 'the the cat'")).toMatch(/action 3$/);
  });
});

describe('secrets', () => {
  /** A safeStorage that turns the text round and marks it, as Chromium marks its own. */
  function safe({ mark = 'v11', available = true } = {}) {
    const s = {
      mark,
      broken: false,
      isAsyncEncryptionAvailable: async () => available,
      encryptStringAsync: async (t: string) => Buffer.from(s.mark + [...t].toReversed().join('')),
      decryptStringAsync: async (b: Buffer) => {
        const text = b.toString();
        if (s.broken) throw new Error('no key');
        return { result: [...text.slice(3)].toReversed().join(''), shouldReEncrypt: text.slice(0, 3) !== s.mark };
      },
    };
    return s;
  }
  function disk() {
    const files = {
      text: null as string | null,
      read: async () => files.text,
      write: async (t: string) => {
        files.text = t;
      },
    };
    return files;
  }

  it('knows a Linux without a keyring, whatever it says', async () => {
    const { keyKeeper } = await code(IDS.secrets);
    expect(await keyKeeper(safe({ mark: 'v10' }), 'linux')).toBe('nobody');
    expect(await keyKeeper(safe({ mark: 'v11' }), 'linux')).toBe('system');
    // Windows marks v10 too, and there it is a real key.
    expect(await keyKeeper(safe({ mark: 'v10' }), 'win32')).toBe('system');
    expect(await keyKeeper(safe({ available: false }), 'darwin')).toBe('nobody');
  });

  it('writes nothing to the disk when nobody keeps the key', async () => {
    const { Vault } = await code(IDS.secrets);
    const files = disk();
    const vault = new Vault({ safe: safe({ mark: 'v10' }), platform: 'linux', files });
    expect(await vault.keep('api', 'made-up')).toBe('memory');
    expect([files.text, await vault.get('api')]).toEqual([null, { secret: 'made-up' }]);
    const next = new Vault({ safe: safe({ mark: 'v10' }), platform: 'linux', files });
    expect(await next.get('api')).toEqual({ why: 'never saved' });
  });

  it('keeps all of several saves, forgets one, and leaves what it cannot read', async () => {
    const { Vault } = await code(IDS.secrets);
    const files = disk();
    const store = safe();
    const vault = new Vault({ safe: store, platform: 'linux', files });
    expect(await Promise.all(range(5).map((i) => vault.keep(`k${i}`, `s${i}`)))).toEqual(range(5).map(() => 'system'));
    expect(Object.keys(JSON.parse(files.text!).items)).toHaveLength(5);
    await vault.forget('k0');
    expect(await vault.get('k0')).toEqual({ why: 'never saved' });
    store.broken = true;
    const before = files.text;
    expect(await vault.get('k1')).toEqual({ why: 'unreadable' });
    expect(files.text).toBe(before);
    store.broken = false;
    expect(await vault.get('k1')).toEqual({ secret: 's1' });
  });

  it('seals again when the key is a better one, and takes the old copy away when there is none', async () => {
    const { Vault } = await code(IDS.secrets);
    const files = disk();
    const store = safe();
    const vault = new Vault({ safe: store, platform: 'linux', files });
    await vault.keep('api', 'made-up');
    const sealed = () => Buffer.from(JSON.parse(files.text!).items.api, 'base64').toString().slice(0, 3);
    store.mark = 'v12';
    expect([await vault.get('api'), sealed()]).toEqual([{ secret: 'made-up' }, 'v12']);
    store.mark = 'v10';
    await vault.get('api');
    expect(sealed()).toBe('v12');
    expect(await vault.keep('api', 'newer')).toBe('memory');
    expect(JSON.parse(files.text!).items).toEqual({});
  });
});

describe('one document, two windows', () => {
  interface Seen {
    revision: number;
    data: Record<string, unknown>;
    reveal: unknown;
    dirty: boolean;
  }
  async function open(data: Record<string, unknown> = { a: 'one', b: 'two' }) {
    const { OpenDocument } = await code(IDS.documents);
    const doc = new OpenDocument(data);
    const seen: Record<string, Seen> = {};
    for (const id of ['left', 'right']) {
      const show = (c: Code) => {
        for (const [k, v] of Object.entries(c.set)) {
          if (v === undefined) delete seen[id]!.data[k];
          else seen[id]!.data[k] = v;
        }
        Object.assign(seen[id]!, { revision: c.revision, reveal: c.reveal, dirty: c.dirty });
      };
      const start = doc.open(id, { show });
      seen[id] = { revision: start.revision, data: start.data, reveal: null, dirty: start.dirty };
    }
    const type = (id: string, key: string, text: unknown, extra = {}) =>
      doc.edit(id, { set: { [key]: text }, label: 'Typing', seen: seen[id]!.revision, where: key, ...extra });
    return { doc, seen, type };
  }

  it('comes back to the start after 20 changes from both sides and 20 undos in one', async () => {
    const { doc, seen, type } = await open();
    for (const i of range(20)) type(i % 2 ? 'left' : 'right', i % 3 ? 'a' : 'b', `t${i}`);
    const end = structuredClone(doc.data);
    for (const _ of range(20)) expect(doc.undo('left').label).toBe('Typing');
    expect(doc.undo('left')).toBeNull();
    const start = { a: 'one', b: 'two' };
    expect([doc.data, seen.left!.data, seen.right!.data]).toEqual([start, start, start]);
    expect(seen.right!.dirty).toBe(false);
    for (const _ of range(20)) doc.redo('right');
    expect([doc.data, seen.left!.data]).toEqual([end, end]);
  });

  it('shows an undo only in the window where it was pressed', async () => {
    const { doc, seen, type } = await open();
    type('right', 'b', 'x');
    doc.undo('left');
    expect([seen.left!.reveal, seen.right!.reveal]).toEqual(['b', null]);
  });

  it('refuses a change to something that was changed elsewhere since, and says what is there now', async () => {
    const { doc, type } = await open();
    type('left', 'a', 'left');
    expect(type('right', 'a', 'late', { seen: 0 })).toEqual({ refused: 'changed elsewhere', set: { a: 'left' } });
    // Another part of the document, and a window's own quick typing, are no conflict.
    expect(type('right', 'b', 'fine', { seen: 0 }).refused).toBeUndefined();
    expect(type('left', 'a', 'left again', { seen: 0 }).refused).toBeUndefined();
    doc.undo('right');
    expect(type('left', 'a', 'typed before the undo', { seen: 3 }).refused).toBe('changed elsewhere');
    expect(doc.data).toEqual({ a: 'left', b: 'fine' });
  });

  it('joins letters into one step, but not over a save, an undo or the other window', async () => {
    const { doc, type } = await open({ a: '' });
    const join = { join: 'a' };
    for (const t of ['h', 'he', 'hey']) type('left', 'a', t, join);
    const mark = doc.mark();
    type('left', 'a', 'hey!', join); // typed while the file is being written
    doc.saved(mark);
    expect(doc.state().dirty).toBe(true);
    doc.undo('left');
    expect([doc.data.a, doc.state().dirty]).toEqual(['hey', false]);
    doc.undo('left');
    expect([doc.data.a, doc.state().dirty]).toEqual(['', true]);
    type('left', 'a', 'x', join);
    type('right', 'a', 'xy', join);
    doc.undo('left');
    expect(doc.data.a).toBe('x');
  });

  it('puts back what was added and removed', async () => {
    const { doc, type } = await open({ a: 1 });
    type('left', 'c', 3);
    type('left', 'a', undefined);
    expect(doc.data).toEqual({ c: 3 });
    doc.undo('left');
    doc.undo('left');
    expect(doc.data).toEqual({ a: 1 });
  });

  it('asks only in the last window, and loads a file once', async () => {
    const { doc, type } = await open();
    type('left', 'a', 'x');
    expect([doc.closing('left'), doc.close('left'), doc.closing('right')]).toEqual(['close', false, 'ask']);
    doc.saved(doc.mark());
    expect([doc.closing('right'), doc.close('right')]).toEqual(['close', true]);
    const { Documents } = await code(IDS.documents);
    const all = new Documents();
    const load = vi.fn(async () => ({ a: 1 }));
    const [one, two] = await Promise.all([all.get('file', load), all.get('file', load)]);
    expect([one === two, load.mock.calls.length]).toEqual([true, 1]);
    await expect(all.get('bad', async () => Promise.reject(new Error('gone')))).rejects.toThrow('gone');
    await expect(all.get('bad', load)).resolves.toBeDefined();
  });
});

describe('recent files', () => {
  const lower = { same: (p: string) => p.toLowerCase() };
  it('keeps the newest 20, each once, and the pinned ones', async () => {
    const { RecentFiles } = await code(IDS.recent);
    const r = new RecentFiles({ ...lower, items: [{ path: 'D:\\old.note', at: 0, pinned: true }] });
    for (const i of range(25)) r.opened(`D:\\n${i}.note`, i);
    r.opened('d:\\N10.NOTE', 99);
    expect(r.items).toHaveLength(21);
    expect(r.items[0].path).toBe('d:\\N10.NOTE');
    expect(r.items.filter((i: Code) => /n10\./i.test(i.path))).toHaveLength(1);
    r.clear();
    expect(r.items.map((i: Code) => i.path)).toEqual(['D:\\old.note']);
  });

  it('takes removed items out before Windows drops the whole category', async () => {
    const { RecentFiles, jumpList } = await code(IDS.recent);
    const r = new RecentFiles({ ...lower });
    for (const p of ['D:\\a.note', 'D:\\b.txt', 'D:\\c.note']) r.opened(p, 1);
    const removedItems = [
      { type: 'file', path: 'd:\\A.note' },
      { type: 'task', description: 'D:\\b.txt' },
    ];
    const tasks = [{ title: 'New Window', args: '--new' }];
    const list = jumpList(
      r,
      { minItems: 10, removedItems },
      { exe: 'D:\\app.exe', own: ['.note'], name: 'Recent', tasks },
    );
    expect(list[0].items).toEqual([{ type: 'file', path: 'D:\\c.note' }]);
    expect(r.items.map((i: Code) => i.path)).toEqual(['D:\\c.note']);
    expect(list[1].items[0]).toMatchObject({ type: 'task', title: 'New Window', program: 'D:\\app.exe' });
    r.opened('D:\\plan two.txt', 2);
    const other = jumpList(r, { minItems: 1, removedItems: [] }, { exe: 'x', own: ['.note'], name: 'Recent' });
    expect(other[0].items).toMatchObject([{ type: 'task', title: 'plan two.txt', args: '-- "D:\\plan two.txt"' }]);
  });

  it.skipIf(process.platform !== 'win32')('quotes so that a Windows program gets the same text', async () => {
    const { quoted } = await code(IDS.recent);
    const wanted = ['D:\\a b\\c.note', 'ends with \\', 'a "quote"', 'back\\"both', '', 'D:\\dir with space\\\\'];
    const out = spawnSync(
      process.execPath,
      ['-p', '"JSON.stringify(process.argv.slice(1))"', '--', ...wanted.map((w) => quoted(w))],
      { encoding: 'utf8', windowsVerbatimArguments: true, argv0: 'node' },
    );
    expect(JSON.parse(out.stdout)).toEqual(wanted);
  });

  it('tells a missing file from a drive that is away', async () => {
    const { onClick } = await code(IDS.recent);
    const there = new Set(['D:\\', 'D:\\a']);
    const no = (code: string) => Promise.reject(Object.assign(new Error(code), { code }));
    const tools = {
      root: (p: string) => p.slice(0, 3),
      stat: async (p: string) => (there.has(p) ? {} : no('ENOENT')),
    };
    const said = await Promise.all(['D:\\a', 'D:\\b', 'E:\\b'].map((p) => onClick(p, tools)));
    expect(said).toEqual(['open', 'missing', 'ask']);
    expect(await onClick('D:\\a', { ...tools, stat: () => no('EACCES') })).toBe('ask');
  });
});

describe('printing', () => {
  const margins = { top: 20, right: 15, bottom: 20, left: 25 };
  it('raises margins to what the printer reaches, and turns the paper', async () => {
    const { pageLayout, usualPaper } = await code(IDS.printing);
    const edge = { top: 4, right: 4, bottom: 4, left: 4 };
    const a4 = pageLayout({ paper: 'A4', landscape: false, margins: { ...margins, left: 2 } }, edge);
    expect(a4).toMatchObject({ width: 210, height: 297, area: { width: 191, height: 257 }, raised: ['left'] });
    const wide = pageLayout({ paper: 'Letter', landscape: true, margins });
    expect(wide).toMatchObject({ width: 279.4, height: 215.9, raised: [] });
    for (const bad of [
      { paper: 'A9', margins },
      { paper: 'A5', margins: { ...margins, left: 130 } },
      { paper: 'A4', margins: { top: 1 } },
    ])
      expect(() => pageLayout(bad)).toThrow(RangeError);
    expect([usualPaper('US'), usualPaper('DE')]).toEqual(['Letter', 'A4']);
  });

  it('gives the same page to the style sheet, the PDF and the printer', async () => {
    const { pageLayout, printCss, electronOptions } = await code(IDS.printing);
    const layout = pageLayout({ paper: 'A4', landscape: false, margins });
    const css = printCss(layout, { title: 'A "b" </style>\n\\', pageWord: 'Page ' });
    expect(css).toContain('size: 210mm 297mm');
    expect(css).toContain('margin: 20mm 15mm 20mm 25mm');
    expect(css).not.toContain('</style');
    expect(css.match(/content: "(.*)"; font/)?.[1]).not.toMatch(/"/);
    const { pdf, print } = electronOptions(layout, { copies: 2 });
    expect(pdf.preferCSSPageSize).toBe(true);
    expect(print.pageSize).toEqual({ width: 210_000, height: 297_000 });
    expect(print.margins.left).toBeCloseTo(94.49, 2);
    expect(print.silent).toBe(false);
  });
});

describe('spelling', () => {
  it('finds the dictionary for a language, and none for an unknown one', async () => {
    const { dictionaries } = await code(IDS.spelling);
    const known = ['de', 'de-DE', 'en-GB', 'en-US', 'pt-BR'];
    expect(dictionaries(['de_AT', 'en-us', 'pt', 'xx', 'de'], known)).toEqual(['de', 'en-US', 'pt-BR']);
  });

  it('makes a menu that fits what was clicked', async () => {
    const { textMenu } = await code(IDS.spelling);
    const run = { replace: vi.fn(), learn: vi.fn() };
    const words = { noIdea: 'No suggestions', learn: 'Add to dictionary' };
    const base = {
      isEditable: true,
      selectionText: '',
      editFlags: { canCut: false, canCopy: false, canPaste: true },
    };
    const make = (params: object, system = 'win32') => textMenu({ ...base, ...params }, { run, system, words });
    const menu = make({ misspelledWord: 'R&d', dictionarySuggestions: ['R&D', 'Rod'] });
    const labels = ['R&&D', 'Rod', 'Add to dictionary', 'separator', 'cut', 'copy', 'paste', 'selectAll'];
    expect(menu.map((m: Code) => m.label ?? m.role ?? m.type)).toEqual(labels);
    menu[0].click();
    menu[2].click();
    expect([run.replace.mock.calls, run.learn.mock.calls]).toEqual([[['R&D']], [['R&d']]]);
    expect(make({ isEditable: false })).toBeNull();
    const read = make({ isEditable: false, selectionText: 'x', misspelledWord: 'x' });
    expect(read.map((m: Code) => m.role)).toEqual(['copy']);
    const none = make({ misspelledWord: 'qqq', dictionarySuggestions: [] }, 'darwin');
    expect(none[0]).toEqual({ label: 'No suggestions', enabled: false });
    expect(none.some((m: Code) => m.role === 'services')).toBe(true);
  });

  it('never draws an old answer over new text', async () => {
    const { Underlines, notAWord } = await code(IDS.spelling);
    const answers: ((marks: unknown[]) => void)[] = [];
    const check = () => new Promise((done) => answers.push(done));
    const mark = (start: number, length: number) => ({ start, length });
    const u = new Underlines({ check, skip: notAWord });
    const first = u.set('p', '😀 smal tset');
    answers[0]!([mark(3, 4), mark(8, 4)]);
    await first;
    expect(u.of('p')).toHaveLength(2);
    expect(u.of('p', 12)).toEqual([mark(3, 4)]); // the cursor is still at the last word
    const second = u.set('p', '😀 smal test');
    expect(u.of('p')).toEqual([mark(3, 4)]); // the word before the change keeps its line
    const third = u.set('p', '😀 small test');
    answers[2]!([]);
    await third;
    answers[1]!([mark(3, 4)]);
    await second;
    expect(u.of('p')).toEqual([]);
    const fourth = u.set('q', 'getBounds NASA v2 smal');
    answers[3]!([mark(0, 9), mark(10, 4), mark(15, 2), mark(18, 4)]);
    await fourth;
    expect(u.of('q')).toEqual([mark(18, 4)]);
    const fifth = u.set('q', 'gone');
    u.remove('q');
    answers[4]!([mark(0, 4)]);
    await fifth;
    expect(u.of('q')).toEqual([]);
  });
});

describe('colour', () => {
  it('converts P3 as the CSS standard does', async () => {
    const { p3ToSrgb } = await code(IDS.colour);
    // The fractions of CSS Color 4, multiplied out.
    const toXyz = [
      [608311 / 1250200, 189793 / 714400, 198249 / 1000160],
      [35783 / 156275, 247089 / 357200, 198249 / 2500400],
      [0, 32229 / 714400, 5220557 / 5000800],
    ];
    const toSrgb = [
      [12831 / 3959, -329 / 214, -1974 / 3959],
      [-851781 / 878810, 1648619 / 878810, 36519 / 878810],
      [705 / 12673, -2585 / 12673, 705 / 667],
    ];
    const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const bend = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
    const curve = (v: number) => Math.sign(v) * bend(Math.abs(v));
    const times = (m: number[][], c: number[]) => m.map((r) => r.reduce((n, v, i) => n + v * c[i]!, 0));
    for (const c of [
      [1, 0, 0],
      [0, 1, 0],
      [0.2, 0.5, 0.9],
      [0.5, 0.5, 0.5],
      [0, 0, 0],
      [0.01, 0.02, 0.9],
    ]) {
      const want = times(toSrgb, times(toXyz, c.map(linear))).map(curve);
      p3ToSrgb(c).forEach((v: number, i: number) => expect(v).toBeCloseTo(want[i]!, 4));
    }
  });

  it('puts white at the white of the screen, and leaves the interface alone', async () => {
    const { screenOf, toScreen } = await code(IDS.colour);
    const hdr = screenOf({ hdr: true, white: 240, peak: 960 });
    expect([toScreen([1, 1, 1], hdr), hdr.headroom]).toEqual([[3, 3, 3], 4]);
    expect(toScreen([1, 1, 1], hdr, { system: 'mac' })).toEqual([1, 1, 1]);
    const sdr = screenOf({ hdr: false, white: 80, peak: 300 });
    for (const v of range(256)) expect(toScreen([v / 255, v / 255, v / 255], sdr)[0]).toBeCloseTo(v / 255, 10);
    expect(() => screenOf({ hdr: true, white: 0 })).toThrow(RangeError);
  });

  it('squeezes highlights into the screen, in order and with their hue', async () => {
    const { screenOf, toScreen, squeeze } = await code(IDS.colour);
    for (const headroom of [1, 2, 4]) {
      const curve = range(101).map((i) => squeeze(i / 10, headroom, 10));
      for (const i of range(100)) expect(curve[i + 1]!).toBeGreaterThan(curve[i]!);
      expect(curve[100]).toBeCloseTo(headroom, 9);
      expect(squeeze(headroom * 0.75, headroom, 10)).toBe(headroom * 0.75);
    }
    const sdr = screenOf({ hdr: false });
    const [r, g, b] = toScreen([8, 4, 2], sdr, { brightest: 10 });
    expect(r! / g!).toBeCloseTo(2, 9);
    expect(g! / b!).toBeCloseTo(2, 9);
    expect(r).toBeLessThanOrEqual(1);
    expect(toScreen([1.2, -0.1, 0], sdr, { brightest: 1 })).toEqual([1, 0, 0]);
  });

  it('draws for the screen that has most of the window', async () => {
    const { mainScreen } = await code(IDS.colour);
    const screens = [
      { id: 1, x: 0, y: 0, width: 1920, height: 1080 },
      { id: 2, x: 1920, y: 0, width: 2560, height: 1440 },
    ];
    expect(mainScreen({ x: 1500, y: 100, width: 1000, height: 600 }, screens).id).toBe(2);
    expect(mainScreen({ x: 1000, y: 100, width: 1000, height: 600 }, screens).id).toBe(1);
  });
});

describe('Wayland', () => {
  const win = (over = {}) => ({
    getNormalBounds: () => ({ x: 50, y: 60, width: 700, height: 500 }),
    isMaximized: () => false,
    isFullScreen: () => false,
    ...over,
  });
  const areas = [
    { x: 0, y: 0, width: 1600, height: 868 },
    { x: 1600, y: 0, width: 1280, height: 720 },
  ];

  it('knows on which of the two it runs', async () => {
    const { displayServer } = await code(IDS.wayland);
    const env = { XDG_SESSION_TYPE: 'wayland' };
    expect(displayServer({ flag: '', env })).toBe('wayland');
    expect(displayServer({ flag: 'x11', env })).toBe('x11');
    expect(displayServer({ flag: '', env: {} })).toBe('x11');
  });

  it('never writes down a place on Wayland, and always the normal size', async () => {
    const { windowState } = await code(IDS.wayland);
    expect(windowState(win({ isMaximized: () => true }), { name: 'main', server: 'wayland' })).toEqual({
      name: 'main',
      width: 700,
      height: 500,
      shape: 'maximized',
    });
    expect(windowState(win(), { name: 'main', server: 'x11' })).toMatchObject({ x: 50, y: 60, shape: 'normal' });
  });

  it('opens with a size that fits every screen, and a place only where it counts', async () => {
    const { openWith } = await code(IDS.wayland);
    const saved = { name: 'main', width: 1500, height: 800, shape: 'maximized', x: 1700, y: 10 };
    expect(openWith(saved, { server: 'wayland', areas })).toEqual({
      options: { width: 1280, height: 720, show: false },
      after: 'maximize',
    });
    const placed = openWith(saved, { server: 'x11', areas }).options;
    expect(placed).toMatchObject({ x: 1700, y: 10, width: 1280, height: 720 });
    // A place on a screen that is gone, and a damaged or missing file.
    expect(openWith({ ...saved, x: 5000 }, { server: 'x11', areas }).options).not.toHaveProperty('x');
    for (const broken of [undefined, null, {}, { width: Number.NaN, height: 3 }, { width: -5, height: 400 }])
      expect(openWith(broken, { server: 'x11', areas }).options).toEqual({ width: 1000, height: 700, show: false });
    const tiny = openWith({ width: 10, height: 10 }, { server: 'wayland', areas }).options;
    expect(tiny).toMatchObject({ width: 480, height: 320 });
  });

  it('opens the last used window last, and wants names that differ', async () => {
    const { openingOrder, desktopOffers } = await code(IDS.wayland);
    const order = openingOrder([{ name: 'main', usedAt: 9 }, { name: 'note:42', usedAt: 3 }, { name: 'note:7' }]);
    expect(order.map((w: Code) => w.name)).toEqual(['note:7', 'note:42', 'main']);
    expect(() => openingOrder([{ name: 'a' }, { name: 'a' }])).toThrow('same name');
    const weston = desktopOffers("interface: 'xdg_wm_base', version: 5");
    expect(weston).toEqual({ putsBack: false, activation: false, colour: false });
    expect(desktopOffers("interface: 'xdg_session_manager_v1', version: 1").putsBack).toBe(true);
  });
});

it.skipIf(!lab)('ran the example of every guide', () => {
  expect([...used].sort()).toEqual(Object.values(IDS).sort());
});

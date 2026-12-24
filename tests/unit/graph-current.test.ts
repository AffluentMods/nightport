// The graph in the app: ten working chats must not make a new one each turn, and none may be served that shows
// what it shouldn't, or misses what was asked for.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { graphChanged, invalidateGraph } from '../../electron/graph/build';
import { pageGraph, shownGraph, toolGraph } from '../../electron/graph/current';
import { lastLook } from '../../electron/graph/disk';
import { graphNodeTool, resolveNode } from '../../electron/graph/tools';
import { createMemoryService } from '../../electron/memory/service';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { rulePath } from '../../electron/vault/rules';

let dir: string;
let repo: string;
let db: DatabaseSync;
let store: Store;
let history: History;
let project: number;
let chat: number;
const putNote = (rel: string, text: string, at = Date.UTC(2026, 10, 20)) =>
  db
    .prepare(
      `INSERT INTO vault_files (path, kind, title, chat_id, url, mtime_ms, size, text) VALUES (?, 'library', ?, NULL, NULL, ?, ?, ?)
       ON CONFLICT (path) DO UPDATE SET mtime_ms = excluded.mtime_ms, size = excluded.size, text = excluded.text`,
    )
    .run(rel, rel, at, text.length, text);
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-current-'));
  repo = path.join(dir, 'repo');
  mkdirSync(path.join(repo, 'docs'), { recursive: true });
  mkdirSync(path.join(repo, 'assets'));
  writeFileSync(path.join(repo, 'README.md'), '# Demo\n\nWhat this project is about, in one line.\n');
  writeFileSync(path.join(repo, 'docs', 'design.md'), '# Design\n\nHow it is put together, in one line.\n');
  writeFileSync(path.join(repo, 'assets', 'logo.png'), 'png');
  db = openDatabase(path.join(dir, 'test.db'));
  store = new Store(db);
  history = new History(db);
  project = store.addProject(repo, 'Demo').id;
  chat = store.createChat(project, 'Work', 'claude').id;
  putNote('library/one.md', 'The first note, about #things.');
  vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 23, 12) });
});
afterEach(() => {
  vi.useRealTimers();
  if (db.isOpen) db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
let n = 0;
/** A turn that writes a file and ends, as main.ts sees it. */
const turn = (rel: string) => {
  history.addToolEvent({
    chatId: chat,
    provider: 'claude',
    toolUseId: `t${++n}`,
    tool: 'Write',
    input: { file_path: rel },
  });
  graphChanged(db);
};
const has = (g: { byId: ReadonlyMap<string, unknown> }, rel: string) => g.byId.has(`f:${project}:${rel}`);

describe('the graph in the app', () => {
  it('has the docs and the assets the first time, and one is made however many ask', async () => {
    const [a, b, c] = await Promise.all([pageGraph(db), toolGraph(db), pageGraph(db)]);
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(a.byId.has(`d:${project}:README.md`)).toBe(true);
    expect(a.byId.has(`d:${project}:docs/design.md`)).toBe(true);
    expect(has(a, 'assets/logo.png')).toBe(true);
  });

  it('serves the tools the last one for 30 seconds while chats work, then one with what they did', async () => {
    const first = await toolGraph(db);
    turn('src/new.ts');
    later(20_000);
    expect(await toolGraph(db)).toBe(first);
    later(10_001);
    expect(has(await toolGraph(db), 'src/new.ts')).toBe(true);
  });

  it('gives the page what happened until it asked, and the tools at once what I did myself', async () => {
    const first = await pageGraph(db);
    expect(await pageGraph(db)).toBe(first);
    turn('src/new.ts');
    expect(has(await pageGraph(db), 'src/new.ts')).toBe(true);
    store.renameChat(chat, 'Another name');
    invalidateGraph(db);
    expect((await toolGraph(db)).byId.get(`c:${chat}`)?.label).toBe('Another name');
  });

  it('gives the page one that was made while it waited for its turn', async () => {
    // A build that takes long: the page's next one has to wait then.
    const op = (name: string) => {
      for (const until = performance.now() + 20; name === 'graph:build' && performance.now() < until; );
      return () => undefined;
    };
    const first = await pageGraph(db, op);
    turn('src/new.ts');
    const page = pageGraph(db, op);
    later(1);
    invalidateGraph(db);
    const tools = await toolGraph(db, op);
    expect(tools).not.toBe(first);
    expect(await page).toBe(tools);
    expect(has(tools, 'src/new.ts')).toBe(true);
  });

  it('never serves one from before a folder was excluded, nor that text from an older one', async () => {
    putNote('Diary/today.md', 'Nobody else may read this.');
    const old = await toolGraph(db);
    expect(graphNodeTool(db, { id: 'n:Diary/today.md' }, old)).toContain('Nobody else');
    store.setSetting('vaultExcluded', ['Diary']);
    expect((await toolGraph(db)).byId.has('n:Diary/today.md')).toBe(false);
    expect((await shownGraph(db, () => true)).byId.has('n:Diary/today.md')).toBe(false);
    expect(graphNodeTool(db, { id: 'n:Diary/today.md' }, old)).not.toContain('Nobody else');
  });

  it('never serves a note or a doc a read rule covers, from the moment it is there', async () => {
    const doc = `d:${project}:docs/design.md`;
    const both = async () => {
      const g = await toolGraph(db);
      return [g.byId.has('n:library/one.md'), g.byId.has(doc), g.body.has(doc), g.byId.has(`d:${project}:README.md`)];
    };
    expect(await both()).toEqual([true, true, true, true]);
    store.setSetting('denyRules', ['Read(**/one.md)', `Read(${rulePath(path.join(repo, 'docs'))}/**)`]);
    expect(await both()).toEqual([false, false, false, true]);
    expect((await shownGraph(db, () => true)).byId.has(doc)).toBe(false);
    store.setSetting('denyRules', []);
    expect(await both()).toEqual([true, true, true, true]);
  });

  it('knows a doc by where it really is, when the docs folder is a link', async () => {
    const real = path.join(dir, 'elsewhere');
    renameSync(path.join(repo, 'docs'), real);
    symlinkSync(real, path.join(repo, 'docs'), 'junction');
    store.setSetting('denyRules', [`Read(${rulePath(realpathSync.native(real))}/**)`]);
    const g = await toolGraph(db);
    expect([g.byId.has(`d:${project}:docs/design.md`), g.byId.has(`d:${project}:README.md`)]).toEqual([false, true]);
  });

  it('answers a click from the graph the page shows, and makes a new one only for what is not in there', async () => {
    const shown = await pageGraph(db);
    turn('src/new.ts');
    later(59_000);
    const click = (id: string) => shownGraph(db, (g) => resolveNode(g, id) !== null);
    expect(await click(`c:${chat}`)).toBe(shown);
    expect(has(await click(`f:${project}:src/new.ts`), 'src/new.ts')).toBe(true);
    // I took something away: a click never gets the graph from before that.
    const last = await click(`c:${chat}`);
    invalidateGraph(db);
    expect(await click(`c:${chat}`)).not.toBe(last);
    // A chat rewrites a doc in a long turn, with the page open beside it: after a minute a click has its new text.
    const doc = `d:${project}:docs/design.md`;
    writeFileSync(path.join(repo, 'docs', 'design.md'), '# Design\n\nIt is put together another way by now.\n');
    later(60_000);
    expect(graphNodeTool(db, { id: doc }, await click(doc))).toContain('another way by now');
  });

  it('misses nothing that changed while one was being made', async () => {
    const write = (name: string) =>
      writeFileSync(path.join(repo, 'docs', name), `# ${name}\n\nWritten while a graph was being made.\n`);
    let during: ReturnType<typeof pageGraph> | undefined;
    // The folders were looked at by then, and the graph isn't made yet.
    const op = (name: string) => {
      if (name === 'graph:build' && !during) {
        write('late.md');
        turn('docs/late.md');
        during = pageGraph(db);
      }
      return () => undefined;
    };
    const first = await pageGraph(db, op);
    expect(first.byId.has(`d:${project}:docs/late.md`)).toBe(false);
    // Whoever asked after the change gets one with it, and so does everybody from then on.
    expect((await during!).byId.has(`d:${project}:docs/late.md`)).toBe(true);
    expect((await pageGraph(db)).byId.has(`d:${project}:docs/late.md`)).toBe(true);

    // The same when nobody asked in between, and for what I did myself.
    for (const [name, change] of [
      ['later.md', () => turn('docs/later.md')],
      ['mine.md', () => invalidateGraph(db)],
    ] as const) {
      invalidateGraph(db);
      let done = false;
      await pageGraph(db, (op) => {
        if (op === 'graph:build' && !done) {
          done = true;
          write(name);
          change();
        }
        return () => undefined;
      });
      expect((await pageGraph(db)).byId.has(`d:${project}:docs/${name}`), name).toBe(true);
    }
  });

  it('takes a note that went while it was being read as an empty one', async () => {
    putNote('library/two.md', 'The second note, about #more.');
    const real = db.prepare.bind(db);
    vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      const s = real(sql);
      // Another process took it away right after it was listed.
      if (sql === 'SELECT text FROM vault_files WHERE id = ?') s.get = (() => undefined) as typeof s.get;
      return s;
    });
    const g = await toolGraph(db);
    expect(g.byId.has('n:library/two.md')).toBe(true);
    vi.mocked(db.prepare).mockRestore();
    invalidateGraph(db);
    expect((await toolGraph(db)).byId.has('t:more')).toBe(true);
  });

  it('reads a doc or a note again only when it changed, and gives the text as it is now', async () => {
    const texts: string[] = [];
    const real = db.prepare.bind(db);
    vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (/\btext\b/.test(sql) && sql.includes('vault_files')) texts.push(sql);
      return real(sql);
    });
    await pageGraph(db);
    expect(texts).toHaveLength(1);
    const readme = lastLook(repo)!.docs[0];
    invalidateGraph(db);
    later(60_000);
    await pageGraph(db);
    expect(texts).toHaveLength(1);
    expect(lastLook(repo)!.docs[0]).toBe(readme);
    vi.mocked(db.prepare).mockRestore();

    writeFileSync(path.join(repo, 'README.md'), '# Demo\n\nIt is about something else entirely now.\n');
    const old = await toolGraph(db);
    putNote('library/one.md', 'The first note, about #others by now.', Date.UTC(2026, 10, 21));
    expect(graphNodeTool(db, { id: 'n:library/one.md' }, old)).toContain('#others by now');
    later(60_000);
    const g = await toolGraph(db);
    expect(g.byId.get(`d:${project}:README.md`)?.gist).toBe('It is about something else entirely now.');
    expect(graphNodeTool(db, { id: `d:${project}:README.md` }, g)).toContain('something else entirely');
    expect(g.byId.has('t:others')).toBe(true);
    expect(g.byId.has('t:things')).toBe(false);
  });

  it('names its work for the log, and leaves nobody hanging when the database closes under it', async () => {
    const ops = new Set<string>();
    const op = (name: string) => {
      ops.add(name);
      return () => undefined;
    };
    const memory = createMemoryService({ db, dbFile: path.join(dir, 'test.db'), script: '', dataDir: dir, op });
    expect(await memory.graph('graph_map', {})).toContain('Nightport knowledge graph');
    expect(await memory.graph('graph_find', {})).toBe('Error: query must be a string');
    expect([...ops]).toEqual(expect.arrayContaining(['graph:read', 'graph:docs', 'graph:build', 'tool:graph_map']));
    invalidateGraph(db);
    const asked = memory.graph('graph_map', {});
    db.close();
    await expect(asked).rejects.toThrow();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { bundledMigrations, openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { getVoice, setVoice, voiceConnection } from '../../electron/voice/settings';
import { savedWindowBounds } from '../../electron/settings';
import { placeWindow } from '../../electron/window-bounds';
import { insertDictation } from '../../src/components/dictationText';
import type { Connection } from '../../electron/shared/profiles';

// What the desktop polish must not lose for someone who updates: how they dictate, where their window
// was, and what they had written but not sent. The old data is written as the old builds stored it (raw
// rows and keys, on disk), not through today's code, so a change of format shows here.
// The same in the real window: tests/e2e/desktop-polish.spec.ts.

/** The last migration of 1.4.0; everything after it runs when that person updates. */
const RELEASE_1_4_0 = 49;

let dir: string;
const file = () => path.join(dir, 'switchboard.db');
let open: DatabaseSync[] = [];

const track = (db: DatabaseSync) => {
  open.push(db);
  return db;
};
const closeAll = () => {
  for (const db of open) db.close();
  open = [];
};

/** A database as an older build left it, holding these settings. */
function oldDatabase(settings: Record<string, unknown>, upTo = RELEASE_1_4_0): void {
  const db = openDatabase(
    file(),
    bundledMigrations().filter((m) => m.version <= upTo),
  );
  const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(settings)) put.run(key, JSON.stringify(value));
  db.close();
}

const update = () => new Store(track(openDatabase(file())));

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'np-polish-'));
});
afterEach(() => {
  closeAll();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe('updating with dictation set up', () => {
  const OLD = {
    connectionId: '6f1c1f0e-8a52-4d57-9a53-2f6f2f0f7a11',
    model: 'whisper-large-v3',
    words: 'Harbor Game\nLanternfish',
  };
  const conn = (id: string, kind: Connection['kind'], hasKey: boolean, baseUrl: string | null = null): Connection => ({
    id,
    kind,
    label: id,
    baseUrl,
    hasKey,
    check: null,
    createdAt: 0,
  });

  it('keeps the connection, the model and the words, now and after another start', () => {
    oldDatabase({ voice: OLD });
    expect(getVoice(update())).toMatchObject(OLD);
    closeAll();
    expect(getVoice(update())).toMatchObject(OLD);
  });

  it('saving one of them afterwards leaves the others', () => {
    oldDatabase({ voice: OLD });
    const store = update();
    setVoice(store, { ...getVoice(store), words: 'Harbor Game' });
    closeAll();
    expect(getVoice(update())).toMatchObject({ ...OLD, words: 'Harbor Game' });
  });

  it('still sends to the server that was picked, not to another one that could', () => {
    oldDatabase({ voice: OLD });
    const connections = [
      conn('cloud', 'openai', true),
      conn(OLD.connectionId, 'openai-compatible', false, 'http://127.0.0.1:8000/v1'),
    ];
    expect(voiceConnection(getVoice(update()).connectionId, connections)?.id).toBe(OLD.connectionId);
  });

  it('a part that is missing or damaged falls back alone; the rest stays', () => {
    oldDatabase({ voice: { model: 7, words: 'Lanternfish' } });
    const v = getVoice(update());
    expect(v).toMatchObject({ connectionId: null, words: 'Lanternfish' });
    expect(v.model).toEqual(expect.any(String));
    expect(v.model).not.toBe('');
  });

  it('leaves a copy of the old data beside it, with the old choice in it', () => {
    oldDatabase({ voice: OLD });
    update();
    const copies = readdirSync(path.join(dir, 'backups'));
    expect(copies).toHaveLength(1);
    const copy = track(new DatabaseSync(path.join(dir, 'backups', copies[0]!), { readOnly: true }));
    const row = copy.prepare("SELECT value FROM settings WHERE key = 'voice'").get() as { value: string };
    expect(JSON.parse(row.value)).toEqual(OLD);
  });
});

describe('updating with a window that was placed', () => {
  const SIZES = { initial: { width: 1280, height: 820 }, min: { width: 900, height: 600 } };
  const main = { workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  const left = { workArea: { x: -2560, y: -200, width: 2560, height: 1400 } };
  const saved = { x: -2300, y: -60, width: 1500, height: 900, maximized: true };

  it('comes back on the second screen, maximized, with the size it had before', () => {
    oldDatabase({ windowBounds: saved });
    const p = placeWindow(savedWindowBounds(update()), [main, left], main, SIZES);
    expect(p).toEqual({ bounds: { x: -2300, y: -60, width: 1500, height: 900 }, maximized: true, how: 'saved' });
  });

  it('opens on the screen that is left when that one is unplugged', () => {
    oldDatabase({ windowBounds: saved });
    const { bounds, how, maximized } = placeWindow(savedWindowBounds(update()), [main], main, SIZES);
    expect({ how, maximized }).toEqual({ how: 'recentred', maximized: true });
    expect(bounds).toEqual({ x: 210, y: 70, width: 1500, height: 900 });
  });

  it('bounds from before it kept "maximized", and damaged ones, still open a window', () => {
    oldDatabase({ windowBounds: { x: 40, y: 30, width: 1100, height: 700 } });
    expect(savedWindowBounds(update())).toEqual({ x: 40, y: 30, width: 1100, height: 700, maximized: false });
    for (const bad of [
      null,
      'left',
      {},
      { x: 0, y: 0, width: '1100', height: 700 },
      { x: 0, y: 0, width: 5, height: 5 },
    ]) {
      const store = update();
      store.setSetting('windowBounds', bad);
      expect(placeWindow(savedWindowBounds(store), [main], main, SIZES).how, JSON.stringify(bad)).toBe('initial');
    }
  });
});

describe('what I had written and not sent', () => {
  /** This PC's storage for the page: outlives a restart, as `load()` below plays one. */
  let disk: Map<string, string>;
  type Drafts = typeof import('../../src/components/useDraft');
  /** The page started again: the module's own memory is empty, the storage is what it was. */
  const load = async (): Promise<Drafts> => {
    vi.resetModules();
    return import('../../src/components/useDraft');
  };
  /** The box of one key, as a component gets it: its text and its setter. */
  const box = (d: Drafts, key: string): [string, (text: string) => void] => {
    let got: [string, (text: string) => void] | null = null;
    renderToStaticMarkup(
      createElement(() => {
        got = d.useDraft(key);
        return null;
      }),
    );
    return got!;
  };

  beforeEach(() => {
    disk = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => disk.get(k) ?? null,
      setItem: (k: string, v: string) => void disk.set(k, v),
      removeItem: (k: string) => void disk.delete(k),
    });
    vi.useFakeTimers();
  });

  it('is found under the name the old build kept it by', async () => {
    disk.set('nightport:draft:41', 'Half a thought\n\nand a second line');
    disk.set('nightport:draft:home', 'Not a chat yet');
    const d = await load();
    expect(d.chatDraftKey(41)).toBe('nightport:draft:41');
    expect(box(d, d.chatDraftKey(41))[0]).toBe('Half a thought\n\nand a second line');
    expect(box(d, 'nightport:draft:home')[0]).toBe('Not a chat yet');
    expect(d.hasStoredDraft(d.chatDraftKey(41))).toBe(true);
    expect(d.hasStoredDraft(d.chatDraftKey(42))).toBe(false);
  });

  it('typed words are there after a restart, each chat with its own', async () => {
    let d = await load();
    box(d, d.chatDraftKey(1))[1]('for the first');
    box(d, d.chatDraftKey(2))[1]('for the second');
    await vi.advanceTimersByTimeAsync(1000);
    d = await load();
    expect(box(d, d.chatDraftKey(1))[0]).toBe('for the first');
    expect(box(d, d.chatDraftKey(2))[0]).toBe('for the second');
  });

  it('words typed right before closing are kept too, and an emptied box stays empty', async () => {
    let d = await load();
    disk.set(d.chatDraftKey(2), 'old');
    box(d, d.chatDraftKey(1))[1]('last words');
    box(d, d.chatDraftKey(2))[1]('');
    // No time passes: this is what the page does as it goes (beforeunload, pagehide).
    d.flushDraft();
    d = await load();
    expect(box(d, d.chatDraftKey(1))[0]).toBe('last words');
    expect(box(d, d.chatDraftKey(2))[0]).toBe('');
  });

  it('a key typed into a box never reaches the disk, not even over an earlier draft', async () => {
    const d = await load();
    const key = d.chatDraftKey(1);
    const [, type] = box(d, key);
    type('the key is');
    await vi.advanceTimersByTimeAsync(1000);
    type(`the key is ${'sk-ant-'}${'1234567890'.repeat(3)}`);
    await vi.advanceTimersByTimeAsync(1000);
    expect([...disk.values()].join()).not.toContain('sk-ant-');
    expect(box(d, key)[0]).toContain('sk-ant-');
  });

  it('dictated words join the draft, and an ending line break is not left to act as Enter', () => {
    expect(insertDictation('Look at the map', 15, 'and send it.\r\n')).toEqual({
      text: 'Look at the map and send it.',
      caret: 28,
    });
  });
});

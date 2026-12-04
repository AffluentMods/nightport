import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { FOLDER_COLORS, folderColorOf } from '../../electron/shared/types';
import { buildGraph } from '../../electron/graph/build';

let db: DatabaseSync;
let store: Store;

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
});
afterEach(() => db.close());

describe('folder colors', () => {
  it('a new folder gets a color from the palette; I can pick my own, or roll a new one', () => {
    const f = store.createFolder('Side projects');
    expect(FOLDER_COLORS).toContain(f.color);
    expect(store.setFolderColor(f.id, '#12AB34').color).toBe('#12ab34');
    expect(store.listFolders()[0]!.color).toBe('#12ab34');
    const rolled = store.setFolderColor(f.id, null);
    expect(FOLDER_COLORS).toContain(rolled.color);
    for (let i = 0; i < 20; i++) {
      const before = store.listFolders()[0]!.color;
      expect(store.setFolderColor(f.id, null).color).not.toBe(before);
    }
  });

  it('the database refuses anything that is not #rrggbb', () => {
    const f = store.createFolder('X');
    expect(() => db.prepare('UPDATE project_folders SET color = ? WHERE id = ?').run('red', f.id)).toThrow();
  });

  it('falls back to the palette for an old or bad value', () => {
    expect(folderColorOf(3, null)).toBe(FOLDER_COLORS[3]);
    expect(folderColorOf(13, 'nope')).toBe(FOLDER_COLORS[3]);
    expect(folderColorOf(1, '#abcdef')).toBe('#abcdef');
  });

  it("reaches the graph: the folder's node and its chats carry the color", () => {
    const p = store.addProject('C:\code\alpha', 'alpha');
    const f = store.createFolder('Lobe');
    store.setFolderColor(f.id, '#ff0000');
    const c = store.createChat(p.id, 'Filed chat', 'claude');
    db.prepare('UPDATE chats SET list_folder_id = ? WHERE id = ?').run(f.id, c.id);
    const g = buildGraph(db, { docs: false });
    expect(g.byId.get(`fo:${f.id}`)?.color).toBe('#ff0000');
    expect(g.byId.get(`c:${c.id}`)).toMatchObject({ folder: f.id, color: '#ff0000' });
  });
});

describe('my order for the chats in a folder', () => {
  it('a chat dragged before another stays there; a new one shows first; out of the folder, no place', () => {
    const p = store.addProject('C:\code\alpha', 'alpha');
    const f = store.createFolder('Order');
    const [a, b, c] = ['A', 'B', 'C'].map((t) => store.createChat(p.id, t, 'claude'));
    for (const x of [a!, b!, c!]) store.placeChat(x.id, f.id, null);
    const names = () => store.listChatsInListFolder(f.id).map((x) => x.title);
    expect(names()).toEqual(['A', 'B', 'C']);
    store.placeChat(c!.id, f.id, a!.id);
    expect(names()).toEqual(['C', 'A', 'B']);
    // Moving within the folder never takes it out.
    store.placeChat(a!.id, f.id, null);
    expect(names()).toEqual(['C', 'B', 'A']);
    // Filed some other way, it has no place yet and shows first.
    const d = store.createChat(p.id, 'D', 'claude');
    store.setChatListFolder(d.id, f.id);
    expect(names()).toEqual(['D', 'C', 'B', 'A']);
    store.placeChat(b!.id, null, null);
    expect(store.getChat(b!.id)).toMatchObject({ listFolderId: null, listOrd: null });
    expect(names()).toEqual(['D', 'C', 'A']);
  });
});

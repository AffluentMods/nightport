import { describe, expect, it } from 'vitest';
import type { Chat, Project, ProjectFolder } from '../../electron/shared/types';
import { filterProjectRows, movedBefore, projectRows, rowsOfHuddle, studioLead } from '../../src/project-rows';
import { parseIds } from '../../src/sidebar-view';

// The sidebar's list of projects: one row each, what it is called, who leads it, and where it stands.

const project = (id: number, name: string, over: Partial<Project> = {}) => ({ id, name, ...over }) as Project;
const folder = (id: number, name: string) => ({ id, name, collapsed: false }) as ProjectFolder;
const chat = (id: number, projectId: number, over: Partial<Chat> = {}) =>
  ({
    id,
    projectId,
    title: `Chat ${id}`,
    provider: 'claude',
    helperOf: null,
    listFolderId: null,
    listOrd: null,
    groupId: null,
    createdAt: '2026-12-01T00:00:00Z',
    activeAt: `2026-12-${String(id % 28 || 1).padStart(2, '0')}T00:00:00Z`,
    ...over,
  }) as Chat;

const PROJECTS = [
  project(1, 'moor-game'),
  project(2, 'harbor'),
  project(3, 'Chats', { general: true }),
  project(4, 'x'),
];
const FOLDERS = [folder(10, 'Harbor app'), folder(11, 'Moor'), folder(12, 'Mixed')];

const rows = (chats: Record<number, Chat[]>, over: Partial<Parameters<typeof projectRows>[0]> = {}) =>
  projectRows({
    projects: PROJECTS,
    folders: FOLDERS,
    chats,
    teams: [],
    pinnedFolders: new Set(),
    order: [],
    ...over,
  });

describe('where a huddle stands', () => {
  // Two projects share the folder "Mixed", and nothing else is in it.
  const both = rows({
    1: [chat(1, 1, { listFolderId: 12 }), chat(2, 1, { listFolderId: 12 })],
    2: [chat(3, 2, { listFolderId: 12 })],
    4: [chat(5, 4)],
  });
  const under = (h: { folderId: number; chatId: number | null; members?: number[] }, away = [12]) =>
    rowsOfHuddle(h, both, new Set(away))
      .map((r) => r.project.id)
      .sort();

  it('is under the projects of the chats taking part, not of whoever else is in the folder', () => {
    expect(under({ folderId: 12, chatId: null, members: [3, 90] })).toEqual([2]);
    expect(under({ folderId: 12, chatId: null, members: [1, 3] })).toEqual([1, 2]);
    expect(under({ folderId: 0, chatId: 5, members: [5, 91, 92] })).toEqual([4]);
    expect(under({ folderId: 12, chatId: 3, members: [3, 91] })).toEqual([2]);
  });

  it('never goes out of sight when its chats are gone, as long as its folder has any', () => {
    expect(under({ folderId: 12, chatId: null, members: [90] })).toEqual([1, 2]);
    expect(under({ folderId: 12, chatId: null })).toEqual([1, 2]);
    // The folder is in the list itself: there it is.
    expect(under({ folderId: 12, chatId: null, members: [90] }, [])).toEqual([]);
  });
});

describe('the rows', () => {
  it('are one for each project with chats; "Chats" is no project', () => {
    const r = rows({ 1: [chat(1, 1), chat(2, 1)], 2: [chat(3, 2)], 3: [chat(4, 3)] });
    expect(r.map((x) => x.project.id)).toEqual([1, 2]);
    // Two and nobody named: no lead. The only chat of the other leads it.
    expect(r.map((x) => x.lead?.id ?? null)).toEqual([null, 3]);
  });

  it('are called what I call the folder their chats are in, when it is only theirs', () => {
    const of = (list: Chat[], more: Record<number, Chat[]> = {}) => rows({ 1: list, ...more })[0]!;
    const one = of([chat(1, 1, { listFolderId: 11 }), chat(2, 1)]);
    expect([one.name, one.named?.id]).toEqual(['Moor', 11]);
    // In two folders of mine: its own name.
    const two = of([chat(1, 1, { listFolderId: 11 }), chat(2, 1, { listFolderId: 10 })]);
    expect([two.name, two.named, two.folders.map((f) => f.id)]).toEqual(['moor-game', null, [10, 11]]);
    // In a folder that also holds another project's chat, whichever came first.
    for (const id of [1, 2]) {
      const shared = rows({ 1: [chat(1, 1, { listFolderId: 12 })], 2: [chat(2, 2, { listFolderId: 12 })] });
      expect(shared.find((x) => x.project.id === id)!.named).toBeNull();
    }
    expect(of([chat(1, 1)]).name).toBe('moor-game');
  });

  it('keeps a shared folder mixed when the last project has multiple chats', () => {
    const shared = rows(
      {
        1: [chat(1, 1, { listFolderId: 12 })],
        2: [chat(2, 2, { listFolderId: 12 }), chat(3, 2, { listFolderId: 12 })],
      },
      { pinnedFolders: new Set([12]) },
    );
    expect(shared.map((r) => [r.name, r.pinned])).toEqual([
      ['moor-game', false],
      ['harbor', false],
    ]);
  });

  it('list the lead first, then the chats as I ordered them, then the latest', () => {
    const [r] = rows(
      {
        1: [
          chat(1, 1, { listFolderId: 11, listOrd: 2 }),
          chat(2, 1, { listFolderId: 11, listOrd: 1 }),
          chat(3, 1),
          chat(9, 1),
          chat(4, 1, { listFolderId: 11, listOrd: 3 }),
        ],
      },
      { teams: [{ projectId: 1, leadChatId: 4 }] },
    );
    expect(r!.chats.map((c) => c.id)).toEqual([4, 2, 1, 9, 3]);
  });

  it('stand as my folders do, with the pinned ones first', () => {
    const chats = {
      1: [chat(1, 1, { listFolderId: 11 })],
      2: [chat(2, 2, { listFolderId: 10 })],
      4: [chat(3, 4)],
    };
    const order = (o: Partial<Parameters<typeof projectRows>[0]> = {}) => rows(chats, o).map((r) => r.project.id);
    expect(order()).toEqual([2, 1, 4]);
    // Pinned as the folder it was, or as a project (the phone's pin).
    expect(order({ pinnedFolders: new Set([11]) })).toEqual([1, 2, 4]);
    const pinned = PROJECTS.map((p) => (p.id === 4 ? { ...p, pinned: true } : p));
    expect(order({ projects: pinned })).toEqual([4, 2, 1]);
  });

  it('keep the order I drag them into; one that came later is on top', () => {
    const chats = { 1: [chat(1, 1)], 2: [chat(2, 2)], 4: [chat(3, 4)] };
    expect(rows(chats, { order: [4, 2, 1] }).map((r) => r.project.id)).toEqual([4, 2, 1]);
    expect(rows(chats, { order: [4, 1] }).map((r) => r.project.id)).toEqual([2, 4, 1]);
  });

  it("know the lead a workspace's setup made", () => {
    expect(studioLead(undefined)).toBeNull();
    const members = [
      { roleId: 'gameplay', chatId: 1 },
      { roleId: 'studio-lead', chatId: 2 },
    ] as never;
    expect(studioLead({ members })).toBe(2);
    expect(rows({ 1: [chat(1, 1), chat(2, 1)] }, { statuses: { 1: { members } } })[0]!.lead?.id).toBe(2);
  });
});

describe('the filter on them', () => {
  const all = rows({
    1: [chat(1, 1, { title: 'Boat physics', listFolderId: 11 }), chat(2, 1, { title: 'Fog', listFolderId: 11 })],
    2: [chat(3, 2, { title: 'Boat list' }), chat(4, 2, { title: 'Login', teamRoleName: 'Reviewer' })],
  });
  const find = (q: string, keep: (c: Chat) => boolean = () => true) =>
    filterProjectRows(q, all, keep).map((x) => [x.row.project.id, x.shown.map((c) => c.id).sort()]);

  it('keeps every chat of a project it names, by either name', () => {
    expect(find('moor')).toEqual([[1, [1, 2]]]);
    expect(find('moor-game')).toEqual([[1, [1, 2]]]);
    expect(find('')).toHaveLength(2);
  });

  it('else keeps the chats it names, by title or by their job', () => {
    expect(find('boat').sort()).toEqual([
      [1, [1]],
      [2, [3]],
    ]);
    expect(find('reviewer')).toEqual([[2, [4]]]);
    expect(find('nothing here')).toEqual([]);
  });

  it('goes with what else is chosen, and drops a project with nothing left', () => {
    expect(find('', (c) => c.id === 4)).toEqual([[2, [4]]]);
    expect(find('moor', (c) => c.id === 4)).toEqual([]);
  });
});

describe('what is kept on this computer', () => {
  it('moves one before another, or last', () => {
    expect(movedBefore([1, 2, 3], 3, 1)).toEqual([3, 1, 2]);
    expect(movedBefore([1, 2, 3], 1, 3)).toEqual([2, 1, 3]);
    expect(movedBefore([1, 2, 3], 1, null)).toEqual([2, 3, 1]);
    expect(movedBefore([1, 2, 3], 2, 2)).toEqual([1, 2, 3]);
    expect(movedBefore([1, 2], 9, 2)).toEqual([1, 9, 2]);
  });

  it('reads ids, and nothing else that got in there', () => {
    expect(parseIds('[3,1,3,"2",0,-1,1.5,null]')).toEqual([3, 1]);
    for (const bad of [null, '', '{', '{"a":1}', '7']) expect(parseIds(bad)).toEqual([]);
  });
});

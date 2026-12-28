import { describe, expect, it } from 'vitest';
import type { Chat, ProjectFolder } from '../../electron/shared/types';
import { filterSidebar } from '../../src/sidebar-filter';

const chat = (id: number, title: string) => ({ id, title }) as Chat;
const folder = (id: number, name: string, collapsed = false) => ({ id, name, collapsed }) as ProjectFolder;

const folders = [
  { folder: folder(1, 'Skylark', true), inside: [chat(1, 'Offline cache'), chat(2, 'Release notes')] },
  { folder: folder(2, 'Harbor Game'), inside: [chat(3, 'Boat physics')] },
  { folder: folder(3, 'Empty Lark'), inside: [] },
];
const loose = [chat(4, 'Trip ideas'), chat(5, 'Notes on tea')];

describe('the sidebar filter', () => {
  it('leaves the lists alone while nothing is typed', () => {
    expect(filterSidebar('  ', folders, loose)).toEqual({ folders, loose });
  });

  it('keeps every chat of a folder whose name matches, and shows it open', () => {
    const r = filterSidebar('sky', folders, loose);
    expect(r.folders.map((f) => f.folder.name)).toEqual(['Skylark']);
    expect(r.folders[0]!.inside).toHaveLength(2);
    expect(r.folders[0]!.folder.collapsed).toBe(false);
    expect(folders[0]!.folder.collapsed).toBe(true);
    expect(r.loose).toEqual([]);
  });

  it('keeps only the chats that match in other folders and outside them', () => {
    const r = filterSidebar('notes', folders, loose);
    expect(r.folders.map((f) => f.inside.map((c) => c.id))).toEqual([[2]]);
    expect(r.loose.map((c) => c.id)).toEqual([5]);
  });

  it('wants every word, in any order and case', () => {
    expect(filterSidebar('CACHE off', folders, loose).folders[0]!.inside.map((c) => c.id)).toEqual([1]);
    expect(filterSidebar('cache boat', folders, loose)).toEqual({ folders: [], loose: [] });
  });

  it('finds a folder that has no chats yet', () => {
    expect(filterSidebar('empty', folders, loose).folders.map((f) => f.folder.id)).toEqual([3]);
  });
});

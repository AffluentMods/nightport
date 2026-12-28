import { expect, it } from 'vitest';
import type { HuddleSummary } from '../../electron/shared/types';
import { huddlesOf, projectOfHuddle, topicLine } from '../../src/components/project-waiting';

const huddle = (id: number, folderId: number, chatId: number | null): HuddleSummary => ({
  id,
  folderId,
  chatId,
  topic: `Huddle ${id}`,
  status: 'agreed',
  paused: false,
  startedAt: 0,
  round: 2,
  ready: true,
});

it("a huddle's topic is one line with one end to it, however it was written", () => {
  expect(topicLine('Agree on the offline caching plan.')).toBe('Agree on the offline caching plan.');
  expect(topicLine('Which map\n  first?')).toBe('Which map first?');
  expect(topicLine(' Which map first ')).toBe('Which map first.');
  expect(topicLine('word '.repeat(40))).toHaveLength(80);
  expect(topicLine('word '.repeat(40))).toMatch(/word…$/);
});

it("a project's huddles are those on its chats and in its chats' folders, and no other project's", () => {
  const chats = [
    { id: 1, listFolderId: null },
    { id: 2, listFolderId: 7 },
  ];
  const list = [huddle(10, 0, 1), huddle(11, 0, 99), huddle(12, 7, null), huddle(13, 8, null)];
  expect(huddlesOf(list, chats).map((h) => h.id)).toEqual([10, 12]);
  // Folder 0 means "no folder": a chat outside every folder doesn't make it this project's.
  expect(huddlesOf([huddle(14, 0, null)], chats)).toEqual([]);
});

it('a huddle is in the project of its chat, or of the chats in its folder', () => {
  const chats = { 4: [{ id: 1, listFolderId: null }], 5: [{ id: 2, listFolderId: 7 }] };
  expect(projectOfHuddle({ folderId: 0, chatId: 1 }, chats)).toBe(4);
  expect(projectOfHuddle({ folderId: 7, chatId: null }, chats)).toBe(5);
  expect(projectOfHuddle({ folderId: 8, chatId: null }, chats)).toBeNull();
});

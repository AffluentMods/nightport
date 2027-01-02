import { describe, expect, it } from 'vitest';
import type { ChatCandidate } from '../../electron/shared/chat-resolver';
import { pickChats, sharedTitles, type PickFrom } from '../../src/chatPick';

const chat = (chatId: number, title: string, more: Partial<ChatCandidate> = {}): ChatCandidate => ({
  chatId,
  projectId: 1,
  title,
  provider: 'claude',
  model: null,
  profileId: null,
  listFolderId: null,
  folderLabel: 'keep',
  projectName: 'keep',
  lastAt: chatId * 1000,
  ...more,
});
const from: PickFrom = { chatId: 1, folderId: 7, projectId: 1 };
const near = { listFolderId: 7, folderLabel: 'Lantern Keep' };
const ids = (query: string, chats: ChatCandidate[], at = from) =>
  pickChats(query, at, chats).map((g) => [g.kind, ...g.chats.map((c) => c.chatId)]);

describe('the chats "Send to another chat" lists', () => {
  it("puts this folder's chats first, each part latest first, without this chat and helpers", () => {
    const chats = [
      chat(1, 'This one', near),
      chat(2, 'Old far'),
      chat(3, 'Near', near),
      chat(4, 'Nearer in time', near),
      chat(5, 'New far'),
      chat(6, 'A helper', { helper: true }),
    ];
    expect(ids('', chats)).toEqual([
      ['here', 4, 3],
      ['others', 5, 2],
    ]);
  });

  it('goes by the project for a chat in no folder', () => {
    const chats = [chat(2, 'Same project'), chat(3, 'Another', { projectId: 2 })];
    expect(ids('', chats, { chatId: 1, folderId: null, projectId: 1 })).toEqual([
      ['here', 2],
      ['others', 3],
    ]);
  });

  it('puts paused chats last in their part: they only keep what they get', () => {
    const chats = [chat(2, 'A', near), chat(3, 'B', { ...near, paused: true }), chat(4, 'C')];
    expect(ids('', chats)).toEqual([
      ['here', 2, 3],
      ['others', 4],
    ]);
  });

  it('finds ChatGPT by its name and by the one it had', () => {
    const chats = [chat(2, 'Login page', { provider: 'codex' }), chat(3, 'Forecast')];
    for (const words of ['chatgpt', 'Codex']) expect(ids(words, chats)).toEqual([['found', 2]]);
  });

  it('lists every chat, not only the last few', () => {
    const many = Array.from({ length: 80 }, (_, i) => chat(i + 2, `Chat number ${i}`));
    expect(pickChats('', from, many).flatMap((g) => g.chats)).toHaveLength(80);
  });

  it('finds by name first: the whole name, its start, inside it, then folder, model and number', () => {
    const chats = [
      chat(2, 'The fog plan'),
      chat(3, 'fog'),
      chat(4, 'Fog gate'),
      chat(5, 'Doors', { folderLabel: 'Fog valley' }),
      chat(6, 'Nothing like it'),
    ];
    expect(ids('fog', chats)).toEqual([['found', 3, 4, 2, 5]]);
    expect(ids('fog gemini', [...chats, chat(7, 'Fog gate', { provider: 'gemini' })])).toEqual([['found', 7]]);
    expect(ids('#5', chats)).toEqual([['found', 5]]);
    expect(ids('5', chats)[0]).toEqual(['found', 5]);
  });

  it('never offers letters scattered over a name: Enter sends to the first row', () => {
    expect(ids('ship', [chat(2, 'Second huddle in place')])).toEqual([]);
  });

  it("among equals prefers this folder's, then the latest", () => {
    const chats = [chat(2, 'Fog a', near), chat(3, 'Fog b'), chat(4, 'Fog c'), chat(5, 'Fog d', near)];
    expect(ids('fog', chats)).toEqual([['found', 5, 2, 4, 3]]);
  });

  it('knows which names more than one chat has', () => {
    expect(sharedTitles([chat(2, 'A'), chat(3, 'B'), chat(4, 'A')])).toEqual(new Set(['A']));
  });
});

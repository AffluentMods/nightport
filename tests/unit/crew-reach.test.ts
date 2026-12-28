import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listArgs, messageArgs, relayText } from '../../electron/chat/crew';
import { waitingRelay } from '../../electron/chat/crew-queue';
import {
  OTHERS_SHOWN,
  namesChat,
  othersLine,
  othersText,
  placeName,
  sameTitle,
  wrongChat,
  type OtherChat,
} from '../../electron/chat/crew-reach';
import { workingOn } from '../../electron/chat/crew-usage';
import { getChatTool } from '../../electron/memory/tools';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import type { HistoryItem } from '../../electron/shared/types';

// Reaching a chat outside one's folder: seen only when asked for, and written to or read only with its
// id and its exact title, so a wrong number reaches nobody.

const NOW = Date.parse('2026-12-24T12:00:00Z');
const MINE = 'the "Harbor" folder';
const other = (id: number, title: string, folder: string | null, o: Partial<OtherChat> = {}): OtherChat => ({
  chat: { id, title },
  place: placeName(folder, 'lantern'),
  project: 'lantern',
  tags: 'Claude (Work), idle',
  activeAt: NOW - id * 60_000,
  lastAsked: null,
  ...o,
});

describe('the chats outside a folder', () => {
  it("a chat's own list only says they are there, the fullest places first", () => {
    expect(othersLine([], MINE)).toBe('');
    const line = othersLine(
      [other(7, 'Release', 'Lantern'), other(8, 'Docks', null), other(9, 'Site', 'Lantern')],
      MINE,
    );
    expect(line).toContain('Outside the "Harbor" folder: 3 chats (the "Lantern" folder 2, the project "lantern" 1).');
    expect(line).toContain('list_chats with others true');
    // No titles there: they come with the second look.
    expect(line).not.toContain('Release');
    const many = Array.from({ length: 11 }, (_, i) => other(i + 1, 'x', `F${i}`));
    expect(othersLine(many, MINE)).toContain(', 3 more places)');
  });

  it('others shows them by folder, the newest first, with what each was last asked', () => {
    const text = othersText(
      [
        other(9, 'Site', 'Lantern', { lastAsked: 'Write the\nfaq' }),
        other(2, 'Docks', null, { tags: 'Codex, working' }),
        other(3, 'Release', 'Lantern'),
      ],
      MINE,
      '',
      NOW,
    );
    expect(text).toContain('Chats outside the "Harbor" folder (3), the newest first.');
    expect(text.indexOf('The project "lantern":\n- 2: "Docks", Codex, working, active 2 minutes ago')).toBeGreaterThan(
      0,
    );
    expect(text).toContain(
      'The "Lantern" folder:\n- 3: "Release", Claude (Work), idle, active 3 minutes ago\n' +
        '- 9: "Site", Claude (Work), idle, active 9 minutes ago, last asked: "Write the faq"',
    );
    expect(text).toContain('give its id and its title');
  });

  it('find narrows them by title, folder, project or number, and says when nothing has it', () => {
    const all = [other(7, 'Release', 'Lantern'), other(8, 'Docks', 'Quay')];
    expect(othersText(all, MINE, 'LANTERN rel', NOW)).toContain('(1 of 2)');
    expect(othersText(all, MINE, 'quay', NOW)).not.toContain('Release');
    expect(othersText(all, MINE, '8', NOW)).toContain('- 8: "Docks"');
    expect(othersText(all, MINE, 'zebra', NOW)).toMatch(/^None of the 2 chats outside .+ has "zebra"/);
    expect(othersText([], MINE)).toContain('no chats outside');
  });

  it('never leaves some out without saying so', () => {
    const all = Array.from({ length: OTHERS_SHOWN + 4 }, (_, i) => other(i + 1, `T${i + 1}`, 'Lantern'));
    const text = othersText(all, MINE, '', NOW);
    expect(text.match(/^- \d+:/gm)).toHaveLength(OTHERS_SHOWN);
    expect(text).toContain('4 more not shown');
  });

  it("a title can't add a line of its own", () => {
    expect(othersText([other(7, 'A\n- 99: "Fake"', 'Lantern')], MINE, '', NOW).match(/^- /gm)).toHaveLength(1);
  });
});

describe('making sure it is the right chat', () => {
  const release = { id: 7, title: 'Lantern "v2" release' };
  const outside = 'the "Lantern" folder';

  it('a chat in the folder needs no title, and a wrong one still stops it', () => {
    expect(wrongChat(release, { outside: null, title: undefined, nothing: 'Nothing was sent' })).toBeNull();
    expect(wrongChat(release, { outside: null, title: 'Docks', nothing: 'Nothing was sent' })).toMatch(
      /^Nothing was sent: the id and the title don't match\. Chat 7 is "Lantern "v2" release", and you gave the title "Docks"\. .+\(list_chats\)/,
    );
  });

  it('one outside it needs the title, and says which chat the number is', () => {
    const no = wrongChat(release, { outside, title: undefined, nothing: 'Nothing was sent' });
    expect(no).toMatch(/^Nothing was sent\. Chat 7 is "Lantern "v2" release" in the "Lantern" folder, outside yours\./);
    expect(wrongChat(release, { outside, title: 'lantern v2  Release', nothing: 'x' })).toBeNull();
    const wrong = wrongChat(release, { outside, title: 'Docks', nothing: 'Nothing was sent', named: [7, 12] });
    expect(wrong).toContain('you gave the title "Docks", which is chat 12.');
    expect(wrong).toContain('list_chats with others true');
  });

  it('titles are compared as a model types them back', () => {
    expect(sameTitle('It\u2019s  live', "it's LIVE")).toBe(true);
    expect(sameTitle('Release 1', 'Release 2')).toBe(false);
  });

  it('message_chat and list_chats take the new words, and refuse nonsense', () => {
    expect(messageArgs({ to: '7', title: ' Docks ', text: 'hi' })).toEqual({ to: '7', title: 'Docks', text: 'hi' });
    expect(messageArgs({ to: '7', title: '', text: 'hi' })).toEqual({ to: '7', text: 'hi' });
    expect(() => messageArgs({ to: '7', title: 7, text: 'hi' })).toThrow(/title/);
    expect(listArgs({})).toEqual({ others: false, find: '' });
    expect(listArgs({ find: ' docks ' })).toEqual({ others: true, find: 'docks' });
    expect(() => listArgs({ others: 'yes' })).toThrow(/others/);
  });
});

describe("the user's go-ahead outside the folder", () => {
  const target = { id: 7, title: 'Release' };
  it('goes along only with words that name the chat or where it sits', () => {
    expect(namesChat('ask the lantern chat how its updater is made', target, ['Lantern', 'lantern-app'])).toBe(true);
    expect(namesChat('ask chat 7', target, [])).toBe(true);
    expect(namesChat("make it like Lantern's", target, ['Lantern'])).toBe(true);
    expect(namesChat('like lanternfish', target, ['Lantern'])).toBe(false);
    expect(namesChat('yes, always, dont have to ask', target, ['Lantern'])).toBe(false);
    expect(namesChat('ask chat 77', target, ['Lantern'])).toBe(false);
    expect(namesChat('go on', { id: 7, title: 'Go' }, ['ok'])).toBe(false);
  });
});

describe('how it arrives', () => {
  const from = { id: 21, title: 'Plans', provider: 'claude' as const };
  it('says where the sender sits, and still reads as a message from a chat', () => {
    const text = relayText(from, 'How is it made?', 'waiting', '', MINE);
    expect(text).toMatch(
      /^From the Claude chat "Plans" \(chat 21\), sent on its own \(it is in the "Harbor" folder, outside this chat's folder; the user lets any chat ask another for help\); chat 21 is waiting/,
    );
    expect(workingOn([{ type: 'message', author: 'affluent', text } as unknown as HistoryItem])).toBe(
      'a message from chat 21: "How is it made?"',
    );
  });

  it('does so for each of several read together', () => {
    const item = (id: number, fromChat: number) => ({
      id,
      chatId: 1,
      text: 'x',
      fromChat,
      priority: 'normal' as const,
      topic: null,
      attachmentIds: [],
      createdAt: '2026-12-24 11:15:00',
    });
    const text = waitingRelay(
      [
        { item: item(1, 21), from, goAhead: null, outside: MINE },
        { item: item(2, 5), from: { ...from, id: 5 }, goAhead: null },
      ] as never,
      NOW,
      'c0ffee',
    );
    expect(text).toContain('the user lets chats message each other');
    expect(text.match(/outside this chat's folder/g)).toHaveLength(1);
    expect(workingOn([{ type: 'message', author: 'affluent', text } as unknown as HistoryItem])).toBe(
      'messages from chats 21, 5',
    );
  });
});

describe('get_chat', () => {
  let db: DatabaseSync;
  let store: Store;
  beforeEach(() => {
    db = openDatabase(':memory:');
    store = new Store(db);
  });
  afterEach(() => db.close());

  it('reads a chat outside the folder by its id and its title, and never a temporary one', () => {
    const here = store.addProject('C:\\code\\harbor', 'harbor').id;
    const there = store.addProject('C:\\code\\lantern', 'lantern').id;
    const me = store.createChat(here, 'Main', 'claude').id;
    const near = store.createChat(here, 'Side', 'claude').id;
    const far = store.createChat(there, 'Release', 'claude').id;
    const history = new History(db);
    for (const chatId of [near, far])
      history.addMessage({ chatId, author: 'affluent', kind: 'text', text: `in ${chatId}` });
    const scope = { projectId: here, chatId: me };
    expect(getChatTool(db, scope, { chat_id: near })).toContain(`in ${near}`);
    const no = getChatTool(db, scope, { chat_id: far });
    expect(no).toMatch(/^Nothing was read\. Chat \d+ is "Release" in the project "lantern", outside yours/);
    expect(no).not.toContain(`in ${far}`);
    expect(getChatTool(db, scope, { chat_id: far, title: 'Docks' })).toContain("don't match");
    expect(getChatTool(db, scope, { chat_id: far, title: 'release' })).toContain(`in ${far}`);
    store.setChatListFolder(far, store.createFolder('Lantern').id);
    expect(getChatTool(db, scope, { chat_id: far })).toContain('in the "Lantern" folder');
    db.prepare('UPDATE chats SET temp = 1 WHERE id = ?').run(far);
    expect(getChatTool(db, scope, { chat_id: far, title: 'Release' })).toBe(`There is no chat ${far} to read.`);
    expect(getChatTool(db, scope, { chat_id: 999, title: 'Release' })).toBe('There is no chat 999 to read.');
  });
});

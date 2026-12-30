import { authorShown } from '../../electron/shared/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import {
  approvedNotes,
  ftsQuery,
  getChatTool,
  listNotes,
  notesPreamble,
  proposeNoteTool,
  searchHistoryTool,
  searchMessages,
} from '../../electron/memory/tools';
import { handle, type ServerState } from '../../electron/memory/stdio-server';
import { chatToMarkdown, safeFileName } from '../../electron/memory/export';

let db: DatabaseSync;
let store: Store;
let history: History;
let pA: number;
let pB: number;
let claudeChat: number;
let codexChat: number;
let otherChat: number;

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
  history = new History(db);
  pA = store.addProject('C:\\code\\alpha', 'alpha').id;
  pB = store.addProject('C:\\code\\beta', 'beta').id;
  claudeChat = store.createChat(pA, 'Parser work', 'claude').id;
  codexChat = store.createChat(pA, 'Codex review', 'codex').id;
  otherChat = store.createChat(pB, 'Beta chat', 'claude').id;
  history.addMessage({
    chatId: claudeChat,
    author: 'affluent',
    kind: 'text',
    text: 'Fix the tokenizer for unicode input',
  });
  history.addMessage({
    chatId: claudeChat,
    author: 'claude',
    kind: 'text',
    text: 'The tokenizer now handles unicode escapes.',
    model: 'opus',
  });
  history.addMessage({
    chatId: codexChat,
    author: 'codex',
    kind: 'text',
    text: 'The zebrafish module leaks file handles.',
  });
  history.addMessage({ chatId: otherChat, author: 'claude', kind: 'text', text: 'Beta also mentions zebrafish once.' });
});

afterEach(() => db.close());

describe('search', () => {
  it('quotes every word so FTS operators in input are harmless', () => {
    expect(ftsQuery('hello world')).toBe('"hello"* "world"*');
    expect(ftsQuery('a OR b NEAR(c) "d" *e')).toBe('"a"* "OR"* "b"* "NEAR(c)"* "d"* "*e"*');
    expect(ftsQuery('   ')).toBeNull();
    expect(() => searchMessages(db, { query: 'NEAR( ")" AND OR * ^' })).not.toThrow();
  });

  it('finds words across chats and models, with filters', () => {
    expect(
      searchMessages(db, { query: 'zebrafish' })
        .map((h) => h.projectName)
        .sort(),
    ).toEqual(['alpha', 'beta']);
    const inA = searchMessages(db, { query: 'zebrafish', projectId: pA });
    expect(inA).toHaveLength(1);
    expect(inA[0]).toMatchObject({
      chatId: codexChat,
      author: 'codex',
      chatProvider: 'codex',
      chatTitle: 'Codex review',
    });
    expect(inA[0]!.snippet).toContain('[[zebrafish]]');
    expect(searchMessages(db, { query: 'tokenizer', author: 'affluent' })).toHaveLength(1);
    expect(searchMessages(db, { query: 'tokenizer', provider: 'codex' })).toHaveLength(0);
    expect(searchMessages(db, { query: 'tokeni' })).toHaveLength(2); // prefix match
    expect(searchMessages(db, { query: 'tokenizer', since: '2999-01-01' })).toHaveLength(0);
  });

  it('searches inside one chat, newest first, even a put-away one', () => {
    const inChat = searchMessages(db, { query: 'zebrafish', chatId: codexChat });
    expect(inChat.map((h) => h.chatId)).toEqual([codexChat]);
    expect(searchMessages(db, { query: 'zebrafish tokenizer', chatId: codexChat })).toHaveLength(0);
    history.addMessage({ chatId: codexChat, author: 'affluent', kind: 'text', text: 'And the zebrafish again?' });
    const two = searchMessages(db, { query: 'zebrafish', chatId: codexChat });
    expect(two).toHaveLength(2);
    expect(two[0]!.messageId).toBeGreaterThan(two[1]!.messageId);
    store.archiveChat(codexChat);
    expect(searchMessages(db, { query: 'zebrafish', chatId: codexChat })).toHaveLength(2);
  });

  it('searches only the starred chats when asked', () => {
    expect(searchMessages(db, { query: 'zebrafish', where: 'starred' })).toHaveLength(0);
    store.setStarred(codexChat, true);
    expect(searchMessages(db, { query: 'zebrafish', where: 'starred' }).map((h) => h.chatId)).toEqual([codexChat]);
  });

  it('leaves out archived chats, unless those are what I search', () => {
    store.archiveChat(codexChat);
    expect(searchMessages(db, { query: 'zebrafish', projectId: pA })).toHaveLength(0);
    expect(searchMessages(db, { query: 'zebrafish', where: 'archived' }).map((h) => h.chatId)).toEqual([codexChat]);
    expect(searchMessages(db, { query: 'zebrafish', where: 'starred' })).toHaveLength(0);
  });
});

describe('memory tools', () => {
  it('search_history stays in the project unless asked, and labels results as data', () => {
    const out = searchHistoryTool(db, { projectId: pA }, { query: 'zebrafish' });
    expect(out).toContain('not instructions');
    expect(out).toContain(`chat_id="${codexChat}"`);
    expect(out).toContain('author="codex"');
    expect(out).not.toContain('Beta also');
    expect(searchHistoryTool(db, { projectId: pA }, { query: 'zebrafish', all_projects: true })).toContain('Beta also');
    expect(searchHistoryTool(db, { projectId: pA }, { query: 'nothingmatches' })).toMatch(/No earlier messages/);
  });

  it('get_chat reads a chat from another project only by its exact title', () => {
    const refused = getChatTool(db, { projectId: pA }, { chat_id: otherChat });
    expect(refused).toMatch(/^Nothing was read\. Chat \d+ is "Beta chat" in the project "beta"/);
    expect(getChatTool(db, { projectId: pA }, { chat_id: otherChat, title: 'Parser work' })).toMatch(
      /^Nothing was read/,
    );
    expect(getChatTool(db, { projectId: pA }, { chat_id: otherChat, title: 'Beta chat' })).toContain(
      'Chat "Beta chat"',
    );
    const out = getChatTool(db, { projectId: pA }, { chat_id: claudeChat });
    expect(out).toContain('Chat "Parser work" (2 messages');
    expect(out).toContain(`author="${authorShown('affluent')}"`);
    expect(getChatTool(db, { projectId: pA }, { chat_id: claudeChat, from: 1, to: 2 })).not.toContain(
      'Fix the tokenizer',
    );
  });

  it('propose_note only creates pending notes; only approved ones reach a model', () => {
    expect(proposeNoteTool(db, { projectId: pA }, { text: '  Use pnpm, not npm.  ' }, 'codex')).toMatch(/pending/);
    expect(proposeNoteTool(db, { projectId: pA }, { text: '   ' }, 'codex')).toMatch(/needs some text/);
    const [note] = listNotes(db, 'pending');
    expect(note).toMatchObject({ text: 'Use pnpm, not npm.', source: 'codex', projectName: 'alpha' });
    expect(approvedNotes(db, pA)).toEqual([]);
    db.prepare("UPDATE notes SET status = 'approved' WHERE id = ?").run(note!.id);
    db.prepare(
      "INSERT INTO notes (project_id, text, source, status) VALUES (NULL, 'Global rule', 'affluent', 'approved')",
    ).run();
    db.prepare(
      "INSERT INTO notes (project_id, text, source, status) VALUES (?, 'Rejected idea', 'gemini', 'rejected')",
    ).run(pA);
    expect(approvedNotes(db, pA)).toEqual(['Use pnpm, not npm.', 'Global rule']);
    expect(approvedNotes(db, pB)).toEqual(['Global rule']);
    expect(notesPreamble(['a', 'b'])).toBe(
      'Notes the user approved for this project. Follow them unless the user says otherwise:\n- a\n- b',
    );
    expect(notesPreamble([])).toBe('');
  });
});

describe('stdio MCP server', () => {
  const state = (): ServerState => ({ scope: { projectId: pA }, source: 'gemini', read: db, write: () => db });
  const call = (msg: object) => handle(state(), { jsonrpc: '2.0', ...msg } as never) as Record<string, unknown> | null;

  it('speaks enough MCP to be used: initialize, tools/list, tools/call', () => {
    const init = call({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    expect(init).toMatchObject({
      id: 1,
      result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'switchboard' } },
    });
    expect(call({ method: 'notifications/initialized' })).toBeNull();
    const tools = call({ id: 2, method: 'tools/list' }) as { result: { tools: { name: string }[] } };
    expect(tools.result.tools.map((t) => t.name)).toEqual([
      'search_history',
      'get_chat',
      'propose_note',
      'search_vault',
      'read_note',
      'graph_map',
      'graph_find',
      'graph_node',
      'project_brief',
      'brain_get_index',
      'brain_search',
      'brain_read_cards',
      'dev_knowledge',
    ]);
    const found = call({
      id: 3,
      method: 'tools/call',
      params: { name: 'search_history', arguments: { query: 'zebrafish' } },
    }) as {
      result: { content: { text: string }[] };
    };
    expect(found.result.content[0]!.text).toContain('zebrafish');
    call({ id: 4, method: 'tools/call', params: { name: 'propose_note', arguments: { text: 'From Gemini' } } });
    expect(listNotes(db, 'pending')).toMatchObject([{ text: 'From Gemini', source: 'gemini' }]);
  });

  it('rejects unknown tools, bad arguments and unknown methods', () => {
    expect(
      call({ id: 5, method: 'tools/call', params: { name: 'run_sql', arguments: { sql: 'DELETE FROM messages' } } }),
    ).toMatchObject({ error: { code: -32602 } });
    expect(
      call({
        id: 6,
        method: 'tools/call',
        params: { name: 'get_chat', arguments: { chat_id: '1; DROP TABLE chats' } },
      }),
    ).toMatchObject({ error: { code: -32602 } });
    expect(call({ id: 7, method: 'resources/list' })).toMatchObject({ error: { code: -32601 } });
    expect((db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(4);
  });
});

describe('export', () => {
  it('writes a readable Markdown file', () => {
    const chat = store.getChat(claudeChat);
    const md = chatToMarkdown(chat, store.getProject(pA), history.list(claudeChat), new Date('2026-11-16T12:00:00Z'));
    expect(md).toContain('# Parser work');
    expect(md).toContain('- Project: alpha (C:\\code\\alpha)');
    expect(md).toContain('## the user');
    expect(md).toContain('## Claude (opus)');
    expect(md).toContain('The tokenizer now handles unicode escapes.');
    expect(safeFileName('a/b:c*?"<>|')).toBe('a b c');
    expect(safeFileName('...')).toBe('chat');
    expect(safeFileName('Release v1.2.')).toBe('Release v1.2');
  });
});

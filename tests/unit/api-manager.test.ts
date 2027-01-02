import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import { Profiles } from '../../electron/store/profiles';
import { ChatManager } from '../../electron/chat/manager';
import { answersThrough, apiTargetFor } from '../../electron/chat/api-target';
import { ApiProvider } from '../../electron/providers/api-chat';
import { denyRules } from '../../electron/settings';
import type { Logger } from '../../electron/log';

// A model-profile chat end to end: profile, connection and key resolved by the manager, the reply
// stored under the right author, and the profile switch restarting the session.
const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
const KEY = 'sk-ant-test-key';

let db: DatabaseSync;
let store: Store;
let profiles: Profiles;
let manager: ChatManager;
let dir: string;
let sent: { url: string; body: { model: string }; key: string | null }[];
let key: string | null;

const reply = (text: string) =>
  [
    `event: message_start\ndata: ${JSON.stringify({ message: { usage: { input_tokens: 3 } } })}`,
    `event: content_block_delta\ndata: ${JSON.stringify({ index: 0, delta: { type: 'text_delta', text } })}`,
    `event: message_delta\ndata: ${JSON.stringify({ usage: { output_tokens: 2 } })}`,
  ].join('\n\n') + '\n\n';

const openAiReply = (text: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-apim-'));
  db = openDatabase(':memory:');
  store = new Store(db);
  profiles = new Profiles(db, 'private', () => true);
  sent = [];
  key = KEY;
  const fetchImpl = async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { model: string };
    sent.push({ url, body, key: new Headers(init.headers).get('x-api-key') });
    return new Response(url.includes('anthropic') ? reply(`hi from ${body.model}`) : openAiReply('hello'), {
      status: 200,
    });
  };
  manager = new ChatManager({
    store,
    history: new History(db),
    providers: { api: new ApiProvider(fetchImpl) },
    reviewDiff: async () => '',
    preamble: () => '',
    log,
    denyRules: () => denyRules(store),
    emit: () => undefined,
    notify: () => undefined,
    apiTarget: (chat) => apiTargetFor(profiles, { getConnection: () => key }, chat.profileId),
  });
});

afterEach(() => {
  manager.closeAll();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('model-profile chats', () => {
  it('replies through its profile, stored under the connection kind, and switches profile', async () => {
    const ant = profiles.addConnection({ kind: 'anthropic', label: 'Mine', baseUrl: null });
    const oai = profiles.addConnection({ kind: 'openai', label: 'Other', baseUrl: null });
    const sage = profiles.addProfile({
      name: 'Sage',
      connectionId: ant.id,
      model: 'model-a',
      icon: 'spark',
      color: '#d97757',
      effort: null,
    });
    const blue = profiles.addProfile({
      name: 'Blue',
      connectionId: oai.id,
      model: 'model-b',
      icon: 'ring',
      color: '#5b8def',
      effort: null,
    });
    const project = store.addProject(dir, 'demo');
    const chat = store.setChatProfile(store.createChat(project.id, 'Sage', 'api').id, sage.id);

    manager.send(chat.id, 'hello');
    await vi.waitFor(() => expect(manager.isBusy(chat.id)).toBe(false), { timeout: 5000 });
    let items = manager.snapshot(chat.id).items.flatMap((i) => (i.type === 'message' ? [`${i.author}:${i.text}`] : []));
    expect(items).toEqual([`${'affluent'}:hello`, 'claude:hi from model-a']);
    expect(sent[0]!.url).toBe('https://api.anthropic.com/v1/messages');

    manager.setProfile(chat.id, blue.id);
    manager.send(chat.id, 'again');
    await vi.waitFor(() => expect(manager.isBusy(chat.id)).toBe(false), { timeout: 5000 });
    items = manager.snapshot(chat.id).items.flatMap((i) => (i.type === 'message' ? [`${i.author}:${i.text}`] : []));
    expect(items.at(-1)).toBe('codex:hello');
    expect(sent[1]!.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(sent[1]!.body.model).toBe('model-b');
  });

  it('uses a changed key in a chat that is open already, and none that was taken back', async () => {
    const ant = profiles.addConnection({ kind: 'anthropic', label: 'Mine', baseUrl: null });
    const other = profiles.addConnection({ kind: 'anthropic', label: 'Other', baseUrl: null });
    const look = { model: 'model-a', icon: 'spark', color: '#d97757', effort: null } as const;
    const sage = profiles.addProfile({ name: 'Sage', connectionId: ant.id, ...look });
    const project = store.addProject(dir, 'demo');
    const chat = store.setChatProfile(store.createChat(project.id, 'Sage', 'api').id, sage.id);
    const ask = async () => {
      manager.send(chat.id, 'hello');
      await vi.waitFor(() => expect(manager.isBusy(chat.id)).toBe(false), { timeout: 5000 });
    };
    await ask();
    key = 'sk-ant-new-key';
    // Another connection's chats are left as they are.
    manager.applySettings(answersThrough(profiles, other.id));
    await ask();
    manager.applySettings(answersThrough(profiles, ant.id));
    await ask();
    expect(sent.map((s) => s.key)).toEqual([KEY, KEY, 'sk-ant-new-key']);
    key = null;
    manager.applySettings(answersThrough(profiles, ant.id));
    expect(() => manager.send(chat.id, 'hello')).toThrow(/key/i);
    expect(sent).toHaveLength(3);
  });

  it('says plainly when the chat has no profile', () => {
    const project = store.addProject(dir, 'demo');
    const chat = store.createChat(project.id, 'Nobody', 'api');
    expect(() => manager.send(chat.id, 'hello')).toThrow(/was removed.*Choose another one/);
  });
});

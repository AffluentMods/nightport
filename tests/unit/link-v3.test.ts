// Desktop Link v3 contract & security tests:
// - Workspace file viewer (strictly bounded to chat cwd, blocks .env, secrets, escaping junctions, vault escape)
// - Queue ownership & mutations (edit, delete, hold, send-now, send-next, move; cross-chat IDOR blocked)
// - Model/effort switching allowed; permissionMode / allowEdits escalation refused from phone
// - Expanded real file uploads (.luau, .json, .csv, .html, .svg, .pdf) with inert text/plain preview & executable blocking
// - Slash commands & folder organization
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ChatFolders } from '../../electron/chat/folders';
import { ChatManager } from '../../electron/chat/manager';
import { contract, type Channel } from '../../electron/ipc/contract';
import { LINK_API_VERSION, LINK_VERSION, bytesMatch, storedName } from '../../electron/link/core';
import { LinkService } from '../../electron/link/service';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Attachments } from '../../electron/store/attachments';
import { MessageQueue } from '../../electron/store/queue';
import { Store } from '../../electron/store/repo';
import type { Logger } from '../../electron/log';
import type { Result } from '../../electron/shared/types';
import { FakeProvider } from '../../electron/providers/fake';

const tmps: string[] = [];
afterEach(() => {
  while (tmps.length) {
    try {
      rmSync(tmps.pop()!, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  }
});

function setupHarness() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'np-link-v3-'));
  tmps.push(root);
  const vaultRoot = path.join(root, 'vault');
  const projDir = path.join(root, 'project');
  const outsideDir = path.join(root, 'outside');
  mkdirSync(vaultRoot, { recursive: true });
  mkdirSync(path.join(projDir, 'src'), { recursive: true });
  mkdirSync(path.join(projDir, '.git'), { recursive: true });
  mkdirSync(outsideDir, { recursive: true });

  writeFileSync(path.join(projDir, 'README.md'), '# Demo Project\nHello workspace.');
  writeFileSync(path.join(projDir, 'src', 'game.luau'), 'local x = 42\nreturn x\n');
  writeFileSync(path.join(projDir, 'src', 'page.html'), '<script>alert(1)</script>');
  writeFileSync(path.join(projDir, 'src', 'icon.svg'), '<svg onload="alert(1)"></svg>');
  writeFileSync(path.join(projDir, '.env'), 'SECRET_KEY=topsecret\n');
  writeFileSync(path.join(projDir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(path.join(outsideDir, 'leak.txt'), 'never leak this\n');
  writeFileSync(path.join(vaultRoot, 'vault-only.md'), '# Vault only\n');

  let junctionMade = false;
  try {
    symlinkSync(outsideDir, path.join(projDir, 'escape'), 'junction');
    junctionMade = true;
  } catch {
    // Sandboxed environments may disallow creating junctions; skip junction-specific assertion if so.
  }

  const db = openDatabase(path.join(root, 'test.db'));
  const store = new Store(db);
  const history = new History(db);
  const attachments = new Attachments(db);
  const queue = new MessageQueue(db);
  const project = store.addProject(projDir, 'Demo');
  const folder = store.createFolder('Gameplay');
  const chat1 = store.createChat(project.id, 'Builder', 'claude');
  const chat2 = store.createChat(project.id, 'Reviewer', 'codex');

  const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
  const folders = new ChatFolders({ root: vaultRoot, store, history, attachments, log });
  const fakeClaude = new FakeProvider('claude');
  const fakeCodex = new FakeProvider('codex');
  let serviceRef: LinkService | null = null;

  const chats = new ChatManager({
    store,
    history,
    queue,
    folders,
    providers: { claude: fakeClaude, codex: fakeCodex },
    reviewDiff: async () => '',
    preamble: () => '',
    log,
    denyRules: () => [],
    emit: (chatId, event) => {
      serviceRef?.chatEvent(chatId, event);
    },
    notify: () => undefined,
  });

  const ok = <T>(data: T): Promise<Result<unknown>> => Promise.resolve({ ok: true, data });
  const call = (channel: string, input: unknown): Promise<Result<unknown>> => {
    try {
      const schema = contract[channel as Channel];
      if (!schema) return Promise.resolve({ ok: false, error: `Unknown channel ${channel}` });
      const parsed = schema.parse(input) as Record<string, unknown> | undefined;
      const i = parsed ?? {};
      switch (channel) {
        case 'recording:get':
          return ok({ on: false });
        case 'projects:list':
          return ok(store.listProjects());
        case 'projectFolders:list':
          return ok(store.listFolders());
        case 'chats:list':
          return ok(store.listChats(i.projectId as number));
        case 'chats:activity':
          return ok(chats.activity());
        case 'chats:queueList':
          return ok(chats.queued(i.chatId as number));
        case 'chats:queueEdit':
          return ok(chats.editQueued(i.id as number, i.text as string, i.chatId as number | undefined));
        case 'chats:queueRemove':
          chats.removeQueued(i.id as number, i.chatId as number | undefined);
          return ok(null);
        case 'chats:queueHold':
          chats.holdQueued(i.id as number, i.held as boolean, i.chatId as number | undefined);
          return ok(null);
        case 'chats:queueMove':
          return ok(chats.moveQueued(i.id as number, i.toChatId as number, i.chatId as number | undefined));
        case 'chats:queueSendNext':
          chats.sendNext(i.chatId as number);
          return ok(null);
        case 'chats:queueSendNow':
          return chats
            .sendQueuedNow(i.id as number, i.chatId as number | undefined)
            .then(() => ({ ok: true as const, data: null }))
            .catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
        case 'chats:messagePage': {
          const cid = i.chatId as number;
          return ok({ chat: store.getChat(cid), messages: [], more: false });
        }
        case 'chats:commands':
          return ok([
            { name: 'compact', args: '', description: 'Compact the conversation', source: 'nightport' },
            { name: 'review', args: '<file>', description: 'Review a file', source: 'claude' },
          ]);
        case 'chats:setOptions':
          return chats
            .setOptions(i.chatId as number, {
              ...(i.model !== undefined ? { model: i.model as string | null } : {}),
              ...(i.effort !== undefined ? { effort: i.effort as 'low' | 'medium' | 'high' | 'max' | null } : {}),
            })
            .then((c) => ({ ok: true as const, data: c }))
            .catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
        case 'chats:setListFolder':
          return ok(store.setChatListFolder(i.chatId as number, i.folderId as number | null));
        case 'chats:setStarred':
          return ok(store.setStarred(i.id as number, i.starred as boolean));
        case 'chats:create':
          return ok(
            store.createChat(
              i.projectId as number,
              (i.title as string) ?? 'New chat',
              (i.provider as 'claude' | 'codex') ?? 'claude',
            ),
          );
        case 'providers:models':
          return ok([{ id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5' }]);
        case 'profiles:list':
          return ok([]);
        case 'chatFiles:workspaceList':
          return folders
            .workspaceList(i.chatId as number, {
              dir: i.dir as string | undefined,
              query: i.query as string | undefined,
            })
            .then((d) => ({ ok: true as const, data: d }))
            .catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
        case 'chatFiles:workspacePreview':
          return ok(folders.workspacePreview(i.chatId as number, i.path as string));
        case 'chatFiles:workspaceBytes':
          return ok(folders.workspaceBytes(i.chatId as number, i.path as string, i.max as number));
        case 'attachments:addData':
          return ok(folders.importData(i.chatId as number, i.name as string, i.data as Uint8Array));
        default:
          return Promise.resolve({ ok: false, error: `Unknown channel ${channel}` });
      }
    } catch (e: unknown) {
      return Promise.resolve({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  };

  const settingsMap = new Map<string, unknown>();
  const secretsMap = new Map<string, string>();
  const service = new LinkService({
    settings: {
      getSetting: <T>(k: string, f: T) => (settingsMap.has(k) ? (settingsMap.get(k) as T) : f),
      setSetting: (k, v) => void settingsMap.set(k, v),
    },
    secrets: {
      get: (k) => secretsMap.get(k) ?? null,
      set: (k, v) => (v === null ? void secretsMap.delete(k) : void secretsMap.set(k, v)),
    },
    call,
    log,
    notify: () => undefined,
    appVersion: '1.2.82',
    edition: 'public',
  });
  serviceRef = service;
  service.setRelayOn(true);
  const { device } = service.devices.pair('Test Phone');

  const req = (method: string, routePath: string, o?: { query?: Record<string, string>; body?: unknown }) =>
    service.core.handle(device.id, {
      method,
      path: routePath,
      query: o?.query,
      json: o?.body !== undefined ? async () => o.body : undefined,
    });

  return { service, chats, queue, store, chat1, chat2, folder, project, device, req, junctionMade, db };
}

describe('Desktop Link v3 contract & security', () => {
  it('advertises link contract 3 while keeping pairing protocol 1', async () => {
    expect(LINK_VERSION).toBe(1);
    expect(LINK_API_VERSION).toBe(3);
    const h = setupHarness();
    const res = await h.req('GET', '/api/v1/hello');
    expect(res.status).toBe(200);
    expect(
      (res.body as { ok: true; data: { contracts: { link: number; pairing: number } } }).data.contracts,
    ).toMatchObject({
      link: 3,
      pairing: 1,
    });
    h.db.close();
  });

  it('browses workspace files strictly inside chat cwd, hides .env/.git/junctions, and serves inert previews', async () => {
    const h = setupHarness();
    const rootRes = await h.req('GET', `/api/v1/chats/${h.chat1.id}/files`, { query: { scope: 'workspace' } });
    expect(rootRes.status).toBe(200);
    const rootData = (rootRes.body as { ok: true; data: { entries: { name: string; kind: string; id?: string }[] } })
      .data;
    const names = rootData.entries.map((e) => e.name);
    expect(names).toContain('src');
    expect(names).toContain('README.md');
    expect(names).not.toContain('.env');
    expect(names).not.toContain('.git');
    expect(names).not.toContain('escape');

    // Search finds .luau inside src/
    const searchRes = await h.req('GET', `/api/v1/chats/${h.chat1.id}/files`, {
      query: { scope: 'workspace', q: 'luau' },
    });
    expect(searchRes.status).toBe(200);
    const searchData = (searchRes.body as { ok: true; data: { entries: { name: string; id: string }[] } }).data;
    expect(searchData.entries.map((e) => e.name)).toEqual(['game.luau']);

    // Preview of .luau works
    const luauPrev = await h.req('GET', `/api/v1/attachments/${searchData.entries[0]!.id}/preview`);
    expect(luauPrev.status).toBe(200);
    expect(luauPrev.file?.data.toString('utf8')).toContain('local x = 42');
    expect(luauPrev.file?.mime).toBe('text/plain; charset=utf-8');

    // HTML and SVG previews/downloads are served strictly as inert text/plain
    const htmlId = `w${h.chat1.id}.${Buffer.from('src/page.html', 'utf8').toString('base64url')}`;
    const svgId = `w${h.chat1.id}.${Buffer.from('src/icon.svg', 'utf8').toString('base64url')}`;
    const htmlDl = await h.req('GET', `/api/v1/attachments/${htmlId}`);
    expect(htmlDl.status).toBe(200);
    expect(htmlDl.file?.mime).toBe('text/plain; charset=utf-8');
    const svgPrev = await h.req('GET', `/api/v1/attachments/${svgId}/preview`);
    expect(svgPrev.status).toBe(200);
    expect(svgPrev.file?.mime).toBe('text/plain; charset=utf-8');

    // .env, skipped directories (.git even case-variant), traversal, and escaping junctions are all refused
    const envId = `w${h.chat1.id}.${Buffer.from('.env', 'utf8').toString('base64url')}`;
    expect((await h.req('GET', `/api/v1/attachments/${envId}/preview`)).status).toBeGreaterThanOrEqual(400);
    const gitId = `w${h.chat1.id}.${Buffer.from('.git/HEAD', 'utf8').toString('base64url')}`;
    expect((await h.req('GET', `/api/v1/attachments/${gitId}/preview`)).status).toBeGreaterThanOrEqual(400);
    const gitUpperId = `w${h.chat1.id}.${Buffer.from('.GIT/HEAD', 'utf8').toString('base64url')}`;
    expect((await h.req('GET', `/api/v1/attachments/${gitUpperId}/preview`)).status).toBeGreaterThanOrEqual(400);
    expect(
      (await h.req('GET', `/api/v1/chats/${h.chat1.id}/files`, { query: { scope: 'workspace', dir: '.git' } })).status,
    ).toBeGreaterThanOrEqual(400);
    const travId = `w${h.chat1.id}.${Buffer.from('../outside/leak.txt', 'utf8').toString('base64url')}`;
    expect((await h.req('GET', `/api/v1/attachments/${travId}/preview`)).status).toBe(404);
    const vaultEscape = `w${h.chat1.id}.${Buffer.from('../vault/vault-only.md', 'utf8').toString('base64url')}`;
    expect((await h.req('GET', `/api/v1/attachments/${vaultEscape}/preview`)).status).toBe(404);
    if (h.junctionMade) {
      const juncId = `w${h.chat1.id}.${Buffer.from('escape/leak.txt', 'utf8').toString('base64url')}`;
      expect((await h.req('GET', `/api/v1/attachments/${juncId}/preview`)).status).toBeGreaterThanOrEqual(400);
    }
    h.db.close();
  });

  it('enforces queue chat ownership (no cross-chat IDOR) and supports edit, hold, delete, and move', async () => {
    const h = setupHarness();
    const q1 = h.queue.add(h.chat1.id, 'First queued', []);
    const q2 = h.queue.add(h.chat2.id, 'Other chat queued', []);

    // Messages response includes queue
    const msgRes = await h.req('GET', `/api/v1/chats/${h.chat1.id}/messages`);
    expect(msgRes.status).toBe(200);
    expect((msgRes.body as { ok: true; data: { queue: { id: string }[] } }).data.queue.map((q) => q.id)).toEqual([
      String(q1.id),
    ]);

    // Cross-chat IDOR attempts against chat2's queue item via chat1's route must fail with 404
    expect(
      (await h.req('POST', `/api/v1/chats/${h.chat1.id}/queue/${q2.id}/edit`, { body: { text: 'hijack' } })).status,
    ).toBe(404);
    expect((await h.req('POST', `/api/v1/chats/${h.chat1.id}/queue/${q2.id}/delete`)).status).toBe(404);
    expect(
      (await h.req('POST', `/api/v1/chats/${h.chat1.id}/queue/${q2.id}/hold`, { body: { held: true } })).status,
    ).toBe(404);
    expect((await h.req('POST', `/api/v1/chats/${h.chat1.id}/queue/${q2.id}/send-now`)).status).toBe(404);
    expect(
      (
        await h.req('POST', `/api/v1/chats/${h.chat1.id}/queue/${q2.id}/move`, {
          body: { toChatId: String(h.chat1.id) },
        })
      ).status,
    ).toBe(404);

    // Valid hold + edit + delete on own item succeed
    const holdRes = await h.req('POST', `/api/v1/chats/${h.chat1.id}/queue/${q1.id}/hold`, { body: { held: true } });
    expect(holdRes.status).toBe(200);
    expect((holdRes.body as { ok: true; data: { held: boolean }[] }).data[0]?.held).toBe(true);

    const editRes = await h.req('POST', `/api/v1/chats/${h.chat1.id}/queue/${q1.id}/edit`, {
      body: { text: 'Updated queued text' },
    });
    expect(editRes.status).toBe(200);
    expect((editRes.body as { ok: true; data: { text: string }[] }).data[0]?.text).toBe('Updated queued text');

    const delRes = await h.req('POST', `/api/v1/chats/${h.chat1.id}/queue/${q1.id}/delete`);
    expect(delRes.status).toBe(200);
    expect((delRes.body as { ok: true; data: unknown[] }).data).toEqual([]);
    // Another chat's message says which chat it's from, how soon to read it and what it's about.
    h.queue.add(h.chat1.id, 'Use v2.', [], { chatId: h.chat2.id, priority: 'now', topic: 'api', goAhead: null });
    const theirs = await h.req('GET', `/api/v1/chats/${h.chat1.id}/queue`);
    expect((theirs.body as { ok: true; data: unknown[] }).data).toMatchObject([
      { text: 'Use v2.', from: { title: h.chat2.title, provider: h.chat2.provider }, priority: 'now', topic: 'api' },
    ]);
    // chat2's queued item is untouched
    expect(h.queue.list(h.chat2.id).map((q) => q.id)).toEqual([q2.id]);
    h.db.close();
  });

  it('allows model and effort changes from phone but refuses permissionMode and allowEdits escalation', async () => {
    const h = setupHarness();
    const okRes = await h.req('POST', `/api/v1/chats/${h.chat1.id}/options`, {
      body: { model: 'claude-sonnet-4-5', effort: 'high' },
    });
    expect(okRes.status).toBe(200);
    expect((okRes.body as { ok: true; data: { model: string; effort: string } }).data).toMatchObject({
      model: 'claude-sonnet-4-5',
      effort: 'high',
    });

    const escalateMode = await h.req('POST', `/api/v1/chats/${h.chat1.id}/options`, {
      body: { permissionMode: 'auto' },
    });
    expect(escalateMode.status).toBe(400);

    const escalateEdits = await h.req('POST', `/api/v1/chats/${h.chat1.id}/options`, {
      body: { allowEdits: true },
    });
    expect(escalateEdits.status).toBe(400);
    h.db.close();
  });

  it('exposes slash commands, folders, and chat organization (starred + folder)', async () => {
    const h = setupHarness();
    const cmds = await h.req('GET', `/api/v1/chats/${h.chat1.id}/commands`);
    expect(cmds.status).toBe(200);
    expect((cmds.body as { ok: true; data: { name: string }[] }).data.map((c) => c.name)).toEqual([
      'compact',
      'review',
    ]);

    const foldersRes = await h.req('GET', '/api/v1/folders');
    expect(foldersRes.status).toBe(200);
    expect((foldersRes.body as { ok: true; data: { id: string; name: string }[] }).data[0]).toMatchObject({
      id: String(h.folder.id),
      name: 'Gameplay',
    });

    const orgRes = await h.req('POST', `/api/v1/chats/${h.chat1.id}/organize`, {
      body: { folderId: String(h.folder.id), starred: true },
    });
    expect(orgRes.status).toBe(200);
    expect((orgRes.body as { ok: true; data: { listFolderId: string; starred: boolean } }).data).toMatchObject({
      listFolderId: String(h.folder.id),
      starred: true,
    });
    h.db.close();
  });

  it('validates expanded real file uploads (code/json/csv/luau) and blocks executables and binary-as-text', () => {
    expect(storedName('script.luau', 'text/plain')).toBe('script.luau');
    expect(storedName('data.json', 'application/json')).toBe('data.json');
    expect(storedName('scores.csv', 'text/csv')).toBe('scores.csv');
    expect(storedName('payload.exe', 'text/plain')).toBe('payload.exe.txt');
    expect(storedName('.env', 'text/plain')).toBeNull();
    expect(bytesMatch('text/plain', Buffer.from('local a = 1\n', 'utf8'))).toBe(true);
    expect(bytesMatch('text/plain', Buffer.from([0x4d, 0x5a, 0x00, 0x03]))).toBe(false);
    expect(bytesMatch('application/json', Buffer.from('{"ok":true}', 'utf8'))).toBe(true);
  });
});

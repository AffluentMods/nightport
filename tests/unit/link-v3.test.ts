// Desktop Link v3 and v4 contract & security tests:
// - Workspace file viewer (strictly bounded to chat cwd, blocks .env, secrets, escaping junctions, vault escape)
// - Queue ownership & mutations (edit, delete, hold, send-now, send-next, move; cross-chat IDOR blocked)
// - Model/effort switching allowed; permissionMode / allowEdits escalation refused from phone
// - Expanded real file uploads (.luau, .json, .csv, .html, .svg, .pdf) with inert text/plain preview & executable blocking
// - Slash commands & folder organization
// - A chat's usage and its AI's plan limits, its running tasks, Ultra, and what each model takes (v4)
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatFolders } from '../../electron/chat/folders';
import { ChatManager } from '../../electron/chat/manager';
import type { TaskBoard } from '../../electron/chat/tasks';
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

/** A phone's end of the event stream. */
const sink = (write: (line: string) => void) => ({
  write,
  end: () => undefined,
  destroy: () => undefined,
  backlog: () => 0,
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
  /** What the AI's plan says when the link asks; tests put their own answer here. */
  let limits = (_: Record<string, unknown>): Promise<Result<unknown>> => Promise.resolve({ ok: true, data: null });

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
              ...(i.ultra !== undefined ? { ultra: i.ultra as boolean } : {}),
            })
            .then((c) => ({ ok: true as const, data: c }))
            .catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
        case 'chats:setListFolder':
          return ok(store.setChatListFolder(i.chatId as number, i.folderId as number | null));
        case 'chats:setStarred':
          return ok(store.setStarred(i.id as number, i.starred as boolean));
        case 'tasks:chat':
          return ok(chats.work(i.chatId as number));
        case 'tasks:detail':
          return ok(chats.taskDetail(i.chatId as number, i.taskId as string));
        case 'tasks:stop':
          return chats
            .stopTask(i.chatId as number, i.taskId as string)
            .then(() => ({ ok: true as const, data: null }))
            .catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
        case 'chats:create':
          return ok(
            store.createChat(
              i.projectId as number,
              (i.title as string) ?? 'New chat',
              (i.provider as 'claude' | 'codex') ?? 'claude',
            ),
          );
        case 'providers:models':
          return ok(
            i.provider === 'claude'
              ? [
                  {
                    value: 'claude-opus-5-6',
                    displayName: 'Opus 5.6',
                    description: 'Newest',
                    efforts: ['low', 'high'],
                    ultra: true,
                    isDefault: true,
                  },
                  {
                    value: 'haiku',
                    displayName: 'Haiku',
                    description: '',
                    efforts: [],
                    resolvedModel: 'claude-haiku-5-5',
                  },
                ]
              : [],
          );
        case 'chats:snapshot':
          return ok(chats.snapshot(i.chatId as number, i.tail as number));
        case 'providers:limits':
          return limits(i);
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
    isTemp: (id) => store.isTemp(id),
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

  const plan = (answer: typeof limits) => void (limits = answer);
  /** A phone listening to the stream, and what it was told, oldest first. */
  const listen = () => {
    const heard: { seq?: number; chatId?: string; event?: Record<string, unknown> }[] = [];
    const stop = service.core.subscribe(
      device.id,
      null,
      sink((line) => void heard.push(JSON.parse(line))),
    );
    return { heard, of: (kind: string) => heard.filter((h) => h.event?.kind === kind), stop };
  };
  return {
    service,
    chats,
    queue,
    store,
    history,
    plan,
    chat1,
    chat2,
    folder,
    project,
    device,
    req,
    listen,
    junctionMade,
    db,
  };
}

describe('Desktop Link v3 contract & security', () => {
  it('advertises link contract 4 while keeping pairing protocol 1', async () => {
    expect(LINK_VERSION).toBe(1);
    expect(LINK_API_VERSION).toBe(4);
    const h = setupHarness();
    const res = await h.req('GET', '/api/v1/hello');
    expect(res.status).toBe(200);
    expect(
      (res.body as { ok: true; data: { contracts: { link: number; pairing: number } } }).data.contracts,
    ).toMatchObject({
      link: 4,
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

  it("tells what each model takes: its efforts, whether it has Ultra, and which one is the PC's default", async () => {
    const h = setupHarness();
    const r = await h.req('GET', '/api/v1/models');
    expect((r.body as { data: { providers: Record<string, unknown[]> } }).data.providers).toMatchObject({
      claude: [
        {
          id: 'claude-opus-5-6',
          name: 'Opus 5.6',
          efforts: ['low', 'high'],
          ultra: true,
          isDefault: true,
          resolvedModel: null,
        },
        { id: 'haiku', name: 'Haiku', efforts: [], ultra: false, isDefault: false, resolvedModel: 'claude-haiku-5-5' },
      ],
      codex: [],
    });
    h.db.close();
  });

  it('turns Ultra on and off, only with a yes or a no, and only where the AI has it', async () => {
    const h = setupHarness();
    const set = (chatId: number, body: unknown) => h.req('POST', `/api/v1/chats/${chatId}/options`, { body });
    const on = await set(h.chat1.id, { ultra: true });
    expect(on.body).toMatchObject({ ok: true, data: { ultra: true } });
    expect(h.store.getChat(h.chat1.id).ultra).toBe(true);
    // What the chat list says too, so a phone that opens it later shows the switch as it is.
    const list = await h.req('GET', '/api/v1/chats');
    expect((list.body as { data: { id: string; ultra: boolean }[] }).data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: String(h.chat1.id), ultra: true }),
        expect.objectContaining({ id: String(h.chat2.id), ultra: false }),
      ]),
    );
    expect((await set(h.chat1.id, { ultra: 'yes' })).status).toBe(400);
    expect((await set(h.chat1.id, { ultra: null })).status).toBe(400);
    // It never carries a permission mode along.
    const { permissionMode } = h.store.getChat(h.chat1.id);
    expect((await set(h.chat1.id, { ultra: false, permissionMode: 'default' })).status).toBe(400);
    expect(h.store.getChat(h.chat1.id)).toMatchObject({ ultra: true, permissionMode });
    expect((await set(h.chat1.id, { ultra: false })).body).toMatchObject({ data: { ultra: false } });

    // Codex's is its highest effort: picking another turns it off, as on the PC.
    expect((await set(h.chat2.id, { ultra: true })).body).toMatchObject({ data: { ultra: true } });
    expect((await set(h.chat2.id, { effort: 'high' })).body).toMatchObject({ data: { ultra: false, effort: 'high' } });

    const gemini = h.store.createChat(h.project.id, 'Plain', 'gemini');
    expect((await set(gemini.id, { ultra: true })).status).toBe(400);
    expect(h.store.getChat(gemini.id).ultra).toBe(false);
    h.db.close();
  });

  it("gives a chat's usage: its context, its AI's plan limits on its account, and the cost in words", async () => {
    const h = setupHarness();
    h.history.addUsage({
      chatId: h.chat1.id,
      provider: 'claude',
      model: 'claude-opus-5-6',
      inputTokens: 1200,
      outputTokens: 300,
      costUsd: 0.5,
      contextUsed: 76_000,
      contextMax: 200_000,
    });
    const asked: unknown[] = [];
    h.plan((i) => {
      asked.push(i);
      return Promise.resolve({
        ok: true,
        data: {
          available: true,
          plan: 'max',
          windows: [
            { id: 'five_hour', label: '5 hours', usedPercent: 12, resetsAt: '2026-12-24T20:00:00.000Z' },
            { id: 'seven_day', label: 'Weekly', usedPercent: 41.5, resetsAt: null },
            { id: 'seven_day_fable', label: 'Weekly, Fable', usedPercent: 3, resetsAt: null },
          ],
          note: null,
          checkedAt: 1,
        },
      });
    });
    const usage = async () => {
      const r = await h.req('GET', `/api/v1/chats/${h.chat1.id}/usage`);
      expect(r.status).toBe(200);
      return (r.body as { data: Record<string, unknown> }).data;
    };
    expect(await usage()).toEqual({
      inputTokens: 1200,
      outputTokens: 300,
      contextUsed: 76_000,
      contextMax: 200_000,
      cost: 'About $0.500, as Claude Code estimates it.',
      model: null,
      planPending: false,
      plan: {
        name: 'Max',
        windows: [
          {
            id: 'five_hour',
            title: 'Session · 5 hours',
            short: 'Session',
            usedPercent: 12,
            resetsAt: '2026-12-24T20:00:00.000Z',
          },
          { id: 'seven_day', title: 'Weekly · all models', short: 'Weekly', usedPercent: 41.5, resetsAt: null },
          { id: 'seven_day_fable', title: 'Weekly · Fable', short: 'Weekly, Fable', usedPercent: 3, resetsAt: null },
        ],
      },
    });
    expect(asked).toEqual([{ provider: 'claude', accountId: null }]);

    // A Codex chat's are its own account's, not the codex command's.
    const work = h.store.createChat(h.project.id, 'On Work', 'codex', { codexAccount: 'codex-work' });
    await h.req('GET', `/api/v1/chats/${work.id}/usage`);
    expect(asked.at(-1)).toEqual({ provider: 'codex', accountId: 'codex-work' });
    // The phone can tell the two accounts apart, without being told which they are.
    const list = await h.req('GET', '/api/v1/chats');
    const accounts = (list.body as { data: { id: string; account: string | null }[] }).data;
    expect(accounts.find((c) => c.id === String(h.chat2.id))!.account).toBeNull();
    expect(accounts.find((c) => c.id === String(work.id))!.account).toMatch(/^[0-9a-f]{12}$/);
    expect(JSON.stringify(list.body)).not.toContain('codex-work');

    // A plan that can't be read leaves the rest.
    h.plan(() => Promise.resolve({ ok: false, error: 'Something went wrong.' }));
    expect(await usage()).toMatchObject({ contextUsed: 76_000, plan: null });
    expect((await h.req('GET', '/api/v1/chats/9999/usage')).status).toBe(404);
    expect((await h.req('POST', `/api/v1/chats/${h.chat1.id}/usage`, { body: {} })).status).toBe(404);
    h.db.close();
  });

  it('a plan that never answers does not hold the phone', async () => {
    vi.useFakeTimers();
    try {
      const h = setupHarness();
      h.plan(() => new Promise(() => undefined));
      const asked = h.req('GET', `/api/v1/chats/${h.chat1.id}/usage`);
      await vi.advanceTimersByTimeAsync(8000);
      expect((await asked).body).toMatchObject({
        ok: true,
        data: { plan: null, planPending: true, contextUsed: null },
      });
      h.db.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('one phone hears what the window or another phone changed on a chat, once', async () => {
    const h = setupHarness();
    const phone = h.listen();
    // As the window does it.
    await h.chats.setOptions(h.chat1.id, { effort: 'low' });
    await vi.waitFor(() => expect(phone.of('chat')).toHaveLength(1));
    expect(phone.of('chat')[0]).toMatchObject({ chatId: String(h.chat1.id), event: { chat: { effort: 'low' } } });
    // As a phone does it: told once, not twice.
    await h.req('POST', `/api/v1/chats/${h.chat1.id}/options`, { body: { ultra: true } });
    await vi.waitFor(() => expect(phone.of('chat')).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 30));
    expect(phone.of('chat')).toHaveLength(2);
    expect(phone.of('chat')[1]).toMatchObject({ event: { chat: { ultra: true } } });
    // Something the PC says about it reaches the phone too, without its paths, and isn't kept.
    h.service.chatEvent(h.chat1.id, {
      kind: 'notice',
      text: "Ultracode can't run here. See C:\\Users\\someone\\app\\a.txt",
    });
    expect(phone.of('notice')).toEqual([
      { chatId: String(h.chat1.id), event: { kind: 'notice', text: "Ultracode can't run here. See app/a.txt" } },
    ]);
    phone.stop();
    h.db.close();
  });

  it("a huddle's own chats stay off the phone's list, whatever is changed on them", async () => {
    const h = setupHarness();
    const guest = h.store.createHuddleChat(h.chat1.id, 'Huddle guest', os.tmpdir());
    const phone = h.listen();
    await h.chats.setOptions(guest.id, { effort: 'low' });
    await h.chats.setOptions(h.chat1.id, { effort: 'low' });
    await vi.waitFor(() => expect(phone.of('chat')).toHaveLength(1));
    expect(phone.of('chat')[0]).toMatchObject({ chatId: String(h.chat1.id) });
    phone.stop();
    h.db.close();
  });

  describe('what a chat is working on', () => {
    it('lists its turn and its tasks, gives one in full, and stops it', async () => {
      const h = setupHarness();
      const url = `/api/v1/chats/${h.chat1.id}/tasks`;
      const read = async () => {
        const r = await h.req('GET', url);
        expect(r.status).toBe(200);
        return (r.body as { data: Record<string, never> & { running: { id: string }[] } }).data;
      };
      expect(await read()).toEqual({ now: expect.any(Number), turn: null, running: [], finished: [], plan: null });

      h.chats.send(h.chat1.id, 'start a background job');
      await vi.waitFor(async () => expect((await read()).running).toHaveLength(1), { timeout: 5000 });
      await vi.waitFor(() => expect(h.chats.isBusy(h.chat1.id)).toBe(false), { timeout: 5000 });
      const work = await read();
      expect(work.running).toEqual([
        {
          id: expect.any(String),
          kind: 'shell',
          title: 'npm test -- --watch',
          background: true,
          startedAt: expect.any(Number),
          doing: null,
          toolUses: null,
          tokens: null,
          agents: null,
        },
      ]);
      const taskId = work.running[0]!.id;
      const one = await h.req('GET', `${url}/detail`, { query: { id: taskId } });
      expect((one.body as { data: unknown }).data).toMatchObject({
        id: taskId,
        now: expect.any(Number),
        command: expect.stringContaining('npm test'),
        asked: null,
        outcome: null,
        endedAt: null,
        steps: [],
        agents: [],
        result: null,
      });

      const stopped = await h.req('POST', `${url}/stop`, { body: { taskId } });
      expect((stopped.body as { data: unknown }).data).toMatchObject({
        running: [],
        finished: [{ id: taskId, title: 'npm test -- --watch', outcome: 'stopped', answered: expect.any(Boolean) }],
      });
      const over = await h.req('GET', `${url}/detail`, { query: { id: taskId } });
      expect((over.body as { data: unknown }).data).toMatchObject({ outcome: 'stopped', endedAt: expect.any(Number) });
      expect((await h.req('POST', `${url}/stop`, { body: { taskId } })).status).toBeGreaterThanOrEqual(400);
      h.chats.closeAll();
      h.db.close();
    });

    it("answers only for that chat's tasks, and only to a well-formed question", async () => {
      const h = setupHarness();
      h.chats.send(h.chat1.id, 'start a background job');
      await vi.waitFor(() => expect(h.chats.isBusy(h.chat1.id)).toBe(false), { timeout: 5000 });
      const { taskId } = h.chats.work(h.chat1.id).running[0]!;
      const mine = `/api/v1/chats/${h.chat1.id}/tasks`;
      const other = `/api/v1/chats/${h.chat2.id}/tasks`;
      expect((await h.req('GET', `${other}/detail`, { query: { id: taskId } })).status).toBe(404);
      expect((await h.req('POST', `${other}/stop`, { body: { taskId } })).status).toBeGreaterThanOrEqual(400);
      expect(h.chats.work(h.chat1.id).running).toHaveLength(1);
      for (const id of ['', 'a b', '../x', 'x'.repeat(201)])
        expect((await h.req('GET', `${mine}/detail`, { query: { id } })).status, id).toBe(400);
      for (const body of [{}, { taskId: 7 }, { taskId: '' }, { taskId: null }])
        expect((await h.req('POST', `${mine}/stop`, { body })).status, JSON.stringify(body)).toBe(400);
      expect((await h.req('GET', `${mine}/detail`, { query: { id: 'unknown' } })).body).toMatchObject({
        ok: false,
        code: 'not_found',
      });
      expect((await h.req('POST', mine, { body: {} })).status).toBe(404);
      h.chats.closeAll();
      h.db.close();
    });

    it('tells a listening phone as it changes, without a number, and keeps none of it for later', async () => {
      const h = setupHarness();
      const phone = h.listen();
      const before = h.service.core.lastSeq;
      h.chats.send(h.chat1.id, 'use a subagent');
      await vi.waitFor(() => expect(phone.of('tasks').length).toBeGreaterThan(0), { timeout: 5000 });
      await vi.waitFor(
        () => {
          const last = phone.of('tasks').at(-1)!.event as { turn: unknown; finished: { kind: string }[] };
          expect(last.turn).toBeNull();
          expect(last.finished.map((f) => f.kind)).toEqual(['agent']);
        },
        { timeout: 5000 },
      );
      for (const line of phone.of('tasks')) expect(line).not.toHaveProperty('seq');
      expect(h.service.core.lastSeq).toBeGreaterThan(before);
      phone.stop();
      // A phone that comes back reads the rest of the stream, not old standings.
      const again: string[] = [];
      const stop = h.service.core.subscribe(
        h.device.id,
        before,
        sink((line) => void again.push(line)),
      );
      expect(again.some((l) => l.includes('"busy"'))).toBe(true);
      expect(again.some((l) => l.includes('"kind":"tasks"'))).toBe(false);
      stop();
      h.db.close();
    });

    it('tells a state again that it told before, when a phone has read another one in between', async () => {
      const h = setupHarness();
      const board = (h.chats as unknown as { board: TaskBoard }).board;
      const doing = async () =>
        ((await h.req('GET', `/api/v1/chats/${h.chat1.id}/tasks`)).body as { data: { turn: { doing: string } } }).data
          .turn.doing;
      const told = (phone: ReturnType<typeof h.listen>) =>
        phone.of('tasks').map((t) => (t.event as { turn: { doing: string } | null }).turn?.doing ?? null);
      const use = () => {
        board.activity(h.chat1.id, { kind: 'tool', tool: 'Bash' });
        h.service.chatEvent(h.chat1.id, { kind: 'tasks' });
      };
      const wait = () => {
        board.activity(h.chat1.id, { kind: 'waiting', tool: 'Bash' });
        h.service.chatEvent(h.chat1.id, { kind: 'tasks' });
      };
      board.turnStarted(h.chat1.id, 'claude');
      const phone = h.listen();
      use();
      await vi.waitFor(() => expect(told(phone)).toEqual(['Running a command']), { timeout: 3000 });
      // Asleep while it asks for an OK; back, it reads that. Allowed, the command runs as it did before.
      phone.stop();
      wait();
      const again = h.listen();
      expect(await doing()).toBe('Waiting for your OK to use Bash');
      use();
      await vi.waitFor(() => expect(told(again)).toEqual(['Running a command']), { timeout: 3000 });
      // The same without a break: it asks for the list just before the next one is told.
      wait();
      expect(await doing()).toBe('Waiting for your OK to use Bash');
      use();
      await vi.waitFor(() => expect(told(again)).toEqual(['Running a command', 'Running a command']), {
        timeout: 3000,
      });
      again.stop();
      h.db.close();
    });

    it('a phone on the relay is still told when the link has no address here', async () => {
      const h = setupHarness();
      const board = (h.chats as unknown as { board: TaskBoard }).board;
      h.service.setRelayOn(true);
      const phone = h.listen();
      board.turnStarted(h.chat1.id, 'claude');
      h.service.chatEvent(h.chat1.id, { kind: 'tasks' });
      // Before it is told, the link looks for its address again, as it does every minute.
      await h.service.apply();
      await vi.waitFor(() => expect(phone.of('tasks')).toHaveLength(1), { timeout: 3000 });
      phone.stop();
      await h.service.close();
      h.db.close();
    });

    it("sends the agents at work first when a workflow has too many, in their order, and says how many aren't sent", async () => {
      const h = setupHarness();
      const board = (h.chats as unknown as { board: TaskBoard }).board;
      board.task(h.chat1.id, 'claude', {
        kind: 'task',
        taskId: 'w',
        status: 'running',
        description: 'Review',
        taskType: 'local_workflow',
        agents: Array.from({ length: 140 }, (_, index) => ({
          index,
          label: `agent ${index}`,
          state: index < 110 ? ('done' as const) : index < 125 ? ('running' as const) : ('waiting' as const),
          endedAt: index < 110 ? 1000 + index : null,
        })),
      });
      const one = await h.req('GET', `/api/v1/chats/${h.chat1.id}/tasks/detail`, { query: { id: 'w' } });
      const { agents, agentsLeftOut } = (
        one.body as { data: { agents: { n: number; label: string; state: string }[]; agentsLeftOut: number } }
      ).data;
      expect(agents).toHaveLength(100);
      expect(agentsLeftOut).toBe(40);
      expect(agents.filter((a) => a.state === 'running')).toHaveLength(15);
      // The latest that ended, and no room for those that wait.
      expect([agents[0]!.label, agents.at(-1)!.label]).toEqual(['agent 25', 'agent 124']);
      // Each says which one it is: the ones sent change as others start and end.
      expect(agents.every((a) => a.label === `agent ${a.n}`)).toBe(true);
      h.db.close();
    });

    it("sends no path of this PC and nothing like a key, in the list or in a task's details", async () => {
      const h = setupHarness();
      const home = os.homedir();
      const key = `sk-${'a1B2'.repeat(10)}`;
      const board = (h.chats as unknown as { board: { task(id: number, p: string, e: object): void } }).board;
      const tell = (e: object) =>
        board.task(h.chat1.id, 'claude', { kind: 'task', taskId: 'w1', status: 'running', ...e });
      tell({
        description: `Reading ${path.join(home, 'secret', 'plans.txt')}`,
        taskType: 'local_workflow',
        doing: `Opening ${path.join(home, 'secret', 'more.txt')}`,
        command: `curl -H "Authorization: Bearer ${key}" ${path.join(home, 'secret', 'x.txt')}`,
        asked: `Use ${key} in ${home}`,
        agents: [
          {
            index: 0,
            label: `Look in ${home}`,
            state: 'done',
            asked: `Use ${key}`,
            result: `It is in ${path.join(home, 'secret', 'y.txt')}`,
          },
        ],
      });
      const list = JSON.stringify((await h.req('GET', `/api/v1/chats/${h.chat1.id}/tasks`)).body);
      const one = JSON.stringify(
        (await h.req('GET', `/api/v1/chats/${h.chat1.id}/tasks/detail`, { query: { id: 'w1' } })).body,
      );
      for (const said of [list, one]) {
        expect(said).not.toContain(key);
        expect(said.replaceAll('\\\\', '\\')).not.toContain(home);
        expect(said).toContain('secret/plans.txt');
      }
      expect(one).toContain('secret/y.txt');
      h.db.close();
    });
  });
});

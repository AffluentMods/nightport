// One rule for private files on every way a phone gets a file: the lists, the search, a preview, a download
// and an attachment, in a chat's workspace and in its own folder. The PC's own window keeps its own rule. Every file
// here is made up and holds one plain word.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatFolders } from '../../electron/chat/folders';
import { LinkService } from '../../electron/link/service';
import type { Logger } from '../../electron/log';
import type { Result } from '../../electron/shared/types';
import { Attachments } from '../../electron/store/attachments';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';

const PRIVATE = [
  '.env',
  '.env.production',
  '.envrc',
  '.npmrc',
  '.netrc',
  '.pypirc',
  '.git-credentials',
  '.credentials.json',
  'credentials.json',
  'auth.json',
  'oauth_creds.json',
  'server.pem',
  'Server.KEY',
  'key.properties',
  'google-services.json',
  'GoogleService-Info.plist',
  'service-account.json',
  'client_secret_demo.json',
  'release.keystore',
  'upload.jks',
  'cert.p12',
  'id_ed25519',
];
const ORDINARY = ['README.md', '.env.example', 'id_ed25519.pub', 'keyboard.ts', 'monkey.json'];
const CLOSED = 'That file may hold a key or a sign-in, so Nightport keeps it closed.';

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

let tmp: string;
let project: string;
let codexRoot: string;
let folders: ChatFolders;
let attachments: Attachments;
let chatId: number;
let chatDir: string;
let phone: (
  path: string,
  remote?: boolean,
  query?: Record<string, string>,
) => ReturnType<LinkService['core']['handle']>;
let called: string[];
let close: () => void;

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'np-private-files-'));
  project = path.join(tmp, 'project');
  codexRoot = path.join(tmp, 'data', 'codex-accounts');
  mkdirSync(path.join(project, 'app', 'deep'), { recursive: true });
  mkdirSync(path.join(project, 'src', 'secrets'), { recursive: true });
  mkdirSync(path.join(project, '.aws'), { recursive: true });
  mkdirSync(path.join(codexRoot, 'demo'), { recursive: true });
  const db = openDatabase(path.join(tmp, 'db.sqlite'));
  close = () => db.close();
  const store = new Store(db);
  attachments = new Attachments(db);
  folders = new ChatFolders({
    root: path.join(tmp, 'vault'),
    store,
    history: new History(db),
    attachments,
    log,
    secretDirs: [path.join(tmp, 'data', 'keys'), codexRoot],
    accountDirs: [path.join(tmp, 'data', 'claude-accounts')],
  });
  chatId = store.createChat(store.addProject(project, 'Harbor').id, 'Docks', 'claude').id;
  chatDir = folders.ensure(chatId);
  for (const dir of [project, path.join(project, 'app', 'deep'), path.join(chatDir, 'artifacts')])
    for (const name of [...PRIVATE, ...ORDINARY]) writeFileSync(path.join(dir, name), 'word');
  writeFileSync(path.join(project, '.aws', 'config'), 'word');
  writeFileSync(path.join(project, 'src', 'secrets', 'redactor.ts'), 'word');
  writeFileSync(path.join(codexRoot, 'demo', 'config.toml'), 'word');

  // What the handlers do for a phone (electron/ipc/handlers.ts), with the real folders behind them.
  type In = { chatId: number; path: string; dir?: string; query?: string; max: number };
  const handlers: Record<string, (i: In) => unknown> = {
    'chatFiles:list': (i) => folders.list(i.chatId),
    'chatFiles:preview': (i) => folders.previewFile(folders.viewable(i.chatId, i.path, false)),
    'chatFiles:bytes': (i) => {
      const data = readFileSync(folders.viewable(i.chatId, i.path));
      return { name: path.basename(i.path), mime: 'application/octet-stream', size: data.length, data };
    },
    'chatFiles:workspaceList': (i) => folders.workspaceList(i.chatId, i),
    'chatFiles:workspacePreview': (i) => folders.workspacePreview(i.chatId, i.path),
    'chatFiles:workspaceBytes': (i) => folders.workspaceBytes(i.chatId, i.path, i.max),
    'chats:messagePage': () => ({
      chat: { id: chatId, provider: 'claude', profileId: null, title: 'Docks', projectId: 1, createdAt: '' },
      more: false,
      messages: [
        {
          type: 'message',
          id: 1,
          author: 'affluent',
          kind: 'text',
          text: 'two files',
          createdAt: '2026-12-03 10:00:00',
          attachments: [
            { id: 91, name: 'release.keystore', path: 'artifacts/release.keystore', mime: '' },
            { id: 92, name: 'README.md', path: 'artifacts/README.md', mime: 'text/markdown' },
          ],
        },
      ],
    }),
    'chats:activity': () => [],
    'profiles:list': () => [],
    'recording:get': () => ({ on: false, level: 'strict', salt: 'x' }),
  };
  const saved = new Map<string, unknown>();
  const kept = new Map<string, string | null>();
  called = [];
  const service = new LinkService({
    settings: {
      getSetting: <T>(k: string, f: T) => (saved.has(k) ? (structuredClone(saved.get(k)) as T) : f),
      setSetting: (k, v) => void saved.set(k, structuredClone(v)),
    },
    secrets: { get: (n) => kept.get(n) ?? null, set: (n, v) => void kept.set(n, v) },
    call: async (channel, input): Promise<Result<unknown>> => {
      called.push(channel);
      try {
        return { ok: true, data: await handlers[channel]!(input as In) };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    },
    log: { info: () => undefined, warn: () => undefined },
    notify: () => undefined,
    appVersion: '0.0.0',
    edition: 'public',
    interfaces: () => ({}),
    port: 0,
  });
  const pair = () => {
    const paired = service.core.pair('192.0.2.10', {
      token: service.core.newToken().value,
      deviceName: 'Demo phone',
      platform: 'android',
    });
    return (paired.body as { data: { deviceId: string } }).data.deviceId;
  };
  let device = '';
  let calls = 0;
  phone = (p, remote = false, query = {}) => {
    // One phone may ask 120 times a minute: after 100, another one.
    if (calls++ % 100 === 0) device = pair();
    return service.core.handle(device, { method: 'GET', path: p, remote, query });
  };
});

afterEach(() => {
  close();
  rmSync(tmp, { recursive: true, force: true });
});

const names = (r: Awaited<ReturnType<typeof phone>>) => {
  const data = (r.body as { data: { entries?: { name: string }[] } | { name: string }[] }).data;
  return (Array.isArray(data) ? data : data.entries!).map((e) => e.name).sort();
};
const sorted = (list: string[]) => [...list].sort();

describe('private files and the phone', () => {
  it('lists and finds only ordinary files in the workspace', async () => {
    const top = await phone(`/api/v1/chats/${chatId}/files`, false, { scope: 'workspace' });
    expect(top.status).toBe(200);
    expect(names(top)).toEqual(sorted([...ORDINARY, 'app', 'src']));
    const deep = await phone(`/api/v1/chats/${chatId}/files`, false, { scope: 'workspace', dir: 'app/deep' });
    expect(names(deep)).toEqual(sorted(ORDINARY));
    // A search goes through every folder.
    const found = await phone(`/api/v1/chats/${chatId}/files`, false, { scope: 'workspace', q: '.' });
    expect(new Set(names(found))).toEqual(new Set([...ORDINARY, 'redactor.ts']));
    await expect(folders.workspaceList(chatId, { dir: '.aws' })).rejects.toThrow(/keeps it closed/);
  });

  it("lists only ordinary files of the chat's own folder", async () => {
    expect(names(await phone(`/api/v1/chats/${chatId}/files`))).toEqual(sorted(ORDINARY));
  });

  it.each([false, true])('previews and downloads none by an id made by hand (relay: %s)', async (remote) => {
    const ids = PRIVATE.flatMap((n) => [
      `w${chatId}.${b64(n)}`,
      `w${chatId}.${b64(`app/deep/${n}`)}`,
      `c${chatId}.${b64(`artifacts/${n}`)}`,
    ]);
    for (const id of [...ids, `w${chatId}.${b64('.aws/config')}`])
      for (const end of ['', '/preview'])
        expect(
          await phone(`/api/v1/attachments/${id}${end}`, remote),
          Buffer.from(id.split('.')[1]!, 'base64url') + end,
        ).toMatchObject({ status: 400, body: { error: CLOSED } });
    // Refused before anything is asked of the PC's files.
    expect(called.filter((c) => c.startsWith('chatFiles:'))).toEqual([]);
    for (const id of [
      `w${chatId}.${b64('src/secrets/redactor.ts')}`,
      ...ORDINARY.flatMap((n) => [`w${chatId}.${b64(n)}`, `c${chatId}.${b64(`artifacts/${n}`)}`]),
    ]) {
      const r = await phone(`/api/v1/attachments/${id}`, remote);
      expect(r.status).toBe(200);
      expect(r.file?.data.toString()).toBe('word');
    }
  });

  it('keeps the name of a private attachment in its message, never the file', async () => {
    expect(JSON.stringify((await phone(`/api/v1/chats/${chatId}/messages`)).body)).toContain('release.keystore');
    for (const end of ['', '/preview'])
      expect(await phone(`/api/v1/attachments/91${end}`)).toMatchObject({ status: 400, body: { error: CLOSED } });
    expect((await phone('/api/v1/attachments/92')).file?.data.toString()).toBe('word');
  });

  it("the folders refuse on their own too, whatever asks and whatever a link's name says", () => {
    for (const n of PRIVATE) {
      expect(() => folders.workspaceBytes(chatId, n, 100), n).toThrow(CLOSED);
      expect(() => folders.workspacePreview(chatId, n), n).toThrow(CLOSED);
      expect(() => folders.viewable(chatId, `artifacts/${n}`), n).toThrow(CLOSED);
      expect(() => folders.viewable(chatId, path.join(project, n)), n).toThrow(CLOSED);
    }
    expect(folders.viewable(chatId, path.join(project, 'README.md'))).toBe(path.join(project, 'README.md'));
    // A plain name that leads into a key folder (a junction needs no rights on Windows).
    symlinkSync(path.join(project, '.aws'), path.join(project, 'plain'), 'junction');
    expect(() => folders.viewable(chatId, path.join(project, 'plain', 'config'))).toThrow(CLOSED);
    expect(() => folders.workspaceBytes(chatId, 'plain/config', 100)).toThrow(CLOSED);
  });
});

describe("private files and the PC's own window", () => {
  it("still opens and attaches a project's own files there, but never .env", () => {
    const pem = path.join(project, 'server.pem');
    expect(folders.viewable(chatId, pem, true)).toBe(pem);
    expect(folders.viewable(chatId, 'artifacts/key.properties', true)).toContain('key.properties');
    expect(folders.importFile(chatId, pem).name).toBe('server.pem');
    expect(() => folders.viewable(chatId, path.join(project, '.env'), true)).toThrow(CLOSED);
    expect(() => folders.importFile(chatId, path.join(project, '.env'))).toThrow(/can't be attached/);
  });

  it("keeps a Codex account's folder closed whole", () => {
    const file = path.join(codexRoot, 'demo', 'config.toml');
    expect(folders.refused(file)).toMatch(/keys and sign-ins/);
    expect(() => folders.viewable(chatId, file, true)).toThrow(CLOSED);
    expect(() => folders.importFile(chatId, file)).toThrow(/keys and sign-ins/);
    symlinkSync(path.join(codexRoot, 'demo'), path.join(project, 'elsewhere'), 'junction');
    expect(folders.refused(path.join(project, 'elsewhere', 'config.toml'))).not.toBeNull();
  });

  it('the app gives the folders every account root', () => {
    const main = path.join(__dirname, '..', '..', 'electron', 'main.ts');
    expect(existsSync(main)).toBe(true);
    const made = /new ChatFolders\(\{([\s\S]*?)\n {4}\}\);/.exec(
      readFileSync(main, 'utf8').replace(/\r\n/g, '\n'),
    )![1]!;
    for (const root of ['codexAccounts.root', 'claudeAccounts.root', '...secretDirs']) expect(made).toContain(root);
  });
});

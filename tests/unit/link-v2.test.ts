import { beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPair } from '../../electron/link/noise';
import { LinkService } from '../../electron/link/service';
import type { Device } from '../../electron/remote/devices';
import type { Result } from '../../electron/shared/types';

const otherSecrets = new Map<string, string | null>();

// The phone API's version 2, through the service and its core with no transport: a chat's files
// and their previews, one message to several chats, and what hello says.
let settings: Map<string, unknown>;
let secret: string | null;
let calls: { channel: string; input: unknown }[];
let handlers: Record<string, (input: never) => unknown>;
let scaled: number[];

const ok = (data: unknown): Result<unknown> => ({ ok: true, data });
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 3)]);
const dataUrl = (b: Buffer) => `data:image/png;base64,${b.toString('base64')}`;

function make(extra: Partial<ConstructorParameters<typeof LinkService>[0]> = {}) {
  return new LinkService({
    settings: {
      getSetting: <T>(k: string, f: T) => (settings.has(k) ? (structuredClone(settings.get(k)) as T) : f),
      setSetting: (k, v) => void settings.set(k, structuredClone(v)),
    },
    secrets: {
      // The certificate's key is the one these tests look at; any other secret is kept by its name.
      get: (n) => (n === 'link' ? secret : (otherSecrets.get(n) ?? null)),
      set: (n, v) => void (n === 'link' ? (secret = v) : otherSecrets.set(n, v)),
    },
    call: (channel, input) => {
      calls.push({ channel, input });
      const h = handlers[channel];
      if (!h) return undefined;
      try {
        return Promise.resolve(ok(h(input as never)));
      } catch (e) {
        return Promise.resolve({ ok: false, error: (e as Error).message } as Result<unknown>);
      }
    },
    log: { info: () => undefined, warn: () => undefined },
    notify: () => undefined,
    appVersion: '0.0.0',
    edition: 'public',
    interfaces: () => ({}),
    port: 0,
    scaleImage: (data, maxSide) => {
      scaled.push(maxSide);
      return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), data.subarray(0, 8)]);
    },
    ...extra,
  });
}

const chat = {
  id: 7,
  projectId: 1,
  title: 'Docks',
  provider: 'claude',
  profileId: null,
  createdAt: '2026-12-03 09:00:00',
};
const message = {
  type: 'message',
  id: 2,
  ord: 2,
  author: 'affluent',
  model: null,
  kind: 'text',
  text: 'see the file',
  providerMessageId: null,
  createdAt: '2026-12-03 10:00:00',
  attachments: [
    { id: 9, chatId: 7, messageId: 2, name: 'shot.png', path: 'files/shot.png', mime: 'image/png', size: 72 },
  ],
};

beforeEach(() => {
  settings = new Map();
  secret = null;
  calls = [];
  scaled = [];
  handlers = {
    'chats:activity': () => [],
    'profiles:list': () => [],
    'recording:get': () => ({ on: true, level: 'strict', salt: 'never-sent-to-a-phone' }),
    'chats:messagePage': () => ({ chat, messages: [message], more: false }),
    'chatFiles:preview': ({ path }: { path: string }) => {
      if (path.endsWith('.png')) return { kind: 'image', dataUrl: dataUrl(PNG), size: PNG.length };
      if (path.endsWith('.md')) return { kind: 'markdown', text: '# Notes', size: 7 };
      if (path.endsWith('.env'))
        throw new Error('That file may hold a key or a sign-in, so Nightport keeps it closed.');
      return { kind: 'none', reason: 'No preview for this type of file.', size: 1 };
    },
    'chatFiles:bytes': ({ path, max }: { path: string; max: number }) => {
      const size = path.endsWith('big.zip') ? 11 * 1024 * 1024 : 5;
      const mime = path.endsWith('.png') ? 'image/png' : 'application/zip';
      return { name: path.split('/').pop(), mime, size, data: size > max ? null : Buffer.alloc(size, 1) };
    },
    'broadcast:start': ({ dispatchId, chatIds }: { dispatchId: string; chatIds: number[] }) => ({
      dispatchId,
      text: 'hi',
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      rows: chatIds.map((chatId, i) => ({
        chatId,
        projectId: 1,
        title: `Chat ${chatId}`,
        provider: 'claude',
        attempt: 1,
        phase: i === 0 ? 'streaming' : 'failed',
        ...(i === 0 ? {} : { reason: 'C:\\Users\\demo\\secret\\place is busy' }),
        updatedAt: 1,
      })),
    }),
  };
});

/** A phone on the service's core, and a way to call it as the HTTPS front or the relay would. */
function phone(service: LinkService, identityKey?: string) {
  const r = service.core.pair('192.0.2.10', {
    token: service.core.newToken().value,
    deviceName: 'Demo phone',
    platform: 'android',
    ...(identityKey ? { identityKey } : {}),
  });
  const deviceId = (r.body as { data?: { deviceId: string } }).data?.deviceId ?? '';
  const get = (path: string, remote = false) => service.core.handle(deviceId, { method: 'GET', path, remote });
  const post = (path: string, body: unknown) =>
    service.core.handle(deviceId, { method: 'POST', path, json: async () => body });
  return { deviceId, get, post, status: r.status };
}

describe('the phone API, version 2', () => {
  it('hello says the link is version 2, that the relay protocol is 1, and whether Recording mode is on', async () => {
    const service = make();
    const p = phone(service);
    const hello = await p.get('/api/v1/hello');
    expect(hello.body).toMatchObject({
      ok: true,
      data: { contracts: { profiles: 1, events: 1, pairing: 1, relay: 1, link: 3 }, recording: true },
    });
    // The switch only: never the salt the masking is made with.
    expect(JSON.stringify(hello.body)).not.toContain('never-sent');
    handlers['recording:get'] = () => ({ on: false, level: 'strict', salt: 'x' });
    expect((await p.get('/api/v1/hello')).body).toMatchObject({ data: { recording: false } });
  });

  it('a message attachment the phone was told of can be fetched, whole or as a scaled preview', async () => {
    const service = make();
    const p = phone(service);
    // Not known until the phone has read the chat's messages: its own code, so the phone knows to
    // read them again (not_found also means "no preview", which would be the wrong thing to say).
    expect(await p.get('/api/v1/attachments/9')).toMatchObject({ status: 404, body: { code: 'unknown_file' } });
    expect(await p.get('/api/v1/attachments/9/preview')).toMatchObject({ status: 404, body: { code: 'unknown_file' } });
    await p.get('/api/v1/chats/7/messages');
    const whole = await p.get('/api/v1/attachments/9');
    expect(whole).toMatchObject({
      status: 200,
      body: { ok: true, data: { name: 'shot.png', mime: 'image/png', bytes: 5 } },
    });
    expect(whole.file?.data.length).toBe(5);
    // Asked through the desktop's own Files handler, by chat and the path in its folder.
    expect(calls.find((c) => c.channel === 'chatFiles:bytes')?.input).toMatchObject({
      chatId: 7,
      path: 'files/shot.png',
    });
    const preview = await p.get('/api/v1/attachments/9/preview');
    expect(preview.body).toMatchObject({ ok: true, data: { name: 'shot.jpg', mime: 'image/jpeg' } });
    expect(preview.file?.data.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(scaled).toEqual([1600]);
  });

  it("a chat's own files go by an id made of the chat and the path; nothing outside its folder, and never a key", async () => {
    const service = make();
    const p = phone(service);
    const id = (chatId: number, path: string) => `c${chatId}.${Buffer.from(path).toString('base64url')}`;
    const notes = await p.get(`/api/v1/attachments/${id(7, 'artifacts/notes.md')}/preview`);
    expect(notes.body).toMatchObject({ ok: true, data: { name: 'notes.md', mime: 'text/plain; charset=utf-8' } });
    expect(notes.file?.data.toString()).toBe('# Notes');
    expect((await p.get(`/api/v1/attachments/${id(7, 'artifacts/out.zip')}`)).status).toBe(200);
    expect(await p.get(`/api/v1/attachments/${id(7, 'artifacts/out.zip')}/preview`)).toMatchObject({ status: 404 });
    // The desktop's refusal comes back as a plain sentence.
    expect(await p.get(`/api/v1/attachments/${id(7, 'files/.env')}/preview`)).toMatchObject({
      status: 400,
      body: { error: 'That file may hold a key or a sign-in, so Nightport keeps it closed.' },
    });
    // Only the chat's own folder: no other folder of its, no way up, no absolute path.
    for (const path of ['logs/run.log', 'files/../../secrets.txt', 'C:\\Users\\demo\\notes.txt', '/etc/hosts'])
      expect((await p.get(`/api/v1/attachments/${id(7, path)}`)).status).toBe(404);
    expect((await p.get('/api/v1/attachments/not-an-id')).status).toBe(404);
  });

  it('over the relay a picture comes only as its preview, and another file up to 10 MB', async () => {
    const service = make();
    const p = phone(service);
    await p.get('/api/v1/chats/7/messages');
    const id = (path: string) => `c7.${Buffer.from(path).toString('base64url')}`;
    expect(await p.get('/api/v1/attachments/9', true)).toMatchObject({
      status: 400,
      body: { error: 'Away from home a picture comes as its preview. Ask for the preview.' },
    });
    expect((await p.get('/api/v1/attachments/9/preview', true)).status).toBe(200);
    expect((await p.get(`/api/v1/attachments/${id('artifacts/out.zip')}`, true)).status).toBe(200);
    expect(await p.get(`/api/v1/attachments/${id('artifacts/big.zip')}`, true)).toMatchObject({
      status: 413,
      body: { code: 'too_large', error: 'That file is over 10 MB. Get it on your home network.' },
    });
    // On the home network the same file comes whole.
    expect((await p.get(`/api/v1/attachments/${id('artifacts/big.zip')}`)).file?.data.length).toBe(11 * 1024 * 1024);
    // A preview that is still over 2 MB is refused rather than sent.
    const big = make({ scaleImage: () => Buffer.alloc(3 * 1024 * 1024) });
    const q = phone(big);
    await q.get('/api/v1/chats/7/messages');
    expect(await q.get('/api/v1/attachments/9/preview')).toMatchObject({ status: 413, body: { code: 'too_large' } });
  });

  it("one message goes to several chats by the desktop's own broadcast, at most 12", async () => {
    const service = make();
    const p = phone(service);
    const sent = await p.post('/api/v1/broadcast', { chatIds: ['7', '8'], text: 'Ship it' });
    const start = calls.find((c) => c.channel === 'broadcast:start')!.input as {
      dispatchId: string;
      chatIds: number[];
    };
    expect(start).toMatchObject({ chatIds: [7, 8], text: 'Ship it' });
    expect(start.dispatchId).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent).toEqual({
      status: 200,
      body: {
        ok: true,
        data: [
          { chatId: '7', status: 'sent' },
          // A reason that names a path on the PC is replaced by a plain sentence.
          { chatId: '8', status: 'failed', error: 'It could not be sent.' },
        ],
      },
    });
    const many = Array.from({ length: 13 }, (_, i) => String(i + 1));
    expect((await p.post('/api/v1/broadcast', { chatIds: many, text: 'x' })).status).toBe(400);
    expect((await p.post('/api/v1/broadcast', { chatIds: [], text: 'x' })).status).toBe(400);
    expect((await p.post('/api/v1/broadcast', { chatIds: ['7'], text: '' })).status).toBe(400);
  });

  it("a chat's own files are listed newest first, each with the id to fetch it by, and no path of the PC's", async () => {
    handlers['chatFiles:list'] = () => ({
      folder: 'C:\\Users\\demo\\Nightport\\chats\\Docks (7)',
      artifacts: [
        { path: 'artifacts\\plan.md', name: 'plan.md', size: 30, modifiedAt: '2026-12-03 10:00:00' },
        { path: 'artifacts/shots/after.png', name: 'after.png', size: 900, modifiedAt: '2026-12-03 12:00:00' },
      ],
      files: [{ path: 'files/brief.pdf', name: 'brief.pdf', size: 4000, modifiedAt: '2026-12-03 11:00:00' }],
      // Files the chat wrote elsewhere on the PC are not a phone's to fetch.
      made: [
        {
          path: 'C:\\Users\\demo\\projects\\harbor\\src\\dock.ts',
          name: 'dock.ts',
          size: 1,
          modifiedAt: '2026-12-03 13:00:00',
        },
      ],
    });
    const service = make();
    const p = phone(service);
    const listed = await p.get('/api/v1/chats/7/files');
    const id = (path: string) => `c7.${Buffer.from(path).toString('base64url')}`;
    expect(listed).toEqual({
      status: 200,
      body: {
        ok: true,
        data: [
          {
            id: id('artifacts/shots/after.png'),
            name: 'after.png',
            mime: 'image/png',
            bytes: 900,
            at: Date.parse('2026-12-03T12:00:00Z'),
          },
          {
            id: id('files/brief.pdf'),
            name: 'brief.pdf',
            mime: 'application/pdf',
            bytes: 4000,
            at: Date.parse('2026-12-03T11:00:00Z'),
          },
          {
            id: id('artifacts/plan.md'),
            name: 'plan.md',
            mime: 'text/markdown',
            bytes: 30,
            at: Date.parse('2026-12-03T10:00:00Z'),
          },
        ],
      },
    });
    expect(JSON.stringify(listed.body)).not.toContain('Users');
    // Each id fetches: the listing and the download agree on the path.
    expect((await p.get(`/api/v1/attachments/${id('artifacts/plan.md')}/preview`)).file?.data.toString()).toBe(
      '# Notes',
    );
    // At most 200, the newest.
    handlers['chatFiles:list'] = () => ({
      folder: 'x',
      artifacts: Array.from({ length: 250 }, (_, i) => ({
        path: `artifacts/f${i}.txt`,
        name: `f${i}.txt`,
        size: 1,
        modifiedAt: `2026-12-03 10:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`,
      })),
      files: [],
      made: [],
    });
    const many = (await p.get('/api/v1/chats/7/files')).body as { data: { name: string }[] };
    expect(many.data).toHaveLength(200);
    expect(many.data[0]!.name).toBe('f249.txt');
  });

  it("pairing may carry the phone's identity key, kept with the phone; a bad one is refused", () => {
    const service = make();
    const key = Buffer.from(generateKeyPair().publicKey).toString('base64url');
    const p = phone(service, key);
    expect(Buffer.from(service.devices.identityKey(p.deviceId)!).toString('base64url')).toBe(key);
    expect((settings.get('linkDevices') as Device[])[0]).toMatchObject({ identityKey: key });
    // A phone paired without one has none, and so gets no relay session.
    expect(service.devices.identityKey(phone(service).deviceId)).toBeNull();
    expect(phone(service, 'too-short').status).toBe(400);
  });

  it('there is no relay unless an address and a sign-in were given', async () => {
    const service = make();
    expect(service.relayStatus()).toEqual({ state: 'off', phones: 0, reason: null });
    expect(() => service.setRelay(true)).toThrow('not set up in this build');
    // Given both, it is made on demand and stops trying when there is no sign-in.
    const withRelay = make({
      relay: { url: 'ws://127.0.0.1:9', token: async () => null, pcKey: generateKeyPair() },
    });
    withRelay.setRelay(true);
    await new Promise((r) => setTimeout(r, 30));
    expect(withRelay.relayStatus()).toMatchObject({
      state: 'stopped',
      reason: 'Sign in to use the phone app away from home.',
    });
    expect(withRelay.setRelay(false)).toEqual({ state: 'off', phones: 0, reason: null });
    await withRelay.close();
  });
});

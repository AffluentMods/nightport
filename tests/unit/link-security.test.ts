import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ChatFolders, refusedSource } from '../../electron/chat/folders';
import { LinkCore, MAX_UPLOAD_BYTES, type LinkApi } from '../../electron/link/core';
import { LinkServer } from '../../electron/link/server';
import { makeLinkCert } from '../../electron/link/cert';
import https from 'node:https';
import {
  REKEY_AFTER_MS,
  SealedChannel,
  decodeInner,
  encodeBytes,
  encodeJson,
  handshakeFrame,
  readHandshakeFrame,
  type Inner,
} from '../../electron/link/frame';
import { Handshake, generateKeyPair, linkPrologue } from '../../electron/link/noise';
import { phoneInput, phoneText } from '../../electron/link/phone-safe';
import { RelayClient, type RelaySocket } from '../../electron/link/relay';
import { RelayFront } from '../../electron/link/relay-front';
import { LinkService, phoneGraph } from '../../electron/link/service';
import { Devices, type Device } from '../../electron/remote/devices';
import { Attachments } from '../../electron/store/attachments';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { startFakeRelay, type FakeRelay } from '../fakes/fake-relay';

const PC_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const DEVICE = 'abcdefghijkl';
const silent = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);

const cleanups: (() => void)[] = [];
let relay: FakeRelay | null = null;
let front: RelayFront | null = null;

afterEach(async () => {
  front?.dispose();
  front = null;
  await relay?.close();
  relay = null;
  while (cleanups.length) {
    try {
      cleanups.pop()!();
    } catch {
      // ignore
    }
  }
});

const until = async (ok: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

function makeFakeSocket(): {
  socket: RelaySocket;
  sentText: unknown[];
  sentBinary: Uint8Array[];
  deliverText(v: unknown): void;
  deliverBinary(b: Uint8Array): void;
  closeSocket(code?: number): void;
} {
  const sentText: unknown[] = [];
  const sentBinary: Uint8Array[] = [];
  const socket: RelaySocket = {
    binaryType: 'arraybuffer',
    readyState: 1,
    send(data) {
      if (typeof data === 'string') sentText.push(JSON.parse(data));
      else sentBinary.push(new Uint8Array(data));
    },
    close() {
      (socket as { readyState: number }).readyState = 3;
    },
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  };
  return {
    socket,
    sentText,
    sentBinary,
    deliverText: (v) => socket.onmessage?.({ data: JSON.stringify(v) }),
    deliverBinary: (b) => socket.onmessage?.({ data: b }),
    closeSocket: (code = 1006) => {
      (socket as { readyState: number }).readyState = 3;
      socket.onclose?.({ code });
    },
  };
}

function makeStubApi(over: Partial<LinkApi> = {}): LinkApi {
  return {
    hello: () => ({ ok: true }),
    projects: async () => [],
    chats: async () => [],
    messages: async () => ({ messages: [], more: false }),
    send: async () => ({ chatId: '1', queued: false }),
    stop: async () => null,
    permission: async () => null,
    createChat: async () => ({}),
    upload: async (_c, name, mime, data) => ({ attachmentId: '1', name, mime, bytes: data.length }),
    huddles: async () => [],
    huddleSay: async () => null,
    huddleFinish: async () => null,
    startHuddle: async () => ({}),
    profiles: async () => ({ connections: [], profiles: [], crews: [] }),
    brain: async () => ({
      nodes: [],
      edges: [],
      generatedAt: 0,
      activity: {},
      assistant: { hasKey: false, spent: 0, cap: null },
    }),
    brainNode: async () => ({ node: {}, excerpt: null, outline: [], neighbors: [] }),
    brainAsk: async () => ({ text: '', model: 'haiku', costUsd: 0, spentThisMonth: 0 }),
    file: async () => ({ name: 'a.txt', mime: 'text/plain', data: Buffer.from('hi') }),
    broadcast: async () => [],
    files: async () => [],
    ...over,
  };
}

describe('F1: chat folders block .env, trailing dots/spaces, ADS, and symlinks/junctions', () => {
  it('refusedSource rejects trailing spaces/dots, NTFS ADS, and symlink targets to .env', () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'np-sec-f1-'));
    cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));
    const envFile = path.join(tmp, '.env');
    writeFileSync(envFile, 'DEMO=1\n');

    expect(refusedSource(path.join(tmp, '.env '))).not.toBeNull();
    expect(refusedSource(path.join(tmp, '.env.'))).not.toBeNull();
    // An NTFS stream on Windows; elsewhere a colon is part of an ordinary name.
    if (process.platform === 'win32') expect(refusedSource(path.join(tmp, '.env::$DATA'))).not.toBeNull();
    else expect(refusedSource(path.join(tmp, 'notes:1.txt'))).toBeNull();
    expect(refusedSource(path.join(tmp, '.ENV'))).not.toBeNull();

    // A directory junction inside tmp pointing to a folder containing .env (or a file symlink if permitted).
    const secretDir = path.join(tmp, 'secret-dir');
    mkdirSync(secretDir);
    writeFileSync(path.join(secretDir, 'cred.txt'), 'secret');
    const linkDir = path.join(tmp, 'innocent-link');
    symlinkSync(secretDir, linkDir, 'junction');
    expect(refusedSource(path.join(linkDir, 'cred.txt'), undefined, [secretDir])).not.toBeNull();
  });

  it('walk() omits .env and escaping junctions, and viewable() blocks relative .env and trailing-space bypasses', async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'np-sec-folders-'));
    const db = openDatabase(path.join(tmp, 'db.sqlite'));
    cleanups.push(() => {
      db.close();
      rmSync(tmp, { recursive: true, force: true });
    });
    const store = new Store(db);
    const history = new History(db);
    const root = path.join(tmp, 'vault');
    const projectDir = path.join(tmp, 'proj');
    const outsideDir = path.join(tmp, 'outside-secret');
    mkdirSync(root, { recursive: true });
    mkdirSync(projectDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    writeFileSync(path.join(outsideDir, 'private.txt'), 'never leak me\n');

    const project = store.addProject(projectDir, 'Proj');
    const chat = store.createChat(project.id, 'Security check', 'claude');
    const folders = new ChatFolders({ root, store, history, attachments: new Attachments(db), log: silent });
    const chatDir = folders.ensure(chat.id);
    const artifacts = path.join(chatDir, 'artifacts');
    writeFileSync(path.join(artifacts, 'ok.txt'), 'ok\n');
    writeFileSync(path.join(artifacts, '.env'), 'SECRET=1\n');
    symlinkSync(outsideDir, path.join(artifacts, 'escape-dir'), 'junction');

    const listed = await folders.list(chat.id);
    expect(listed.artifacts.map((a) => a.name)).toEqual(['ok.txt']);
    expect(() => folders.viewable(chat.id, 'artifacts/.env')).toThrow(/key or a sign-in|closed/i);
    expect(() => folders.viewable(chat.id, 'artifacts/.env ')).toThrow(/key or a sign-in|closed|folder/i);
    expect(() => folders.viewable(chat.id, 'artifacts/.env.')).toThrow(/key or a sign-in|closed|folder/i);
    expect(() => folders.viewable(chat.id, 'artifacts/.env::$DATA')).toThrow(/folder|key or a sign-in|closed/i);
    expect(() => folders.preview(chat.id, 'artifacts/.env')).toThrow(/key or a sign-in|closed/i);

    // Deeper down the same holds: a nested .env and a link are left out, the file beside them isn't.
    mkdirSync(path.join(artifacts, 'deep', 'er'), { recursive: true });
    writeFileSync(path.join(artifacts, 'deep', 'er', 'kept.txt'), 'ok\n');
    writeFileSync(path.join(artifacts, 'deep', 'er', '.env.local'), 'SECRET=1\n');
    symlinkSync(outsideDir, path.join(artifacts, 'deep', 'out'), 'junction');
    expect((await folders.list(chat.id)).artifacts.map((x) => x.path).sort()).toEqual([
      'artifacts/deep/er/kept.txt',
      'artifacts/ok.txt',
    ]);

    // A file outside the chat's places: the PC's own viewer shows it, the phone link doesn't,
    // and a key or .env stays closed either way.
    const outside = path.join(outsideDir, 'private.txt');
    writeFileSync(path.join(outsideDir, '.env'), 'SECRET=1\n');
    expect(() => folders.viewable(chat.id, outside)).toThrow(/chat's project/);
    expect(folders.viewable(chat.id, outside, true)).toBe(outside);
    expect(await folders.previewFile(folders.viewable(chat.id, outside, true))).toMatchObject({ kind: 'text' });
    expect(() => folders.viewable(chat.id, path.join(outsideDir, '.env'), true)).toThrow(/key or a sign-in/);
  });
});

describe('F2: relay upload slot cleanup, timeout recovery, and hourly cap accounting', () => {
  it('failed or timed-out relay uploads free their slots so subsequent uploads still succeed', async () => {
    relay = await startFakeRelay();
    const pcKey = generateKeyPair();
    const phoneKey = generateKeyPair();
    let stored: Device[] = [];
    const devices = new Devices({ load: () => stored, save: (d) => (stored = d) });
    const { device, key } = devices.pair('Phone', Buffer.from(phoneKey.publicKey).toString('base64url'));
    const core = new LinkCore({ devices, api: makeStubApi(), log: silent, pcName: () => 'PC', pcId: () => PC_ID });
    front = new RelayFront({
      url: relay.url,
      token: async () => 'good-token',
      pcId: PC_ID,
      pcKey,
      core,
      devices,
      log: silent,
    });
    front.start();
    await until(() => front!.status().state === 'online');

    // Connect stand-in phone over fake relay.
    const hs = new Handshake({
      pattern: 'KK',
      initiator: true,
      prologue: linkPrologue(PC_ID, device.id),
      s: phoneKey,
      rs: pcKey.publicKey,
    });
    const ws = new WebSocket(relay.url);
    ws.binaryType = 'arraybuffer';
    let channel: SealedChannel | null = null;
    const inbox: Inner[] = [];
    ws.onopen = () =>
      ws.send(JSON.stringify({ type: 'auth', token: 'good-token', role: 'phone', pc: PC_ID, device: device.id }));
    ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') return;
      const bytes = new Uint8Array(ev.data as ArrayBuffer);
      if (!channel) {
        hs.readMessage(readHandshakeFrame(bytes));
        const r = hs.result();
        channel = new SealedChannel(r.send, r.receive);
        return;
      }
      const m = channel.open(bytes);
      if (m && m !== 'closed') inbox.push(decodeInner(m));
    };
    cleanups.push(() => ws.close());
    await until(() => ws.readyState === 1);
    await new Promise((r) => setTimeout(r, 40));
    ws.send(handshakeFrame(hs.writeMessage()) as Uint8Array<ArrayBuffer>);
    await until(() => channel !== null);
    const send = (inner: Uint8Array) => {
      for (const f of channel!.seal(inner)) ws.send(f as Uint8Array<ArrayBuffer>);
    };
    send(encodeJson({ deviceKey: key }));
    await until(() => inbox.length >= 1);

    // Send 5 rejected uploads (invalid MIME) without ever sending byte pieces: previously the 5th
    // and every real upload afterward permanently broke because slots leaked in this.uploads.
    for (let id = 1; id <= 5; id++) {
      send(
        encodeJson({
          id,
          method: 'POST',
          path: '/api/v1/attachments',
          query: { chatId: '1', name: 'bad.exe' },
          type: 'application/x-msdownload',
        }),
      );
      await until(() => inbox.some((m) => m.kind === 'json' && (m.value as { id?: number }).id === id));
    }

    // A 6th legitimate PNG upload must now succeed instead of being locked out.
    send(
      encodeJson({
        id: 6,
        method: 'POST',
        path: '/api/v1/attachments',
        query: { chatId: '1', name: 'good.png' },
        type: 'image/png',
      }),
    );
    send(encodeBytes(6, true, PNG));
    await until(() => inbox.some((m) => m.kind === 'json' && (m.value as { id?: number }).id === 6));
    const ans = inbox.find((m) => m.kind === 'json' && (m.value as { id?: number }).id === 6) as {
      value: { status: number; body: { ok: boolean } };
    };
    expect(ans.value.status).toBe(200);
    expect(ans.value.body.ok).toBe(true);
  });

  it('oversize 413 uploads still count toward the hourly upload byte budget', async () => {
    let stored: Device[] = [];
    const devices = new Devices({ load: () => stored, save: (d) => (stored = d) });
    const { device } = devices.pair('Phone');
    const core = new LinkCore({ devices, api: makeStubApi(), log: silent, pcName: () => 'PC', pcId: () => PC_ID });

    // 500 MB/hour cap -> 25 rejected 20 MB uploads (500 MB) must exhaust the budget by the 26th.
    let rateLimited = false;
    for (let i = 0; i < 27; i++) {
      const r = await core.handle(device.id, {
        method: 'POST',
        path: '/api/v1/attachments',
        query: { chatId: '1', name: `big${i}.png` },
        upload: { mime: 'image/png', read: async () => null },
        remote: true,
      });
      if (r.status === 429) {
        rateLimited = true;
        break;
      }
      expect(r.status).toBe(413);
    }
    expect(rateLimited).toBe(true);
    expect(MAX_UPLOAD_BYTES).toBe(20 * 1024 * 1024);
  });
});

describe('F3: hostile relay resilience (pre-ready, duplicate lanes, null JSON, lane close cleanup, outbound rekey)', () => {
  it('ignores phone control messages before ready, caps one lane per device, drops on null JSON, and enforces outbound rekey', async () => {
    const pcKey = generateKeyPair();
    const phoneKey = generateKeyPair();
    const fake = makeFakeSocket();
    let now = 1_000;
    const closedDevices: string[] = [];

    const client = new RelayClient({
      url: 'wss://relay.example.test',
      pcId: PC_ID,
      token: async () => 'tok',
      pcKey,
      identityKey: (d) => (d === DEVICE ? phoneKey.publicKey : null),
      checkDeviceKey: (d, k) => d === DEVICE && k === 'good-key',
      onMessage: () => undefined,
      onLaneClosed: (d) => closedDevices.push(d),
      log: silent,
      connect: () => fake.socket,
      now: () => now,
      setTimer: () => 1,
      clearTimer: () => undefined,
    });
    client.start();
    await until(() => fake.socket.onopen !== null);
    fake.socket.onopen!();

    // 1. Pre-ready phone control message must be ignored (no lane added before ready).
    fake.deliverText({ type: 'phone', lane: 1, device: DEVICE, on: true });
    const hsPre = new Handshake({
      pattern: 'KK',
      initiator: true,
      prologue: linkPrologue(PC_ID, DEVICE),
      s: phoneKey,
      rs: pcKey.publicKey,
    });
    const m1Pre = handshakeFrame(hsPre.writeMessage());
    fake.deliverBinary(new Uint8Array([1, ...m1Pre]));
    expect(fake.sentBinary).toHaveLength(0);

    // 2. After ready, duplicate lanes for the same device drop the older lane rather than pinning many.
    fake.deliverText({ type: 'ready', phones: [{ lane: 1, device: DEVICE }] });
    fake.deliverText({ type: 'phone', lane: 2, device: DEVICE, on: true });
    expect(fake.sentText).toContainEqual({ type: 'drop', lane: 1 });

    // 3. First sealed message being JSON `null` must drop the lane instead of throwing uncaught TypeError.
    const hsNull = new Handshake({
      pattern: 'KK',
      initiator: true,
      prologue: linkPrologue(PC_ID, DEVICE),
      s: phoneKey,
      rs: pcKey.publicKey,
    });
    fake.deliverBinary(new Uint8Array([2, ...handshakeFrame(hsNull.writeMessage())]));
    expect(fake.sentBinary).toHaveLength(1);
    hsNull.readMessage(readHandshakeFrame(fake.sentBinary[0]!.subarray(1)));
    const pairNull = hsNull.result();
    const chNull = new SealedChannel(pairNull.send, pairNull.receive);
    for (const f of chNull.seal(encodeJson(null))) fake.deliverBinary(new Uint8Array([2, ...f]));
    expect(fake.sentText).toContainEqual({ type: 'drop', lane: 2 });

    // 4. Outbound push past REKEY_AFTER_MS drops the lane instead of continuing to encrypt.
    fake.deliverText({ type: 'phone', lane: 3, device: DEVICE, on: true });
    const hsOk = new Handshake({
      pattern: 'KK',
      initiator: true,
      prologue: linkPrologue(PC_ID, DEVICE),
      s: phoneKey,
      rs: pcKey.publicKey,
    });
    fake.deliverBinary(new Uint8Array([3, ...handshakeFrame(hsOk.writeMessage())]));
    hsOk.readMessage(readHandshakeFrame(fake.sentBinary.at(-1)!.subarray(1)));
    const pairOk = hsOk.result();
    const chOk = new SealedChannel(pairOk.send, pairOk.receive);
    for (const f of chOk.seal(encodeJson({ deviceKey: 'good-key' }))) fake.deliverBinary(new Uint8Array([3, ...f]));
    expect(client.status().phones).toBe(1);

    now += REKEY_AFTER_MS + 1;
    expect(client.push(DEVICE, encodeJson({ event: { kind: 'ping' } }))).toBe(false);
    expect(fake.sentText).toContainEqual({ type: 'drop', lane: 3 });
    expect(closedDevices).toContain(DEVICE);
    client.stop();
  });

  it('RelayFront frees LinkCore event streams when the relay drops a phone lane', async () => {
    const pcKey = generateKeyPair();
    const phoneKey = generateKeyPair();
    const fake = makeFakeSocket();
    let stored: Device[] = [];
    const devices = new Devices({ load: () => stored, save: (d) => (stored = d) });
    const { device, key } = devices.pair('Phone', Buffer.from(phoneKey.publicKey).toString('base64url'));
    const core = new LinkCore({ devices, api: makeStubApi(), log: silent, pcName: () => 'PC', pcId: () => PC_ID });

    front = new RelayFront({
      url: 'wss://relay.example.test',
      token: async () => 'tok',
      pcId: PC_ID,
      pcKey,
      core,
      devices,
      log: silent,
      connect: () => fake.socket,
      setTimer: () => 1,
      clearTimer: () => undefined,
    });
    front.start();
    await until(() => fake.socket.onopen !== null);
    fake.socket.onopen!();
    fake.deliverText({ type: 'ready', phones: [{ lane: 1, device: device.id }] });

    const hs = new Handshake({
      pattern: 'KK',
      initiator: true,
      prologue: linkPrologue(PC_ID, device.id),
      s: phoneKey,
      rs: pcKey.publicKey,
    });
    fake.deliverBinary(new Uint8Array([1, ...handshakeFrame(hs.writeMessage())]));
    hs.readMessage(readHandshakeFrame(fake.sentBinary[0]!.subarray(1)));
    const r = hs.result();
    const ch = new SealedChannel(r.send, r.receive);
    for (const f of ch.seal(encodeJson({ deviceKey: key }))) fake.deliverBinary(new Uint8Array([1, ...f]));
    for (const f of ch.seal(encodeJson({ since: null }))) fake.deliverBinary(new Uint8Array([1, ...f]));
    expect(core.watching).toBe(1);

    // Relay drops the lane -> LinkCore stream must be cleaned up immediately.
    fake.deliverText({ type: 'phone', lane: 1, device: device.id, on: false });
    expect(core.watching).toBe(0);
  });
});

describe('F4 & F5: no absolute paths in Brain API and camelCase / token secret redaction', () => {
  it('phoneGraph and brainNode never leak absolute PC project paths in node.sub or neighbors', async () => {
    const absWin = ['C:', 'Users', 'demo-user', 'Projects', 'Alpha'].join('\\');
    const g = phoneGraph({
      nodes: [
        { id: 'p:1', type: 'project', label: 'Alpha', sub: absWin, project: 1, time: 1, size: 0 },
        { id: 'd:1:README.md', type: 'doc', label: 'README.md', sub: 'Intro', project: 1, time: 2, size: 10 },
      ],
      edges: [{ from: 'p:1', to: 'd:1:README.md', kind: 'in', weight: 1 }],
      generatedAt: 1,
    });
    expect(JSON.stringify(g)).not.toContain('demo-user');
    expect(JSON.stringify(g)).not.toMatch(/[A-Za-z]:[\\/]/);

    // Also verify LinkService brainNode strips project absolute paths on both node and neighbors.
    const cfg = new Map<string, unknown>();
    const svc = new LinkService({
      settings: {
        getSetting: <T>(k: string, f: T) => (cfg.has(k) ? (cfg.get(k) as T) : f),
        setSetting: (k, v) => cfg.set(k, v),
      },
      secrets: { get: () => null, set: () => undefined },
      call: async (channel) => {
        if (channel === 'graph:node') {
          return {
            ok: true,
            data: {
              node: { id: 'p:1', type: 'project', label: 'Alpha', sub: absWin, project: 1, time: 1, size: 0 },
              excerpt: null,
              outline: [],
              absPath: absWin,
              neighbors: [
                {
                  node: { id: 'p:2', type: 'project', label: 'Beta', sub: absWin, project: 2, time: 1, size: 0 },
                  kind: 'in',
                },
              ],
            },
          };
        }
        return { ok: false, error: 'unexpected' };
      },
      log: silent,
      notify: () => undefined,
      appVersion: '1.2.56',
      edition: 'public',
    });
    const { device } = svc.devices.pair('Phone');
    const res = await svc.core.handle(device.id, { method: 'GET', path: '/api/v1/brain/node', query: { id: 'p:1' } });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('demo-user');
    expect(JSON.stringify(res.body)).not.toMatch(/[A-Za-z]:[\\/]/);
  });

  it('phoneInput redacts camelCase secret keys and phoneText redacts AKIA, AIza, github_pat, and Bearer tokens', () => {
    const safe = phoneInput({
      apiKey: 'demo-key-1234',
      accessToken: 'demo-access-5678',
      clientSecret: 'demo-secret-9012',
      refreshToken: 'demo-refresh-3456',
      normalField: 'hello',
    }) as Record<string, unknown>;
    expect(safe.apiKey).toBe('[hidden]');
    expect(safe.accessToken).toBe('[hidden]');
    expect(safe.clientSecret).toBe('[hidden]');
    expect(safe.refreshToken).toBe('[hidden]');
    expect(safe.normalField).toBe('hello');

    const awsFake = `${'AKIA'}${'0123456789ABCDEF'}`;
    const googleFake = `${'AIza'}${'SyDemo0123456789abcdefghijKLMNOPQRS'}`;
    const ghPatFake = `${'github_pat_'}${'A1b2C3d4E5f6G7h8I9j0K1'}`;
    const bearerFake = `Bearer ${'eyJhbGciOiJIUzI1NiJ9.payload12345'}`;
    const redacted = phoneText(`aws=${awsFake} g=${googleFake} gh=${ghPatFake} auth=${bearerFake}`);
    expect(redacted).not.toContain(awsFake);
    expect(redacted).not.toContain(googleFake);
    expect(redacted).not.toContain(ghPatFake);
    expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiJ9');
  });
});

describe('F6 & F7: fail-closed remote approval and malformed URL handling', () => {
  it('refuses remote permission approval if the device lapses between body read and switch check', async () => {
    let now = 1_000;
    let stored: Device[] = [];
    const devices = new Devices({ load: () => stored, save: (d) => (stored = d) }, () => now, 10_000);
    const { device, key } = devices.pair('Phone');
    expect(devices.check(key)).not.toBeNull();
    let reachedApi = false;
    const core = new LinkCore({
      devices,
      api: makeStubApi({
        permission: async () => {
          reachedApi = true;
          return { ok: true };
        },
      }),
      log: silent,
      pcName: () => 'PC',
      pcId: () => PC_ID,
    });
    // Advance clock past lapse on the 3rd live() call (after handle entry + stillPaired, right at devices.get).
    const origGet = devices.get.bind(devices);
    devices.get = (id: string) => {
      now += 20_000;
      return origGet(id);
    };
    const res = await core.handle(device.id, {
      method: 'POST',
      path: '/api/v1/chats/1/permission',
      query: {},
      json: async () => ({ id: 'req-1', allow: true }),
      remote: true,
    });
    expect(res.status).toBe(403);
    expect(reachedApi).toBe(false);
  });

  it('returns 400 invalid rather than 500 on a malformed request URL', async () => {
    let stored: Device[] = [];
    const devices = new Devices({ load: () => stored, save: (d) => (stored = d) });
    const server = new LinkServer({
      cert: makeLinkCert(),
      devices,
      api: makeStubApi(),
      log: silent,
      pcName: () => 'PC',
      pcId: () => PC_ID,
    });
    const port = await server.listen('127.0.0.1', 0);
    cleanups.push(() => {
      void server.close();
      server.dispose();
    });
    const status = await new Promise<number>((resolve, reject) => {
      const req = https.request(
        { hostname: '127.0.0.1', port, method: 'GET', path: 'http://[bad', rejectUnauthorized: false },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(400);
  });
});

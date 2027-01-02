import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import https from 'node:https';
import type http from 'node:http';
import type { TLSSocket } from 'node:tls';
import { Devices, type Device } from '../../electron/remote/devices';
import { fingerprintOf, makeLinkCert } from '../../electron/link/cert';
import { LinkServer, invalid, notFound, type LinkApi } from '../../electron/link/server';

// The Desktop link over real TLS, as the phone sees it: pinned certificate, one-time pairing,
// per-phone keys, the v1 routes, uploads, limits and the event stream (docs/contracts.md, section 3).
const cert = makeLinkCert();
let server: LinkServer;
let port: number;
let stored: Device[];
let devices: Devices;
let clock: number;
const seen: { call: string; args: unknown[] }[] = [];

const api: LinkApi = {
  hello: () => ({ pcName: 'Demo PC', appVersion: '9.9.9' }),
  projects: async () => [{ id: '1', name: 'demo' }],
  chats: async (projectId) => {
    seen.push({ call: 'chats', args: [projectId] });
    return [];
  },
  messages: async (chatId, before, limit) => {
    seen.push({ call: 'messages', args: [chatId, before, limit] });
    return { messages: [], more: false };
  },
  send: async (chatId, body) => {
    seen.push({ call: 'send', args: [chatId, body] });
    if ((body as { text?: string }).text === '') throw invalid('Write something first.');
    return { id: '5' };
  },
  stop: async () => null,
  permission: async () => null,
  createChat: async () => {
    throw notFound('That profile no longer exists.');
  },
  upload: async (chatId, name, mime, data) => ({ attachmentId: '3', name, mime, bytes: data.length, chatId }),
  huddles: async () => [],
  huddleSay: async () => null,
  huddleFinish: async () => null,
  startHuddle: async () => {
    throw new Error('internal detail /secret/path');
  },
  profiles: async () => ({ connections: [], profiles: [], crews: [] }),
  brain: async () => ({ nodes: [], edges: [] }),
  brainNode: async (id) => ({ id }),
  brainAsk: async () => ({ text: '' }),
  file: async (id) => ({ name: `${id}.txt`, mime: 'text/plain', data: Buffer.from('demo') }),
  broadcast: async (body) => body,
  files: async (chatId) => [{ chatId }],
};

beforeEach(async () => {
  stored = [];
  clock = Date.now();
  devices = new Devices(
    { load: () => structuredClone(stored), save: (d) => void (stored = structuredClone(d)) },
    () => clock,
  );
  seen.length = 0;
  server = new LinkServer({
    cert,
    devices,
    api,
    log: { info: () => undefined, warn: () => undefined },
    pcName: () => 'Demo PC',
    pcId: () => '11111111-1111-4111-8111-111111111111',
    now: () => clock,
  });
  port = await server.listen('127.0.0.1', 0);
});

afterEach(() => server.close());

interface Reply {
  status: number;
  body: { ok: boolean; data?: unknown; error?: string; code?: string };
  pin: string;
}

/** A request as the phone makes it: TLS accepted only for the pinned certificate. */
function call(
  method: string,
  path: string,
  o: { key?: string; json?: unknown; raw?: Buffer; type?: string } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const body = o.raw ?? (o.json !== undefined ? Buffer.from(JSON.stringify(o.json)) : undefined);
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        rejectUnauthorized: false,
        checkServerIdentity: () => undefined,
        headers: {
          ...(o.key ? { authorization: `Bearer ${o.key}` } : {}),
          ...(body ? { 'content-type': o.type ?? 'application/json', 'content-length': body.length } : {}),
        },
      },
      (res) => {
        const pin = fingerprintOf((res.socket as TLSSocket).getPeerCertificate(false).raw);
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString() || '{}'), pin }),
        );
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

/** Opens the event stream and collects its lines until `n` have arrived. */
function events(key: string, since: string | null, n: number): Promise<Record<string, unknown>[]> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        path: `/api/v1/events${since === null ? '' : `?since=${since}`}`,
        rejectUnauthorized: false,
        checkServerIdentity: () => undefined,
        headers: { authorization: `Bearer ${key}` },
      },
      (res) => {
        const lines: Record<string, unknown>[] = [];
        let buf = '';
        res.on('data', (c: Buffer) => {
          buf += c.toString();
          let i: number;
          while ((i = buf.indexOf('\n')) >= 0) {
            lines.push(JSON.parse(buf.slice(0, i)));
            buf = buf.slice(i + 1);
            if (lines.length === n) {
              req.destroy();
              resolve(lines);
            }
          }
        });
      },
    );
    req.on('error', (e) =>
      e.message.includes('aborted') || e.message.includes('socket hang up') ? undefined : reject(e),
    );
    req.end();
  });
}

async function pairPhone(): Promise<string> {
  const offer = server.offer(['127.0.0.1'], port);
  const r = await call('POST', '/api/v1/pair', {
    json: { token: offer.token, deviceName: 'Test phone', platform: 'android' },
  });
  expect(r.status).toBe(200);
  return (r.body.data as { deviceKey: string }).deviceKey;
}

describe('Desktop link server', () => {
  it('keeps a quiet connection longer than any phone does, so it never hangs up on a call being sent', async () => {
    const agent = new https.Agent({ keepAlive: true });
    const kept = await new Promise<string>((resolve, reject) => {
      const o = { host: '127.0.0.1', port, path: '/api/v1/hello', agent, rejectUnauthorized: false };
      https
        .get({ ...o, checkServerIdentity: () => undefined }, (res) => {
          res.resume();
          res.on('end', () => resolve(String(res.headers['keep-alive'])));
        })
        .on('error', reject);
    });
    agent.destroy();
    // The phone app lets go after 4 seconds, and before 1.4.0 after 15.
    expect(Number(/timeout=(\d+)/.exec(kept)?.[1])).toBeGreaterThan(15);
  });

  it('offers a QR link with every field, served over the pinned certificate', async () => {
    const offer = server.offer(['192.168.1.20', '100.64.0.7'], port);
    const u = new URL(offer.url);
    expect(u.protocol).toBe('nightport:');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      v: '1',
      h: '192.168.1.20,100.64.0.7',
      p: String(port),
      fp: cert.fingerprint,
      t: offer.token,
      n: 'Demo PC',
    });
    const r = await call('GET', '/api/v1/hello');
    expect(r.pin).toBe(cert.fingerprint);
  });

  it('pairs once per code, stores only a hash, and the key then works', async () => {
    const offer = server.offer(['127.0.0.1'], port);
    const ok = await call('POST', '/api/v1/pair', {
      json: { token: offer.token, deviceName: 'Pixel', platform: 'android' },
    });
    expect(ok.status).toBe(200);
    const data = ok.body.data as { deviceId: string; deviceKey: string; pcName: string; pcId: string };
    expect(data.deviceKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(data.pcName).toBe('Demo PC');
    expect(JSON.stringify(stored)).not.toContain(data.deviceKey);
    // Not used yet: one that never arrives is gone after ten minutes.
    expect(stored[0]!.lastSeen).toBeNull();
    // The code is spent.
    const again = await call('POST', '/api/v1/pair', {
      json: { token: offer.token, deviceName: 'Other', platform: 'ios' },
    });
    expect(again.body).toMatchObject({ ok: false, code: 'unpaired' });
    expect((await call('GET', '/api/v1/hello', { key: data.deviceKey })).body).toEqual({
      ok: true,
      data: { pcName: 'Demo PC', appVersion: '9.9.9', mayApproveAway: true, samePhone: true },
    });
  });

  it('refuses expired codes, bad names and platforms, and locks out guessing', async () => {
    const pair = (json: unknown) => call('POST', '/api/v1/pair', { json });
    expect((await pair({ token: server.offer([], port).token, deviceName: '', platform: 'android' })).body.code).toBe(
      'invalid',
    );
    expect((await pair({ token: server.offer([], port).token, deviceName: 'x', platform: 'web' })).body.code).toBe(
      'invalid',
    );
    const late = server.offer([], port);
    clock += 11 * 60 * 1000;
    expect((await pair({ token: late.token, deviceName: 'x', platform: 'ios' })).body.code).toBe('unpaired');
    for (let i = 0; i < 4; i++) await pair({ token: 'wrong', deviceName: 'x', platform: 'ios' });
    expect((await pair({ token: 'wrong', deviceName: 'x', platform: 'ios' })).status).toBe(429);
    // A minute later it may try again.
    clock += 61_000;
    expect((await pair({ token: 'wrong', deviceName: 'x', platform: 'ios' })).status).toBe(401);
  });

  it('spends a code on the first try, right or wrong', async () => {
    const offer = server.offer([], port);
    await call('POST', '/api/v1/pair', { json: { token: 'wrong', deviceName: 'x', platform: 'ios' } });
    const late = await call('POST', '/api/v1/pair', {
      json: { token: offer.token, deviceName: 'Mine', platform: 'ios' },
    });
    expect(late.body.code).toBe('unpaired');
  });

  it('wrong keys lock an address out, but a paired phone from it still gets in', async () => {
    const key = await pairPhone();
    for (let i = 0; i < 10; i++) await call('GET', '/api/v1/hello', { key: 'y'.repeat(43) });
    expect((await call('GET', '/api/v1/hello', { key: 'y'.repeat(43) })).status).toBe(429);
    expect((await call('GET', '/api/v1/hello', { key })).status).toBe(200);
  });

  it('needs a paired key for everything else; a removed phone is refused', async () => {
    expect((await call('GET', '/api/v1/hello')).body).toMatchObject({ ok: false, code: 'unpaired' });
    const key = await pairPhone();
    expect((await call('GET', '/api/v1/projects', { key })).body).toEqual({
      ok: true,
      data: [{ id: '1', name: 'demo' }],
    });
    devices.revoke(stored[0]!.id);
    expect((await call('GET', '/api/v1/projects', { key })).status).toBe(401);
  });

  it('routes the v1 calls with checked ids, and maps errors to the contract codes', async () => {
    const key = await pairPhone();
    await call('GET', '/api/v1/chats?projectId=4', { key });
    await call('GET', '/api/v1/chats/7/messages?before=12&limit=20', { key });
    expect(seen).toEqual([
      { call: 'chats', args: ['4'] },
      { call: 'messages', args: ['7', '12', 20] },
    ]);
    expect((await call('GET', '/api/v1/chats/7/messages?limit=500', { key })).body.code).toBe('invalid');
    expect((await call('GET', '/api/v1/chats/abc/messages', { key })).status).toBe(404);
    expect((await call('GET', '/api/v1/nothing', { key })).status).toBe(404);
    expect((await call('POST', '/api/v1/chats/7/send', { key, json: { text: 'hi' } })).body).toEqual({
      ok: true,
      data: { id: '5' },
    });
    expect((await call('POST', '/api/v1/chats/7/send', { key, json: { text: '' } })).body).toEqual({
      ok: false,
      error: 'Write something first.',
      code: 'invalid',
    });
    expect((await call('POST', '/api/v1/chats', { key, json: {} })).body.code).toBe('not_found');
    // Internal errors never reach the phone.
    const boom = await call('POST', '/api/v1/chats/7/huddle', { key, json: { topic: 'x', profileIds: [] } });
    expect(boom.body).toEqual({ ok: false, error: 'Something went wrong on your computer.', code: 'failed' });
    // JSON only, and small.
    expect(
      (await call('POST', '/api/v1/chats/7/send', { key, raw: Buffer.from('hi'), type: 'text/plain' })).body.code,
    ).toBe('invalid');
    const big = await call('POST', '/api/v1/chats/7/send', { key, json: { text: 'x'.repeat(70_000) } });
    expect(big.status).toBe(413);
  });

  it('takes uploads of the allowed kinds and sizes only', async () => {
    const key = await pairPhone();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
    const ok = await call('POST', '/api/v1/attachments?chatId=7&name=photo.png', { key, raw: png, type: 'image/png' });
    expect(ok.body).toEqual({
      ok: true,
      data: { attachmentId: '3', name: 'photo.png', mime: 'image/png', bytes: 10, chatId: '7' },
    });
    const up = (name: string, raw: Buffer, type: string) =>
      call('POST', `/api/v1/attachments?chatId=7&name=${encodeURIComponent(name)}`, { key, raw, type });
    // Stored with the extension its type has, so name, type and bytes agree.
    expect(((await up('photo.heic', png, 'image/png')).body.data as { name: string }).name).toBe('photo.heic.png');
    expect(((await up('notes', Buffer.from('# Hi'), 'text/markdown')).body.data as { name: string }).name).toBe(
      'notes.md',
    );
    // Bytes that aren't what the type says, Windows device names, and trailing dots are refused.
    expect((await up('x.png', Buffer.from('not a png'), 'image/png')).body.code).toBe('invalid');
    expect((await up('x.txt', Buffer.from([0x66, 0, 0x67]), 'text/plain')).body.code).toBe('invalid');
    expect((await up('CON.png', png, 'image/png')).body.code).toBe('invalid');
    expect((await up('x.png.', png, 'image/png')).body.code).toBe('invalid');
    expect(
      (await call('POST', '/api/v1/attachments?chatId=7&name=a.heic', { key, raw: png, type: 'image/heic' })).body.code,
    ).toBe('invalid');
    expect(
      (await call('POST', '/api/v1/attachments?chatId=7&name=../x.png', { key, raw: png, type: 'image/png' })).body
        .code,
    ).toBe('invalid');
    expect(
      (await call('POST', '/api/v1/attachments?chatId=7&name=x.png', { key, raw: Buffer.alloc(0), type: 'image/png' }))
        .body.code,
    ).toBe('invalid');
  });

  it('streams events with seq, replays what a reconnect missed, and resets when it is too old', async () => {
    const key = await pairPhone();
    server.publish('7', { kind: 'busy', busy: true });
    server.publish('7', { kind: 'text-delta', text: 'Hel' });
    server.publish('7', { kind: 'text-delta', text: 'lo' });
    // A fresh stream starts with a reset.
    const fresh = await events(key, null, 1);
    expect(fresh[0]).toMatchObject({ kind: 'reset' });
    const last = fresh[0]!.seq as number;
    // A reconnect after the first event gets the other two, in order.
    const missed = await events(key, String(last - 2), 2);
    expect(missed.slice(0, 2).map((l) => l.event)).toEqual([
      { kind: 'text-delta', text: 'Hel' },
      { kind: 'text-delta', text: 'lo' },
    ]);
    expect(missed[1]!.seq).toBe(last);
    expect(missed[0]).toMatchObject({ chatId: '7' });
    // From an earlier run (a smaller number than this run started at): reset.
    expect((await events(key, '5', 1))[0]).toMatchObject({ kind: 'reset' });
  });

  it('sends an event too big to keep as a reload of its chat', async () => {
    const key = await pairPhone();
    server.publish('7', { kind: 'message', text: 'x'.repeat(300 * 1024) });
    const fresh = await events(key, null, 1);
    const last = fresh[0]!.seq as number;
    const replay = await events(key, String(last - 1), 1);
    expect(replay[0]).toMatchObject({ chatId: '7', event: { kind: 'reload' } });
  });

  it('keeps one stream per phone: a reconnect replaces the old one', async () => {
    const key = await pairPhone();
    await events(key, null, 1);
    const open = () =>
      new Promise<http.IncomingMessage>((resolve, reject) =>
        https
          .request(
            {
              host: '127.0.0.1',
              port,
              path: '/api/v1/events',
              rejectUnauthorized: false,
              checkServerIdentity: () => undefined,
              headers: { authorization: `Bearer ${key}` },
            },
            resolve,
          )
          .on('error', reject)
          .end(),
      );
    const first = await open();
    const ended = new Promise<void>((resolve) => first.on('end', () => resolve()));
    first.resume();
    const second = await open();
    second.resume();
    await ended;
    expect(server.watching).toBe(1);
    second.destroy();
  });

  it('limits each phone to 120 calls a minute', async () => {
    const key = await pairPhone();
    let last = 0;
    for (let i = 0; i < 121; i++) last = (await call('GET', '/api/v1/huddles', { key })).status;
    expect(last).toBe(429);
    clock += 61_000;
    expect((await call('GET', '/api/v1/huddles', { key })).status).toBe(200);
  });
});

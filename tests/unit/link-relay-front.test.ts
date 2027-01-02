import { afterEach, describe, expect, it } from 'vitest';
import { LinkCore, type LinkApi } from '../../electron/link/core';
import {
  SealedChannel,
  decodeInner,
  encodeBytes,
  encodeJson,
  handshakeFrame,
  readHandshakeFrame,
  type Inner,
} from '../../electron/link/frame';
import { Handshake, generateKeyPair, linkPrologue, type KeyPair } from '../../electron/link/noise';
import { RelayFront } from '../../electron/link/relay-front';
import { Devices, type Device } from '../../electron/remote/devices';
import { startFakeRelay, type FakeRelay } from '../fakes/fake-relay';

// The whole way round, with no server and no account: a phone written from the design doc, the
// local fake relay, the PC's relay client, and a real link core with a stand-in for the desktop.
const PC_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const silent = { info: () => undefined, warn: () => undefined };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300_000, 7)]);

let relay: FakeRelay | null = null;
let front: RelayFront | null = null;
afterEach(async () => {
  front?.dispose();
  front = null;
  await relay?.close();
  relay = null;
});

const until = async (ok: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

/** A phone: signs in to the relay, makes the KK session, sends its device key, then calls. */
class Phone {
  ws: WebSocket;
  channel: SealedChannel | null = null;
  inbox: Inner[] = [];
  private hs: Handshake;

  constructor(url: string, device: string, me: KeyPair, pcKey: Uint8Array) {
    this.hs = new Handshake({
      pattern: 'KK',
      initiator: true,
      prologue: linkPrologue(PC_ID, device),
      s: me,
      rs: pcKey,
    });
    this.ws = new WebSocket(url);
    this.ws.binaryType = 'arraybuffer';
    this.ws.onopen = () =>
      this.ws.send(JSON.stringify({ type: 'auth', token: 'good-token', role: 'phone', pc: PC_ID, device }));
    this.ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') return;
      const bytes = new Uint8Array(ev.data as ArrayBuffer);
      if (!this.channel) {
        this.hs.readMessage(readHandshakeFrame(bytes));
        const r = this.hs.result();
        this.channel = new SealedChannel(r.send, r.receive);
        return;
      }
      const m = this.channel.open(bytes);
      if (m && m !== 'closed') this.inbox.push(decodeInner(m));
    };
  }

  startHandshake(): void {
    this.ws.send(handshakeFrame(this.hs.writeMessage()) as Uint8Array<ArrayBuffer>);
  }

  private sendInner(message: Uint8Array): void {
    for (const f of this.channel!.seal(message)) this.ws.send(f as Uint8Array<ArrayBuffer>);
  }

  send(value: unknown): void {
    this.sendInner(encodeJson(value));
  }

  sendBytes(id: number, last: boolean, data: Uint8Array): void {
    this.sendInner(encodeBytes(id, last, data));
  }

  /** The answer to call `id`. */
  async answer(
    id: number,
  ): Promise<{ status: number; body: { ok: boolean; data?: unknown; error?: string; code?: string } }> {
    const mine = (m: Inner) => m.kind === 'json' && (m.value as { id?: unknown }).id === id;
    await until(() => this.inbox.some(mine));
    return (this.inbox.find(mine) as unknown as { value: never }).value;
  }

  events(): Record<string, unknown>[] {
    return this.inbox
      .filter((m) => m.kind === 'json' && 'event' in (m.value as object))
      .map((m) => (m as { value: { event: Record<string, unknown> } }).value.event);
  }
}

async function setup() {
  relay = await startFakeRelay();
  let stored: Device[] = [];
  const devices = new Devices({ load: () => structuredClone(stored), save: (d) => void (stored = structuredClone(d)) });
  const seen: { call: string; arg: unknown }[] = [];
  const api: LinkApi = {
    hello: () => ({ pcName: 'Demo PC' }),
    projects: async () => [],
    chats: async (projectId) => [{ id: '7', title: 'Docks', projectId }],
    messages: async () => ({ messages: [], more: false }),
    send: async () => null,
    stop: async () => null,
    permission: async (chatId, body) => void seen.push({ call: `permission ${chatId}`, arg: body }),
    createChat: async (body) => body,
    upload: async (chatId, name, mime, data) => {
      seen.push({ call: `upload ${chatId} ${name}`, arg: data.length });
      return { attachmentId: '3', name, mime, bytes: data.length };
    },
    huddles: async () => [],
    huddleSay: async () => null,
    huddleFinish: async () => null,
    startHuddle: async () => null,
    profiles: async () => ({}),
    brain: async () => ({}),
    brainNode: async () => ({}),
    brainAsk: async () => ({}),
    file: async (id, o) => {
      seen.push({ call: `file ${id}`, arg: o });
      return { name: 'big.bin', mime: 'application/octet-stream', data: Buffer.alloc(500_000, 9) };
    },
    broadcast: async (body) => ({ deliveries: [], asked: body }),
    files: async (chatId) => [{ chatId }],
  };
  const core = new LinkCore({ devices, api, log: silent, pcName: () => 'Demo PC', pcId: () => PC_ID });
  const pcKey = generateKeyPair();
  const phoneKey = generateKeyPair();
  // The phone pairs at home, as it does today, giving its identity key.
  const paired = core.pair('192.0.2.10', {
    token: core.newToken().value,
    deviceName: 'Demo phone',
    platform: 'android',
    identityKey: Buffer.from(phoneKey.publicKey).toString('base64url'),
  });
  const { deviceId, deviceKey } = (paired.body as { data: { deviceId: string; deviceKey: string } }).data;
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
  const phone = new Phone(relay.url, deviceId, phoneKey, pcKey.publicKey);
  await until(() => phone.ws.readyState === 1);
  await new Promise((r) => setTimeout(r, 100));
  phone.startHandshake();
  await until(() => phone.channel !== null);
  phone.send({ deviceKey });
  await until(() => phone.inbox.length === 1);
  expect(phone.inbox[0]).toEqual({ kind: 'json', value: { ok: true } });
  return { core, devices, phone, deviceId, seen };
}

describe('the relay as a front for the link core', () => {
  it('a call over the relay runs the same route, and the relay cannot read it', async () => {
    const { phone } = await setup();
    phone.send({ id: 1, method: 'GET', path: '/api/v1/chats', query: { projectId: '4' } });
    expect(await phone.answer(1)).toEqual({
      id: 1,
      status: 200,
      body: { ok: true, data: [{ id: '7', title: 'Docks', projectId: '4' }] },
    });
    phone.send({ id: 2, method: 'GET', path: '/api/v1/nope' });
    expect(await phone.answer(2)).toMatchObject({ status: 404, body: { ok: false, code: 'not_found' } });
    const all = Buffer.concat(relay!.seen.map((b) => Buffer.from(b)));
    expect(all.includes(Buffer.from('/api/v1/chats'))).toBe(false);
    expect(all.includes(Buffer.from('Docks'))).toBe(false);
  });

  it('a file goes up in pieces and is counted as it arrives; one over 20 MB is refused', async () => {
    const { phone, seen } = await setup();
    phone.send({
      id: 3,
      method: 'POST',
      path: '/api/v1/attachments',
      query: { chatId: '7', name: 'shot.png' },
      type: 'image/png',
    });
    for (let at = 0; at < PNG.length; at += 100_000)
      phone.sendBytes(3, at + 100_000 >= PNG.length, PNG.subarray(at, at + 100_000));
    expect(await phone.answer(3)).toEqual({
      id: 3,
      status: 200,
      body: { ok: true, data: { attachmentId: '3', name: 'shot.png', mime: 'image/png', bytes: PNG.length } },
    });
    expect(seen).toEqual([{ call: 'upload 7 shot.png', arg: PNG.length }]);
    // Too big: the pieces past the cap are not kept, and the answer is the contract's 413.
    phone.send({
      id: 4,
      method: 'POST',
      path: '/api/v1/attachments',
      query: { chatId: '7', name: 'huge.png' },
      type: 'image/png',
    });
    const piece = Buffer.alloc(200_000, 1);
    for (let i = 0; i < 106; i++) phone.sendBytes(4, i === 105, piece);
    expect(await phone.answer(4)).toMatchObject({ status: 413, body: { code: 'too_large' } });
    expect(seen).toHaveLength(1);
  }, 30_000);

  it('a download comes back as its answer and then its bytes in pieces', async () => {
    const { phone, seen } = await setup();
    phone.send({ id: 5, method: 'GET', path: '/api/v1/attachments/12' });
    expect(await phone.answer(5)).toEqual({
      id: 5,
      status: 200,
      body: { ok: true, data: { name: 'big.bin', mime: 'application/octet-stream', bytes: 500_000 } },
    });
    const pieces = () =>
      phone.inbox.filter((m) => m.kind === 'bytes' && m.id === 5) as Extract<Inner, { kind: 'bytes' }>[];
    await until(() => pieces().some((p) => p.last));
    expect(pieces().length).toBeGreaterThan(1);
    expect(Buffer.concat(pieces().map((p) => Buffer.from(p.data))).equals(Buffer.alloc(500_000, 9))).toBe(true);
    // The route was told the call came from outside the home network.
    expect(seen).toEqual([{ call: 'file 12', arg: { preview: false, remote: true } }]);
  });

  it('events are pushed to a phone that asked, from where it left off', async () => {
    const { core, phone } = await setup();
    core.publish('7', { kind: 'busy', busy: true });
    phone.send({ since: null });
    await until(() => phone.events().length === 1);
    expect(phone.events()[0]).toEqual({ seq: core.lastSeq, kind: 'reset' });
    core.publish('7', { kind: 'text-delta', text: 'Hel' });
    await until(() => phone.events().length === 2);
    expect(phone.events()[1]).toEqual({ seq: core.lastSeq, chatId: '7', event: { kind: 'text-delta', text: 'Hel' } });
    // Asking again with `since` gets only what came after it.
    const after = core.lastSeq;
    core.publish('7', { kind: 'busy', busy: false });
    phone.send({ since: after });
    // It came once as it happened, and once more as the replay from `since`; no `reset` this time.
    await until(() => phone.events().length === 5);
    expect(phone.events().slice(2)).toEqual([
      { seq: after + 1, chatId: '7', event: { kind: 'busy', busy: false } },
      { seq: after + 1, chatId: '7', event: { kind: 'busy', busy: false } },
      { chatId: null, event: { kind: 'rights', mayApproveAway: true } },
    ]);
    expect(core.watching).toBe(1);
  });

  it('from outside the network a phone may approve only if its switch allows; no is always taken', async () => {
    const { phone, devices, deviceId, seen } = await setup();
    phone.send({ id: 6, method: 'POST', path: '/api/v1/chats/7/permission', body: { requestId: 'r1', allow: true } });
    expect((await phone.answer(6)).status).toBe(200);
    devices.setApproveRemote(deviceId, false);
    phone.send({ id: 7, method: 'POST', path: '/api/v1/chats/7/permission', body: { requestId: 'r2', allow: true } });
    const refused = await phone.answer(7);
    expect(refused).toMatchObject({ status: 403, body: { ok: false, code: 'forbidden' } });
    expect(refused.body.error).toContain('may not approve from outside your network');
    phone.send({ id: 8, method: 'POST', path: '/api/v1/chats/7/permission', body: { requestId: 'r2', allow: false } });
    expect((await phone.answer(8)).status).toBe(200);
    expect(seen.map((s) => s.arg)).toEqual([
      { requestId: 'r1', allow: true },
      { requestId: 'r2', allow: false },
    ]);
  });

  it('removing the phone on the PC closes its lane in the same step', async () => {
    const { core, phone, deviceId } = await setup();
    phone.send({ since: null });
    await until(() => core.watching === 1);
    expect(core.revoke(deviceId)).toBe(true);
    await until(() => relay!.dropped.length === 1);
    expect(core.watching).toBe(0);
    expect(front!.status().phones).toBe(0);
  });
});

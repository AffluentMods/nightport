import { afterEach, describe, expect, it } from 'vitest';
import { SealedChannel, decodeInner, encodeJson, handshakeFrame, readHandshakeFrame } from '../../electron/link/frame';
import { Handshake, generateKeyPair, linkPrologue, type KeyPair } from '../../electron/link/noise';
import { RELAY_CLOSE, RelayClient } from '../../electron/link/relay';
import { startFakeRelay, type FakeRelay } from '../fakes/fake-relay';

// The PC's relay client against a local fake relay, with a phone written from the design doc.
const PC_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const DEVICE = 'abcdefghijkl';
const DEVICE_KEY = 'device-key-for-tests';
const silent = { info: () => undefined, warn: () => undefined };

let relay: FakeRelay | null = null;
let pcClient: RelayClient | null = null;
afterEach(async () => {
  pcClient?.stop();
  pcClient = null;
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
  inbox: unknown[] = [];
  closedWith: number | null = null;
  private hs: Handshake;

  constructor(url: string, me: KeyPair, pcKey: Uint8Array, token = 'good-token') {
    this.hs = new Handshake({
      pattern: 'KK',
      initiator: true,
      prologue: linkPrologue(PC_ID, DEVICE),
      s: me,
      rs: pcKey,
    });
    this.ws = new WebSocket(url);
    this.ws.binaryType = 'arraybuffer';
    this.ws.onopen = () =>
      this.ws.send(JSON.stringify({ type: 'auth', token, role: 'phone', pc: PC_ID, device: DEVICE }));
    this.ws.onclose = (ev) => (this.closedWith = ev.code);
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
      if (m === 'closed') this.inbox.push('closed');
    };
  }

  startHandshake(): void {
    this.ws.send(handshakeFrame(this.hs.writeMessage()) as Uint8Array<ArrayBuffer>);
  }

  send(value: unknown): void {
    for (const f of this.channel!.seal(encodeJson(value))) this.ws.send(f as Uint8Array<ArrayBuffer>);
  }
}

async function setup(opts: { pcKnowsPhone?: boolean } = {}) {
  relay = await startFakeRelay();
  const pcKey = generateKeyPair();
  const phoneKey = generateKeyPair();
  const calls: { device: string; value: unknown }[] = [];
  pcClient = new RelayClient({
    url: relay.url,
    pcId: PC_ID,
    token: async () => 'good-token',
    pcKey,
    identityKey: (d) => (d === DEVICE && opts.pcKnowsPhone !== false ? phoneKey.publicKey : null),
    checkDeviceKey: (d, k) => d === DEVICE && k === DEVICE_KEY,
    onMessage: (device, inner, reply) => {
      calls.push({ device, value: inner.kind === 'json' ? inner.value : null });
      reply(
        encodeJson({
          id: (inner as { value: { id: number } }).value.id,
          status: 200,
          body: { ok: true, data: 'pong' },
        }),
      );
    },
    log: silent,
  });
  pcClient.start();
  await until(() => pcClient!.status().state === 'online');
  return { pcKey, phoneKey, calls };
}

describe('relay client', () => {
  it('a paired phone reaches the PC through the relay, sealed end to end', async () => {
    const { pcKey, phoneKey, calls } = await setup();
    const phone = new Phone(relay!.url, phoneKey, pcKey.publicKey);
    await new Promise((r) => (phone.ws.onopen ? setTimeout(r, 100) : r(null)));
    phone.startHandshake();
    await until(() => phone.channel !== null);
    phone.send({ deviceKey: DEVICE_KEY });
    await until(() => phone.inbox.length === 1);
    expect(phone.inbox[0]).toEqual({ kind: 'json', value: { ok: true } });
    expect(pcClient!.status().phones).toBe(1);
    phone.send({ id: 5, method: 'GET', path: '/api/v1/chats' });
    await until(() => phone.inbox.length === 2);
    expect(phone.inbox[1]).toEqual({ kind: 'json', value: { id: 5, status: 200, body: { ok: true, data: 'pong' } } });
    expect(calls).toEqual([{ device: DEVICE, value: { id: 5, method: 'GET', path: '/api/v1/chats' } }]);
    // The relay passed bytes it can't read: no call text and no device key in anything it saw.
    const all = Buffer.concat(relay!.seen.map((b) => Buffer.from(b)));
    expect(all.includes(Buffer.from('/api/v1/chats'))).toBe(false);
    expect(all.includes(Buffer.from(DEVICE_KEY))).toBe(false);
    // The PC can push an event too.
    expect(pcClient!.push(DEVICE, encodeJson({ event: { seq: 1 } }))).toBe(true);
    await until(() => phone.inbox.length === 3);
  });

  it('nothing counts before the device key, and a wrong one drops the lane', async () => {
    const { pcKey, phoneKey, calls } = await setup();
    const phone = new Phone(relay!.url, phoneKey, pcKey.publicKey);
    await new Promise((r) => setTimeout(r, 100));
    phone.startHandshake();
    await until(() => phone.channel !== null);
    phone.send({ id: 1, method: 'GET', path: '/api/v1/chats' });
    await until(() => relay!.dropped.length === 1);
    expect(calls).toEqual([]);
    expect(pcClient!.status().phones).toBe(0);
  });

  it('a phone the PC does not have gets no session', async () => {
    await setup({ pcKnowsPhone: false });
    const phone = new Phone(relay!.url, generateKeyPair(), generateKeyPair().publicKey);
    await until(() => relay!.dropped.length === 1);
    await until(() => phone.closedWith !== null);
  });

  it('a phone with the wrong PC key fails the handshake and its lane is dropped', async () => {
    const { phoneKey } = await setup();
    const phone = new Phone(relay!.url, phoneKey, generateKeyPair().publicKey);
    await new Promise((r) => setTimeout(r, 100));
    phone.startHandshake();
    await until(() => relay!.dropped.length === 1);
    expect(phone.channel).toBeNull();
  });

  it('removing a phone closes its session at once', async () => {
    const { pcKey, phoneKey } = await setup();
    const phone = new Phone(relay!.url, phoneKey, pcKey.publicKey);
    await new Promise((r) => setTimeout(r, 100));
    phone.startHandshake();
    await until(() => phone.channel !== null);
    phone.send({ deviceKey: DEVICE_KEY });
    await until(() => pcClient!.status().phones === 1);
    pcClient!.revoke(DEVICE);
    await until(() => phone.inbox.includes('closed') || phone.closedWith !== null);
    expect(pcClient!.status().phones).toBe(0);
    expect(pcClient!.push(DEVICE, encodeJson({}))).toBe(false);
  });

  it('reconnects after a drop, and stops for good, with a reason, on a relay that refuses the account', async () => {
    await setup();
    relay!.kick(1012);
    await until(() => pcClient!.status().state === 'waiting');
    await until(() => pcClient!.status().state === 'online');
    relay!.kick(RELAY_CLOSE.noPro);
    await until(() => pcClient!.status().state === 'stopped');
    expect(pcClient!.status().reason).toMatch(/isn't open to your account/);
  });

  it('a sign-in that cannot be checked just now (no network) is tried again, not given up on', async () => {
    relay = await startFakeRelay();
    let asked = 0;
    pcClient = new RelayClient({
      url: relay.url,
      pcId: PC_ID,
      token: async () => {
        if (++asked === 1) throw new Error('fetch failed');
        return 'good-token';
      },
      pcKey: generateKeyPair(),
      identityKey: () => null,
      checkDeviceKey: () => false,
      onMessage: () => undefined,
      log: silent,
    });
    pcClient.start();
    await until(() => pcClient!.status().state === 'waiting');
    await until(() => pcClient!.status().state === 'online');
    expect(asked).toBe(2);
  });

  it('signed out: it does not connect, and says why', async () => {
    relay = await startFakeRelay();
    pcClient = new RelayClient({
      url: relay.url,
      pcId: PC_ID,
      token: async () => null,
      pcKey: generateKeyPair(),
      identityKey: () => null,
      checkDeviceKey: () => false,
      onMessage: () => undefined,
      log: silent,
    });
    pcClient.start();
    await until(() => pcClient!.status().state === 'stopped');
    expect(pcClient.status().reason).toMatch(/Sign in/);
  });
});

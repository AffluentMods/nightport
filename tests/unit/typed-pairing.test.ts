import { existsSync, readFileSync } from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import type { networkInterfaces } from 'node:os';
import path from 'node:path';
import type { TLSSocket } from 'node:tls';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fingerprintOf, makeLinkCert } from '../../electron/link/cert';
import { codeOf, CODE_LETTERS } from '../../electron/link/pair-math';
import { TYPED_CALLS_PER_MINUTE } from '../../electron/link/core';
import { LINK_DEVICES_KEY, LinkService } from '../../electron/link/service';
import {
  AGAIN_MS,
  ASK_MS,
  CODE_MS,
  CODE_TRIES,
  PAUSE_MS,
  RUN_MS,
  shownName,
  TYPED_PAIRING,
} from '../../electron/link/typed-pairing';
import { PAIR_WINDOW_MS } from '../../electron/remote/devices';
import type { LinkPairing, TypedPairingView } from '../../electron/shared/types';
import { TypedPhone } from '../fakes/typed-phone';

// Pairing by a typed code as the app runs it: the real service and its real HTTPS server, a phone that types, and the
// attacks of the design (docs/PAIRING.md, "Attacks"), each played against it.
const low = (
  JSON.parse(readFileSync(path.join(__dirname, '../fixtures/pair-vectors.json'), 'utf8')) as { low: string[] }
).low;
let settings: Map<string, unknown>;
const secrets = new Map<string, string | null>();
let logs: string[];
let notes: string[];
let views: TypedPairingView[];
let service: LinkService;
let port: number;
/** This PC's own addresses, when a test is about them; else it is on 127.0.0.1. */
let home: string | null;
let shown: LinkPairing;
/** Connections are used again: node 24 on Windows now and then dies as a client that opens very many. */
let agent: https.Agent;

const card = (address: string) => ({
  address,
  family: 'IPv4',
  internal: false,
  netmask: '255.255.255.0',
  mac: '02:00:00:00:00:01',
  cidr: `${address}/24`,
});

function make(typedPairing?: boolean) {
  return new LinkService({
    settings: {
      getSetting: <T>(k: string, f: T) => (settings.has(k) ? (structuredClone(settings.get(k)) as T) : f),
      setSetting: (k, v) => void settings.set(k, structuredClone(v)),
    },
    secrets: { get: (n) => secrets.get(n) ?? null, set: (n, v) => void secrets.set(n, v) },
    call: () => undefined,
    log: {
      info: (e, d) => void logs.push(`${e} ${JSON.stringify(d ?? {})}`),
      warn: (e, d) => void logs.push(`${e} ${JSON.stringify(d ?? {})}`),
    },
    notify: (t, b) => void notes.push(`${t}: ${b}`),
    typed: (v) => void views.push(v),
    ...(typedPairing === undefined ? {} : { typedPairing }),
    appVersion: '2.0.0',
    edition: 'public',
    pcName: 'Living room PC',
    ...(home === null
      ? { hostOverride: '127.0.0.1' }
      : { interfaces: () => ({ eth0: [card(home!)] }) as ReturnType<typeof networkInterfaces> }),
    port: 0,
  });
}

async function begin(typedPairing?: boolean) {
  agent?.destroy();
  agent = new https.Agent({ keepAlive: true });
  settings = new Map();
  home = null;
  logs = [];
  notes = [];
  views = [];
  service = make(typedPairing);
  port = (await service.setEnabled(true)).port;
  shown = await service.pair();
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  await begin(true);
});
afterEach(async () => {
  vi.useRealTimers();
  agent.destroy();
  await service.close();
});

const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

interface Reply {
  status: number;
  /** The certificate that answered. */
  cert: string;
  ok: boolean;
  data?: Record<string, unknown> | null;
  code?: string;
  error?: string;
  left?: number;
}

function post(call: string, json: unknown, to = port, key?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(json === undefined ? 'not json' : JSON.stringify(json));
    const req = https.request(
      {
        host: '127.0.0.1',
        port: to,
        method: 'POST',
        path: `/api/v1/${call}`,
        agent,
        rejectUnauthorized: false,
        checkServerIdentity: () => undefined,
        headers: {
          'content-type': 'application/json',
          'content-length': body.length,
          ...(key ? { authorization: `Bearer ${key}` } : {}),
        },
      },
      (res) => {
        const cert = fingerprintOf((res.socket as TLSSocket).getPeerCertificate(false).raw);
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            cert,
            ...(JSON.parse(Buffer.concat(chunks).toString()) as object),
          } as Reply),
        );
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

const view = () => service.typed!.view();
const letters = () => view().code!;
/** Right letters for the place and the check, but not the ones on screen. */
const guess = () => codeOf(1, Math.floor(Math.random() * 31 ** 6));
const startOf = (p: TypedPhone, to?: number) => post('pair/code/start', p.start(), to);
const answerOf = (r: Reply) => r.data as { y: string; random: string };

/** A phone up to the number on its screen. */
async function toNumber(p = new TypedPhone(letters(), shown.fingerprint), to?: number) {
  const proof = p.prove(answerOf(await startOf(p, to)));
  const r = await post('pair/code/prove', proof, to);
  return { p, number: p.number(r.data as { seal: string; pcName: string }) };
}
/** One wrong try. */
async function miss() {
  const p = new TypedPhone(guess(), shown.fingerprint);
  const r = await startOf(p);
  return r.ok ? post('pair/code/prove', p.prove(answerOf(r))) : r;
}

describe('a phone that types the code', () => {
  it('is let in after a yes on both sides, with the same number on both', async () => {
    expect(shown.typed).toMatchObject({ code: expect.stringMatching(/^\S{4} \S{4}$/), over: null, ask: null });
    expect(shown.typed!.address).toBe(`127.0.0.1:${port}`);
    const { p, number } = await toNumber();
    expect(number).toMatch(/^\d{6}$/);
    expect(view().ask).toEqual({
      id: p.sid.toString('hex'),
      number,
      name: 'Pixel 9',
      platform: 'android',
      address: '127.0.0.1',
      yes: false,
    });
    // Nothing is given before the yes here, however often it is asked.
    const identity = Buffer.alloc(32, 7).toString('base64url');
    const ask = p.finish(true, identity);
    for (let i = 0; i < 3; i++) expect(await post('pair/code/finish', ask)).toMatchObject({ status: 202, data: null });
    expect(service.devices.list()).toEqual([]);

    expect(service.typed!.answer(view().ask!.id, true)).toBe(true);
    const r = await post('pair/code/finish', ask);
    expect(r).toMatchObject({
      status: 200,
      data: { pcName: 'Living room PC', hosts: ['127.0.0.1'], port, deviceKey: expect.any(String) },
    });
    expect(service.devices.list()).toMatchObject([{ id: r.data!.deviceId, name: 'Pixel 9' }]);
    expect(Buffer.from(service.devices.identityKey(r.data!.deviceId as string)!).toString('base64url')).toBe(identity);
    expect(view()).toMatchObject({ code: null, ask: null, ended: { how: 'connected', name: 'Pixel 9' } });
    expect(notes, 'said when the phone uses its key').toEqual([]);

    // The answer got lost: the same one again, and still one phone. Later: nothing.
    expect((await post('pair/code/finish', ask)).data).toEqual(r.data);
    expect(service.devices.list()).toHaveLength(1);
    later(AGAIN_MS);
    expect(await post('pair/code/finish', ask)).toMatchObject({ status: 410, code: 'code_over' });
  });

  it('may have a yes from the phone before or after the one from the PC', async () => {
    const { p } = await toNumber();
    service.typed!.answer(view().ask!.id, true);
    expect(view().ask).toMatchObject({ yes: true });
    expect(service.devices.list()).toEqual([]);
    expect((await post('pair/code/finish', p.finish(true))).status).toBe(200);
  });

  it('keeps and logs nothing of the code, the number or the key', async () => {
    const code = letters();
    const { p, number } = await toNumber();
    await miss();
    service.typed!.answer(view().ask!.id, true);
    await post('pair/code/finish', p.finish(true));
    const kept = JSON.stringify([...settings]) + logs.join('\n') + notes.join('\n') + JSON.stringify([...secrets]);
    for (const secret of [code, code.replace(' ', ''), number!, Buffer.from(p.key).toString('base64url')])
      expect(kept).not.toContain(secret);
    expect(settings.get(LINK_DEVICES_KEY)).toHaveLength(1);
  });
});

describe('somebody in the middle', () => {
  const evil = makeLinkCert();
  /** Passes everything on, from behind a certificate of its own. `change` may alter what passes. */
  async function middle<T>(
    change: (call: string, body: Record<string, unknown>) => unknown,
    run: (at: number) => Promise<T>,
  ) {
    const server = https.createServer({ key: evil.keyPem, cert: evil.certPem }, (req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const call = req.url!.slice('/api/v1/'.length);
        const body = change(call, JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>);
        void post(call, body).then(({ status, cert: _cert, ...said }) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(said));
        });
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      return await run((server.address() as AddressInfo).port);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  }

  it('with a certificate of his own gets a wrong code, though the letters were right', async () => {
    await middle(
      (_c, b) => b,
      async (at) => {
        const probe = new TypedPhone(letters(), shown.fingerprint);
        const first = await startOf(probe, at);
        expect(first.cert).toBe(evil.fingerprint);
        later(RUN_MS);
        // The phone ties the run to the certificate it was shown.
        const p = new TypedPhone(letters(), first.cert);
        const r = await post('pair/code/prove', p.prove(answerOf(await startOf(p, at))), at);
        expect(r).toMatchObject({ status: 401, code: 'code_wrong' });
      },
    );
    expect(view().ask).toBeNull();
    expect(service.devices.list()).toEqual([]);
  });

  it('who knows the letters as well gets two numbers, one on each screen', async () => {
    const code = letters();
    // He is the PC for the phone, and a phone for the PC.
    const toPc = new TypedPhone(code, shown.fingerprint);
    const { number: onPc } = await toNumber(toPc);
    const victim = new TypedPhone(code, evil.fingerprint);
    victim.start();
    // Whatever he answers, his key with the phone is another one than his key with the PC.
    const fake = new TypedPhone(code, evil.fingerprint);
    const fakeSaid = fake.start();
    victim.prove({ y: fakeSaid.y as string, random: Buffer.from(toPc.pc.random).toString('base64url') });
    expect(view().ask!.number).toBe(onPc);
    expect(Buffer.from(victim.key).equals(Buffer.from(toPc.key))).toBe(false);
  });

  it("can't change the phone's name or system on the way", async () => {
    for (const change of [{ name: 'My own phone' }, { platform: 'ios' }]) {
      const p = new TypedPhone(letters(), shown.fingerprint);
      const r = await post('pair/code/start', { ...p.start(), ...change });
      expect(await post('pair/code/prove', p.prove(answerOf(r)))).toMatchObject({ code: 'code_wrong' });
    }
    expect(view().ask).toBeNull();
  });

  it("can't answer as the PC: not with a seal of his own, nor with the phone's", async () => {
    const p = new TypedPhone(letters(), shown.fingerprint);
    const proof = p.prove(answerOf(await startOf(p)));
    expect(p.number({ seal: proof.seal as string, pcName: 'Living room PC' })).toBeNull();
    expect(p.number({ seal: Buffer.alloc(64, 1).toString('base64url'), pcName: 'Living room PC' })).toBeNull();
    const r = await post('pair/code/prove', proof);
    const said = r.data as { seal: string; pcName: string };
    expect(p.number({ ...said, pcName: 'Another PC' })).toBeNull();
    expect(p.number(said)).not.toBeNull();
  });

  it("can't pick the key with a special point", async () => {
    for (const [i, y] of low.slice(0, CODE_TRIES - 1).entries()) {
      const p = new TypedPhone(letters(), shown.fingerprint);
      const r = await post('pair/code/start', { ...p.start(), y: Buffer.from(y, 'hex').toString('base64url') });
      expect(r, String(i)).toMatchObject({ status: 400, code: 'invalid' });
      expect(r.data).toBeUndefined();
    }
    // Each was a used try.
    expect(await miss()).toMatchObject({ code: 'code_wrong', left: 0 });
    expect(view()).toMatchObject({ code: null, over: 'tries' });
  });

  it("can't open the promise to another value, to look for a number that fits", async () => {
    const p = new TypedPhone(letters(), shown.fingerprint);
    const proof = p.prove(answerOf(await startOf(p)));
    const r = await post('pair/code/prove', { ...proof, random: Buffer.alloc(16, 3).toString('base64url') });
    expect(r).toMatchObject({ code: 'code_wrong' });
    expect(view().ask).toBeNull();
  });
});

describe('guessing', () => {
  it('gets five tries from everybody together, and never a question on the PC', async () => {
    const right = letters();
    const left: unknown[] = [];
    for (let i = 0; i < CODE_TRIES; i++) left.push((await miss()).left);
    expect(left).toEqual([4, 3, 2, 1, 0]);
    for (let i = 0; i < 20; i++) expect(await miss()).toMatchObject({ status: 429, code: 'code_used_up' });
    // Not even with the right letters any more.
    expect(await startOf(new TypedPhone(right, shown.fingerprint))).toMatchObject({ code: 'code_used_up' });
    expect(views.every((v) => v.ask === null)).toBe(true);
    expect(view()).toMatchObject({ code: null, over: 'tries' });
  });

  it('a begun run counts, also one that is dropped or falls silent', async () => {
    for (let i = 0; i < CODE_TRIES; i++) {
      expect((await startOf(new TypedPhone(letters(), shown.fingerprint))).ok).toBe(true);
      later(RUN_MS);
    }
    expect(view()).toMatchObject({ code: null, over: 'tries' });
  });

  it('what never was a run costs nothing, and gives nothing away', async () => {
    const good = new TypedPhone(letters(), shown.fingerprint).start();
    for (const bad of [
      null,
      [],
      { ...good, v: 'x' },
      { ...good, y: 'short' },
      { ...good, run: 7 },
      { ...good, promise: undefined },
      { ...good, name: '' },
      { ...good, name: 'x'.repeat(121) },
      { ...good, platform: 'windows' },
    ])
      expect(await post('pair/code/start', bad)).toMatchObject({ status: 400, code: 'invalid' });
    expect(await miss()).toMatchObject({ left: CODE_TRIES - 1 });
  });

  it('leaves the square code alone, and the page can show new letters', async () => {
    const before = letters();
    for (let i = 0; i < CODE_TRIES; i++) await miss();
    const r = await post('pair', { token: shown.code, deviceName: 'Tablet', platform: 'android' });
    expect(r.ok).toBe(true);
    shown = await service.pair();
    expect(letters()).not.toBe(before);
    expect((await toNumber()).number).not.toBeNull();
  });

  it('after three codes used up in ten minutes typing rests, and the square code goes on', async () => {
    for (let n = 0; n < 3; n++) {
      if (n) shown = await service.pair();
      for (let i = 0; i < CODE_TRIES; i++) await miss();
    }
    expect(view()).toMatchObject({ code: null, over: 'paused' });
    shown = await service.pair();
    expect(shown.typed).toMatchObject({ code: null, over: 'paused' });
    expect(await miss()).toMatchObject({ status: 429, code: 'code_paused' });
    expect((await post('pair', { token: shown.code, deviceName: 'Tablet', platform: 'android' })).ok).toBe(true);
    later(PAUSE_MS);
    shown = await service.pair();
    expect(shown.typed!.code).not.toBeNull();
  });
});

describe('an old code', () => {
  it('stops working after ten minutes', async () => {
    const p = new TypedPhone(letters(), shown.fingerprint);
    later(CODE_MS);
    expect(await startOf(p)).toMatchObject({ status: 410, code: 'code_over' });
    expect(view()).toMatchObject({ code: null, over: 'time' });
  });

  it('stops when the page is left, a new one is shown, another network is picked or the link goes off', async () => {
    const stale = async (away: () => unknown) => {
      shown = await service.pair();
      const p = new TypedPhone(letters(), shown.fingerprint);
      await away();
      return p;
    };
    expect(await startOf(await stale(() => service.typed!.stop()))).toMatchObject({ code: 'code_over' });
    const p = await stale(() => service.pair());
    expect(await post('pair/code/prove', p.prove(answerOf(await startOf(p))))).toMatchObject({ code: 'code_wrong' });
    expect(await startOf(await stale(() => service.setListen('all')))).toMatchObject({ code: 'code_over' });
    await stale(() => service.setEnabled(false));
    expect(view()).toMatchObject({ code: null, ask: null });
  });
});

describe('the code used twice', () => {
  it('is spent by the first phone, and takes the square code with it', async () => {
    const code = letters();
    const { p } = await toNumber();
    expect(await startOf(new TypedPhone(code, shown.fingerprint))).toMatchObject({ status: 410, code: 'code_over' });
    service.typed!.answer(view().ask!.id, true);
    await post('pair/code/finish', p.finish(true));
    expect(await startOf(new TypedPhone(code, shown.fingerprint))).toMatchObject({ code: 'code_over' });
    expect((await post('pair', { token: shown.code, deviceName: 'X', platform: 'android' })).status).toBe(401);
    expect(service.devices.list()).toHaveLength(1);
  });

  it('goes when a phone came in by the square code', async () => {
    const code = letters();
    await post('pair', { token: shown.code, deviceName: 'Tablet', platform: 'android' });
    expect(await startOf(new TypedPhone(code, shown.fingerprint))).toMatchObject({ code: 'code_over' });
  });

  it('sent again word for word gives nothing', async () => {
    const p = new TypedPhone(letters(), shown.fingerprint);
    const said = p.start();
    const proof = p.prove(answerOf(await post('pair/code/start', said)));
    later(RUN_MS);
    // The same run number, then the same proof in another run.
    expect(await post('pair/code/start', said)).toMatchObject({ status: 400 });
    const other = new TypedPhone(letters(), shown.fingerprint);
    await startOf(other);
    expect((await post('pair/code/prove', proof)).ok).toBe(false);
    expect(await post('pair/code/prove', { ...proof, run: other.run })).toMatchObject({ code: 'code_wrong' });
    expect(view().ask).toBeNull();
  });
});

describe('two phones at once', () => {
  it('one at a time: the second waits, without using a try', async () => {
    const one = new TypedPhone(letters(), shown.fingerprint);
    const two = new TypedPhone(letters(), shown.fingerprint, 'iPhone', 'ios');
    const r = await startOf(one);
    for (let i = 0; i < 10; i++) expect(await startOf(two)).toMatchObject({ status: 409, code: 'code_busy' });
    // Nor can it finish the run of the first.
    expect((await post('pair/code/prove', { run: two.run, random: two.run, seal: two.run })).ok).toBe(false);
    later(RUN_MS);
    expect((await startOf(two)).ok).toBe(true);
    expect((await post('pair/code/prove', one.prove(answerOf(r)))).ok).toBe(false);
    later(RUN_MS);
    expect(await miss()).toMatchObject({ left: CODE_TRIES - 3 });
  });

  it('the PC asks about the first only, and only that one gets a key', async () => {
    const code = letters();
    const { p } = await toNumber();
    const late = new TypedPhone(code, shown.fingerprint, 'Not me');
    late.start();
    expect(await startOf(late)).toMatchObject({ code: 'code_over' });
    expect(view().ask).toMatchObject({ name: 'Pixel 9' });
    service.typed!.answer(view().ask!.id, true);
    // Somebody who only knows the run's number, without its key.
    for (const same of [true, false])
      expect(
        await post('pair/code/finish', { run: p.run, same, seal: Buffer.alloc(64).toString('base64url') }),
      ).toMatchObject({ code: 'code_over' });
    // A yes can't be made of a no, nor another relay key put in.
    const { seal } = p.finish(false);
    expect((await post('pair/code/finish', { ...p.finish(true), seal })).ok).toBe(false);
    const swapped = { ...p.finish(true, 'A'.repeat(43)), identityKey: 'B'.repeat(43) };
    expect((await post('pair/code/finish', swapped)).ok).toBe(false);
    expect(service.devices.list()).toEqual([]);
    expect((await post('pair/code/finish', p.finish(true))).ok).toBe(true);
  });
});

describe('a no', () => {
  it('on the PC ends it, also after a yes there', async () => {
    for (const first of [[], [true]]) {
      shown = await service.pair();
      const { p } = await toNumber();
      const { id } = view().ask!;
      for (const yes of first) service.typed!.answer(id, yes);
      expect(service.typed!.answer(id, false)).toBe(true);
      expect(await post('pair/code/finish', p.finish(true))).toMatchObject({ status: 403, code: 'pc_no' });
      // Too late to change one's mind.
      expect(service.typed!.answer(id, true)).toBe(false);
      expect(await post('pair/code/finish', p.finish(true))).toMatchObject({ code: 'pc_no' });
      expect(view()).toMatchObject({ code: null, ask: null, ended: { how: 'no', name: 'Pixel 9' } });
    }
    expect(service.devices.list()).toEqual([]);
  });

  it('on the phone ends it, also after a yes on the PC', async () => {
    const { p } = await toNumber();
    const { id } = view().ask!;
    service.typed!.answer(id, true);
    expect((await post('pair/code/finish', p.finish(false))).ok).toBe(true);
    expect(view()).toMatchObject({ ask: null, ended: { how: 'phone-no', name: 'Pixel 9' } });
    expect(service.typed!.answer(id, true)).toBe(false);
    expect((await post('pair/code/finish', p.finish(true))).ok).toBe(false);
    expect(service.devices.list()).toEqual([]);
  });

  it('going back at the number is no "different": the phone only stopped', async () => {
    for (const yes of [false, true]) {
      shown = await service.pair();
      const { p } = await toNumber();
      if (yes) service.typed!.answer(view().ask!.id, true);
      expect((await post('pair/code/finish', p.finish(false, undefined, true))).ok).toBe(true);
      expect(view()).toMatchObject({ ask: null, ended: { how: 'gone', name: 'Pixel 9' } });
      expect((await post('pair/code/finish', p.finish(true))).ok).toBe(false);
      expect(service.devices.list()).toEqual([]);
    }
  });

  it('on the phone after its key went out takes the key back', async () => {
    const { p } = await toNumber();
    service.typed!.answer(view().ask!.id, true);
    await post('pair/code/finish', p.finish(true));
    expect(service.devices.list()).toHaveLength(1);
    await post('pair/code/finish', p.finish(false));
    expect(service.devices.list()).toEqual([]);
    expect((await post('pair/code/finish', p.finish(true))).ok).toBe(false);
  });

  it('is what no answer means, on either side, and what leaving the page means', async () => {
    const one = await toNumber();
    later(ASK_MS);
    expect(await post('pair/code/finish', one.p.finish(true))).toMatchObject({ status: 408, code: 'pc_silent' });
    expect(view().ended).toEqual({ how: 'no-answer', name: 'Pixel 9' });

    shown = await service.pair();
    const two = await toNumber();
    service.typed!.answer(view().ask!.id, true);
    later(ASK_MS);
    expect((await post('pair/code/finish', two.p.finish(true))).ok).toBe(false);
    expect(view().ended).toEqual({ how: 'gone', name: 'Pixel 9' });

    shown = await service.pair();
    const three = await toNumber();
    service.typed!.stop();
    expect(await post('pair/code/finish', three.p.finish(true))).toMatchObject({ code: 'pc_no' });
    expect(service.devices.list()).toEqual([]);
  });
});

/** A phone let in by its letters. Its key is given here and not used yet. */
async function letIn(name = 'Pixel 9') {
  const { p } = await toNumber(new TypedPhone(letters(), shown.fingerprint, name));
  service.typed!.answer(view().ask!.id, true);
  const r = await post('pair/code/finish', p.finish(true));
  expect(r.ok).toBe(true);
  return { p, id: r.data!.deviceId as string, key: r.data!.deviceKey as string };
}
/** Any call with a key; an unknown path is enough to use it. */
const use = async (key: string) => (await post('nothing', {}, port, key)).status;
const names = () => service.devices.list().map((d) => d.name);

describe('a no that comes late', () => {
  it('takes that phone back, and leaves a new code for another phone as it is', async () => {
    const a = await letIn('Phone A');
    shown = await service.pair();
    const code = letters();
    views = [];
    expect((await post('pair/code/finish', a.p.finish(false))).ok).toBe(true);
    expect(names()).toEqual([]);
    expect(await use(a.key)).toBe(401);
    // The page hears of it, and has nothing in it that takes the code off the screen.
    expect(views.length).toBeGreaterThan(0);
    for (const v of views) expect(v).toMatchObject({ code, ended: null });
    await letIn('Phone B');
    expect(names()).toEqual(['Phone B']);
  });

  it('leaves the question about another phone alone too', async () => {
    const a = await letIn('Phone A');
    shown = await service.pair();
    const b = await toNumber(new TypedPhone(letters(), shown.fingerprint, 'Phone B'));
    await post('pair/code/finish', a.p.finish(false));
    expect(view()).toMatchObject({ ask: { name: 'Phone B', number: b.number }, ended: null });
  });

  it('is the last word where the page still says that it is connected, and no notice says otherwise', async () => {
    const a = await letIn();
    expect(view().ended).toMatchObject({ how: 'connected', name: 'Pixel 9' });
    views = [];
    await post('pair/code/finish', a.p.finish(false));
    expect(views.at(-1)!.ended).toEqual({ how: 'gone', name: 'Pixel 9' });
    expect(names()).toEqual([]);
    expect(notes).toEqual([]);
  });
});

describe('the last answer', () => {
  it('is given again after the page is left and after a new code is shown', async () => {
    const a = await letIn();
    service.typed!.stop();
    expect((await post('pair/code/finish', a.p.finish(true))).data).toMatchObject({ deviceKey: a.key });
    shown = await service.pair();
    expect((await post('pair/code/finish', a.p.finish(true))).data).toMatchObject({ deviceKey: a.key });
  });

  it('is forgotten when the link goes off, another network is picked, the phone is removed or its key is used', async () => {
    for (const [why, drop] of [
      ['off', async () => void (await service.setEnabled(false), (port = (await service.setEnabled(true)).port))],
      ['network', async () => void (port = (await service.setListen('all')).port)],
      ['removed', (id: string) => service.revoke(id)],
      ['used', async (_: string, key: string) => void (await use(key))],
    ] as [string, (id: string, key: string) => unknown][]) {
      shown = await service.pair();
      const a = await letIn();
      await drop(a.id, a.key);
      expect(await post('pair/code/finish', a.p.finish(true)), why).toMatchObject({ status: 410, code: 'code_over' });
    }
  });
});

describe('a phone whose key never arrived', () => {
  it('is gone after ten minutes, by letters and by the square code', async () => {
    await letIn('By letters');
    shown = await service.pair();
    await post('pair', { token: shown.code, deviceName: 'By the square code', platform: 'ios' });
    expect(names()).toEqual(['By letters', 'By the square code']);
    later(PAIR_WINDOW_MS);
    expect(names()).toEqual([]);
    expect(notes).toEqual([]);
  });

  it('and one that used it stays, with one notice at its first call', async () => {
    const a = await letIn('By letters');
    shown = await service.pair();
    const r = await post('pair', { token: shown.code, deviceName: 'By the square code', platform: 'ios' });
    const keys = [a.key, r.data!.deviceKey as string];
    for (const k of [...keys, ...keys]) expect(await use(k)).toBe(404);
    expect(notes).toEqual([
      "A phone paired with Nightport: By letters can now use your chats. Remove it in Settings, Your phone, if that wasn't you.",
      "A phone paired with Nightport: By the square code can now use your chats. Remove it in Settings, Your phone, if that wasn't you.",
    ]);
    later(60 * 24 * 60 * 60_000);
    expect(names()).toEqual(['By letters', 'By the square code']);
    for (const k of keys) expect(await use(k)).toBe(404);
    expect(notes).toHaveLength(2);
  });
});

describe('very many calls from one address', () => {
  it('are refused before they are read, and a minute later it goes on', async () => {
    const a = await toNumber();
    // Two phones that ask for two minutes, with a lost answer now and then, stay far below it.
    expect(TYPED_CALLS_PER_MINUTE).toBeGreaterThanOrEqual(2 * 30 * 2);
    for (let i = 0; i < TYPED_CALLS_PER_MINUTE - 2; i++)
      expect((await post('pair/code/finish', a.p.finish(true))).status).toBe(202);
    // Not JSON at all: who reads it says 400.
    for (const call of ['start', 'prove', 'finish', 'other'])
      expect(await post(`pair/code/${call}`, undefined)).toMatchObject({ status: 429, code: 'rate_limited' });
    service.typed!.answer(view().ask!.id, true);
    later(60_001);
    expect((await post('pair/code/finish', a.p.finish(true))).status).toBe(200);
  });
});

describe('this PC is moved, or sleeps', () => {
  it('its code goes when it is on another network: the letters say where it was', async () => {
    await service.close();
    home = '127.0.0.1';
    service = make(true);
    port = (await service.setEnabled(true)).port;
    shown = await service.pair();
    await service.apply();
    expect(letters()).toBe(shown.typed!.code);
    // Away for a moment, and back: still the same.
    home = '127.0.0.2';
    await service.apply();
    expect(view()).toMatchObject({ code: null, over: 'off' });
    shown = await service.pair();
    expect(shown.typed!.address).toContain('127.0.0.2');
  });

  it('a yes that comes after the question is over takes the question away', async () => {
    await toNumber();
    const { id } = view().ask!;
    views = [];
    later(ASK_MS);
    expect(service.typed!.answer(id, true)).toBe(false);
    expect(views.at(-1)).toMatchObject({ ask: null, ended: { how: 'no-answer' } });
  });

  it('a call that finds the code too old tells the page', async () => {
    const p = new TypedPhone(letters(), shown.fingerprint);
    views = [];
    later(CODE_MS);
    await startOf(p);
    expect(views.at(-1)).toMatchObject({ code: null, over: 'time' });
  });
});

describe('a phone and a PC of other versions', () => {
  it('is switched off in the app: no code on the page, and the calls are as unknown as on an older PC', async () => {
    expect(TYPED_PAIRING).toBe(false);
    await service.close();
    await begin();
    expect(service.typed).toBeNull();
    expect(shown).not.toHaveProperty('typed');
    const p = new TypedPhone(guess(), shown.fingerprint);
    for (const call of ['start', 'prove', 'finish'])
      expect(await post(`pair/code/${call}`, p.start())).toMatchObject({ status: 401, code: 'unpaired' });
    // Scanning goes on as before.
    expect((await post('pair', { token: shown.code, deviceName: 'X', platform: 'android' })).ok).toBe(true);
  });

  // The public source has no phone app.
  const phoneSwitch = path.join(__dirname, '../../phone/lib/link/typed_pairing.dart');
  it.skipIf(!existsSync(phoneSwitch))('has one switch for each app, and both say the same', () => {
    const dart = readFileSync(phoneSwitch, 'utf8');
    const on = /const typedPairing = bool\.fromEnvironment\('NIGHTPORT_TYPED_PAIRING'(, defaultValue: true)?\);/.exec(
      dart,
    );
    expect(on).not.toBeNull();
    expect(on![1] !== undefined).toBe(TYPED_PAIRING);
  });

  it('says which of the two is too old, and never goes on with less', async () => {
    const said = new TypedPhone(letters(), shown.fingerprint).start();
    expect(await post('pair/code/start', { ...said, v: 0 })).toMatchObject({ status: 426, code: 'app_old' });
    expect(await post('pair/code/start', { ...said, v: 2 })).toMatchObject({ status: 426, code: 'pc_old' });
    expect(await miss()).toMatchObject({ left: CODE_TRIES - 1 });
  });

  it('phones paired before stay, and the square code works beside the letters', async () => {
    const r = await post('pair', { token: shown.code, deviceName: 'Old phone', platform: 'android' });
    shown = await service.pair();
    const { p } = await toNumber();
    service.typed!.answer(view().ask!.id, true);
    await post('pair/code/finish', p.finish(true));
    expect(service.devices.list().map((d) => d.name)).toEqual(['Old phone', 'Pixel 9']);
    expect(service.devices.check(r.data!.deviceKey as string)).not.toBeNull();
  });

  it('ten phones are the most: said before a try is used, and no eleventh at the end', async () => {
    const add = (n: number) => {
      for (let i = 0; i < n; i++) service.devices.check(service.devices.pair(`Phone ${i}`).key);
    };
    const waiting = new TypedPhone(letters(), shown.fingerprint);
    add(9);
    const { p } = await toNumber(waiting);
    service.typed!.answer(view().ask!.id, true);
    add(1);
    expect(await post('pair/code/finish', p.finish(true))).toMatchObject({ status: 409, code: 'phones_full' });
    expect(view().ended).toMatchObject({ how: 'full' });
    expect((await service.pair()).typed).toMatchObject({ code: null, over: 'full' });
    // The tenth came in by the square code while the letters were on screen.
    service.devices.revoke(service.devices.list()[0]!.id);
    shown = await service.pair();
    const code = letters();
    service.devices.pair('Tablet');
    const r = await startOf(new TypedPhone(code, shown.fingerprint));
    expect(r).toMatchObject({ status: 409, code: 'phones_full' });
    expect(service.devices.list()).toHaveLength(10);
  });
});

describe("the phone's name in the question", () => {
  it('loses signs that hide or turn text, and is never long or empty', () => {
    expect(shownName('Pixel 9')).toBe('Pixel 9');
    expect(shownName('Anna\u2019s iPhone \u{1F33B}')).toBe('Anna\u2019s iPhone \u{1F33B}');
    expect(shownName('ab\u202Ecd\u200B\u0007\u2066ef\nIt is safe')).toBe('abcdef It is safe');
    expect([...shownName('\u{1F33B}'.repeat(100))]).toHaveLength(60);
    expect(shownName('\u200B\u202E')).toBe('A phone');
    expect(CODE_LETTERS).toHaveLength(31);
  });
});

import { execFileSync } from 'node:child_process';
import type { IncomingMessage } from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dh, generateKeyPair, type KeyPair } from '../../electron/link/noise';
import { samePhoneSeal } from '../../electron/link/pair-math';
import { PROOF_MS } from '../../electron/link/same-phone';
import { LinkService } from '../../electron/link/service';
import { PAIR_WINDOW_MS, PROVE_MS } from '../../electron/remote/devices';
import { TypedPhone } from '../fakes/typed-phone';

// A phone that is paired again takes its old place in the list when it proves that it is the same one
// (docs/PAIRING.md, "Paired again"): the real service over real HTTPS, and what somebody would try who wants to push
// a phone out with an old answer, another key, or only its name.
let settings: Map<string, unknown>;
let secrets: Map<string, string | null>;
let service: LinkService;
let port: number;
let agent: https.Agent;

const text = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const bytes = (s: unknown) => new Uint8Array(Buffer.from(s as string, 'base64url'));
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  agent = new https.Agent({ keepAlive: true });
  settings = new Map();
  secrets = new Map();
  service = new LinkService({
    settings: {
      getSetting: <T>(k: string, f: T) => (settings.has(k) ? (structuredClone(settings.get(k)) as T) : f),
      setSetting: (k, v) => void settings.set(k, structuredClone(v)),
    },
    secrets: { get: (n) => secrets.get(n) ?? null, set: (n, v) => void secrets.set(n, v) },
    call: () => undefined,
    log: { info: () => undefined, warn: () => undefined },
    notify: () => undefined,
    typedPairing: true,
    appVersion: '2.0.0',
    edition: 'public',
    pcName: 'Living room PC',
    hostOverride: '127.0.0.1',
    port: 0,
  });
  port = (await service.setEnabled(true)).port;
});
afterEach(async () => {
  vi.useRealTimers();
  agent.destroy();
  await service.close();
});

interface Reply {
  status: number;
  code?: string;
  data?: Record<string, unknown>;
}
function call(method: string, at: string, json?: unknown, key?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: `/api/v1/${at}`,
        agent,
        rejectUnauthorized: false,
        headers: {
          ...(json === undefined ? {} : { 'content-type': 'application/json' }),
          ...(key ? { authorization: `Bearer ${key}` } : {}),
        },
      },
      (res) => {
        let b = '';
        res.on('data', (c: Buffer) => (b += c.toString()));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, ...(JSON.parse(b) as object) }));
      },
    );
    req.on('error', reject);
    req.end(json === undefined ? undefined : JSON.stringify(json));
  });
}

interface Phone {
  id: string;
  key: string;
  pcId: string;
  fingerprint: string;
}
/** By the square code, or its parts typed by hand: the same call. Uses its key once, as the app does. */
async function pair(me: KeyPair | null, name = 'Android phone', use = true): Promise<Phone> {
  const shown = await service.pair();
  const body = { token: shown.code, deviceName: name, platform: 'android' };
  const r = await call('POST', 'pair', me ? { ...body, identityKey: text(me.publicKey) } : body);
  const p = phoneOf(r, shown.fingerprint);
  if (use) expect((await call('GET', 'hello', undefined, p.key)).data).toMatchObject({ samePhone: true });
  return p;
}
const phoneOf = (r: Reply, fingerprint: string): Phone => ({
  id: r.data!.deviceId as string,
  key: r.data!.deviceKey as string,
  pcId: r.data!.pcId as string,
  fingerprint,
});
/** By the eight letters. */
async function pairTyped(me: KeyPair, name = 'Android phone'): Promise<Phone> {
  const shown = await service.pair();
  const p = new TypedPhone(shown.typed!.code!, shown.fingerprint, name);
  const a = await call('POST', 'pair/code/start', p.start());
  await call('POST', 'pair/code/prove', p.prove(a.data as { y: string; random: string }));
  service.typed!.answer(service.typed!.view().ask!.id, true);
  const phone = phoneOf(await call('POST', 'pair/code/finish', p.finish(true, text(me.publicKey))), shown.fingerprint);
  expect(service.typed!.view().ended).toEqual({ how: 'connected', name, deviceId: phone.id });
  await call('GET', 'hello', undefined, phone.key);
  return phone;
}

const ask = (p: Phone) => call('POST', 'same-phone/ask', {}, p.key);
/** What the phone answers, with any part of it made wrong. */
function seal(p: Phone, me: KeyPair, q: Reply, wrong: Partial<Parameters<typeof samePhoneSeal>[1]> = {}): string {
  const pcPoint = bytes(q.data!.point);
  return text(
    samePhoneSeal(dh(me, pcPoint), {
      pcId: p.pcId,
      deviceId: p.id,
      fingerprint: bytes(p.fingerprint),
      random: bytes(q.data!.random),
      pcPoint,
      phoneKey: me.publicKey,
      ...wrong,
    }),
  );
}
const prove = (p: Phone, sealed: string) => call('POST', 'same-phone/prove', { seal: sealed }, p.key);
const names = () => service.status().devices.map((d) => [d.id, d.name]);
const works = async (p: Phone) => (await call('GET', 'hello', undefined, p.key)).status;

describe('the same phone, paired again', () => {
  for (const [way, again] of [
    ['the square code, or its parts by hand', pair],
    ['the typed letters', pairTyped],
  ] as const)
    it(`takes its old place, by ${way}`, async () => {
      const me = generateKeyPair();
      const old = await pair(me, 'Kitchen phone');
      later(60_000);
      const now = await again(me, 'Android phone');
      // Complete, and still both: the old one goes only for a proof.
      expect(names()).toEqual([
        [old.id, 'Kitchen phone'],
        [now.id, 'Android phone'],
      ]);
      expect(await works(old)).toBe(200);

      const r = await prove(now, seal(now, me, await ask(now)));
      expect(r).toMatchObject({ status: 200, data: { replaced: true, mayApproveAway: false } });
      // Its name stays. What it was allowed from elsewhere doesn't, until I say so.
      expect(service.status().devices).toMatchObject([
        { id: now.id, name: 'Kitchen phone', approveRemote: false, again: true },
      ]);
      expect(await works(old)).toBe(401);
      expect(await works(now)).toBe(200);
      const [mine] = service.setApproveRemote(now.id, true).devices;
      expect(mine).toMatchObject({ approveRemote: true });
      expect(mine).not.toHaveProperty('again');
    });

  it('ends what the old key had running, and takes every older entry of it', async () => {
    const me = generateKeyPair();
    const first = await pair(me);
    const second = await pair(me);
    const stream = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = https.get(
        {
          host: '127.0.0.1',
          port,
          path: '/api/v1/events',
          rejectUnauthorized: false,
          headers: { authorization: `Bearer ${first.key}` },
        },
        resolve,
      );
      req.on('error', reject);
    });
    const ended = new Promise<void>((resolve) => stream.on('close', resolve).resume());
    const third = await pair(me);
    await prove(third, seal(third, me, await ask(third)));
    await ended;
    expect(names()).toEqual([[third.id, 'Android phone']]);
    expect([await works(first), await works(second)]).toEqual([401, 401]);
  });

  it('leaves other phones alone, of the same name too', async () => {
    const other = await pair(generateKeyPair());
    const me = generateKeyPair();
    const old = await pair(me);
    const now = await pair(me);
    await prove(now, seal(now, me, await ask(now)));
    expect(names().map(([id]) => id)).toEqual([other.id, now.id]);
    expect(await works(old)).toBe(401);
    // That one can't be told from it: I am asked.
    expect(service.status().devices[1]).toMatchObject({ older: [other.id] });
  });

  it('with nothing before it, a phone keeps what it has', async () => {
    const me = generateKeyPair();
    const only = await pair(me);
    const r = await prove(only, seal(only, me, await ask(only)));
    expect(r.data).toEqual({ replaced: false, mayApproveAway: true });
    expect(service.status().devices[0]).not.toHaveProperty('again');
  });
});

describe('somebody who wants a phone out of the list', () => {
  let me: KeyPair;
  let old: Phone;
  beforeEach(async () => {
    me = generateKeyPair();
    old = await pair(me);
  });
  const stays = async () => {
    expect(names().map(([id]) => id)).toContain(old.id);
    expect(await works(old)).toBe(200);
  };

  it('an old answer is worth nothing: not twice, not for another question', async () => {
    const fresh = await pair(me);
    const q = await ask(fresh);
    const good = seal(fresh, me, q);
    // A newer question takes the place of the one before.
    await ask(fresh);
    expect(await prove(fresh, good)).toMatchObject({ status: 403, code: 'not_same' });
    await stays();
    // And there is one answer to a question, right or wrong.
    const again = seal(fresh, me, await ask(fresh));
    expect((await prove(fresh, 'A'.repeat(86))).code).toBe('not_same');
    expect((await prove(fresh, again)).code).toBe('not_same');
    await stays();
  });

  it('an answer that waited too long, or made for another pairing, PC or certificate', async () => {
    const fresh = await pair(me);
    const slow = seal(fresh, me, await ask(fresh));
    later(PROOF_MS);
    expect((await prove(fresh, slow)).code).toBe('not_same');
    for (const wrong of [
      { deviceId: old.id },
      { pcId: 'another-pc' },
      { fingerprint: new Uint8Array(32) },
      { random: new Uint8Array(32) },
    ])
      expect((await prove(fresh, seal(fresh, me, await ask(fresh), wrong))).code, JSON.stringify(wrong)).toBe(
        'not_same',
      );
    await stays();
  });

  it('who only knows the public key can pair with it, and prove nothing', async () => {
    const thief = generateKeyPair();
    const fake = await pair({ ...thief, publicKey: me.publicKey });
    const q = await ask(fake);
    expect((await prove(fake, seal(fake, thief, q))).code).toBe('not_same');
    expect((await prove(fake, seal(fake, thief, await ask(fake), { phoneKey: me.publicKey }))).code).toBe('not_same');
    await stays();
  });

  it('another key proves itself, and that takes nobody else out', async () => {
    const thief = generateKeyPair();
    const other = await pair(thief);
    const r = await prove(other, seal(other, thief, await ask(other)));
    expect(r.data).toEqual({ replaced: false, mayApproveAway: true });
    await stays();
  });

  it('only the name, with no key at all or one that fits everything', async () => {
    const plain = await pair(null);
    expect((await ask(plain)).code).toBe('not_same');
    const low = await pair({ privateKey: new Uint8Array(32), publicKey: new Uint8Array(32) });
    await ask(low);
    expect((await prove(low, 'A'.repeat(86))).code).toBe('not_same');
    await stays();
  });

  it('a pairing cut off halfway leaves the old phone working', async () => {
    // Its key never arrived.
    await pair(me, 'Android phone', false);
    later(PAIR_WINDOW_MS);
    expect(names().map(([id]) => id)).toEqual([old.id]);
    await stays();
    // It asked, and was gone before it answered.
    const gone = await pair(me);
    await ask(gone);
    await stays();
  });

  it('only as part of a pairing: later the list is mine alone', async () => {
    const fresh = await pair(me);
    later(PAIR_WINDOW_MS);
    expect((await ask(fresh)).code).toBe('not_same');
    await stays();
  });

  it('and the older phone may not take out the newer one', async () => {
    const fresh = await pair(me);
    const r = await prove(old, seal(old, me, await ask(old)));
    expect(r.data).toMatchObject({ replaced: false });
    expect(names().map(([id]) => id)).toEqual([old.id, fresh.id]);
  });
});

describe('two of one name that can not be told apart', () => {
  it('I am asked once the new one is there, and nothing goes by itself', async () => {
    const before = await pair(generateKeyPair());
    const fresh = await pair(generateKeyPair(), 'Android phone', false);
    expect(service.status().devices[1]).not.toHaveProperty('older');
    await works(fresh);
    const [a, b] = service.status().devices;
    expect(a).not.toHaveProperty('older');
    expect(b).toMatchObject({ id: fresh.id, older: [before.id] });
    await pair(generateKeyPair(), 'Pixel 9');
    expect(service.status().devices[2]).not.toHaveProperty('older');
  });

  it('a phone app from before this gives no proof: both stay, and I am asked a moment later', async () => {
    const me = generateKeyPair();
    const before = await pair(me);
    const fresh = await pair(me);
    // A newer app would be proving it now.
    expect(service.status().devices[1]).not.toHaveProperty('older');
    later(PROVE_MS);
    expect(service.status().devices[1]).toMatchObject({ id: fresh.id, older: [before.id], approveRemote: true });
    expect([await works(before), await works(fresh)]).toEqual([200, 200]);
  });
});

const dart = process.platform === 'win32' ? 'dart.bat' : 'dart';
const shell = process.platform === 'win32';
const hasDart = (() => {
  try {
    execFileSync(dart, ['--version'], { stdio: 'ignore', shell });
    return true;
  } catch {
    return false;
  }
})();

it.skipIf(!hasDart)(
  "the phone app's own code is taken for the same phone",
  async () => {
    const { execFile } = await import('node:child_process');
    const me = generateKeyPair();
    const old = await pair(me, 'Zo\u00eb\u2019s phone');
    const shown = await service.pair();
    const said = await new Promise<string>((resolve, reject) =>
      execFile(
        dart,
        ['run', 'tool/same_phone.dart', Buffer.from(shown.url).toString('base64url'), text(me.privateKey)],
        { cwd: path.join(__dirname, '..', '..', 'phone'), shell },
        (e, out) => (e ? reject(e) : resolve(out)),
      ),
    );
    expect(JSON.parse(said.trim().split('\n').at(-1)!)).toEqual({ replaced: true, mayApproveAway: false });
    expect(service.status().devices).toMatchObject([{ name: 'Zo\u00eb\u2019s phone', again: true }]);
    expect(await works(old)).toBe(401);
  },
  180_000,
);

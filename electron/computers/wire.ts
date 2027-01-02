// How one PC asks another for its workspace, over what the phone link already has: the HTTPS server
// with its pinned certificate, and the Noise sessions made from each PC's identity key (link/noise.ts).
// There is no key of its own for this: a PC proves who it is with its identity key, whose private
// half never leaves it, so there is nothing to keep, send or log. Two calls, both POST:
//   /api/v1/computers/pair  { hello }      IK, first contact: token, PC id and name, sealed to the
//                                          key in the invitation. Answered { frames: [hello] }.
//   /api/v1/computers/read  { id, hello }  KK, both keys known. Answered { frames: [hello, ...sealed] }.
// Over a relay the same read goes on a lane like a phone's (link/relay.ts). No Electron imports.
import { createHash } from 'node:crypto';
import https from 'node:https';
import { BlockList, isIPv4 } from 'node:net';
import type { TLSSocket } from 'node:tls';
import { z } from 'zod';
import { UserError } from '../store/repo';
import { fingerprintOf } from '../link/cert';
import { SealedChannel, decodeInner, encodeJson, handshakeFrame, readHandshakeFrame } from '../link/frame';
import { Handshake, linkPrologue, type HandshakeResult, type KeyPair } from '../link/noise';
import type { RelaySocket } from '../link/relay';
import { SNAPSHOT, cleanName } from './snapshot';

export const PAIR_PATH = '/api/v1/computers/pair';
export const READ_PATH = '/api/v1/computers/read';
/** One try at one address, from connecting to the last byte. */
const TRY_MS = 8000;
const MAX_ANSWER_BYTES = 1024 * 1024;

export const READER_ID = /^[0-9a-f]{12}$/;
const KEY = /^[A-Za-z0-9_-]{43}$/;
const PC_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const keyText = (k: Uint8Array) => Buffer.from(k).toString('base64url');
export const keyBytes = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));

/** A PC's identity in a form to compare by eye: from its public key, the same on both screens. */
export const identityWords = (publicKey: Uint8Array) =>
  createHash('sha256').update(publicKey).digest('hex').slice(0, 16).toUpperCase().match(/.{4}/g)!.join('-');

/** Six digits both PCs show for one pairing try, from the handshake both took part in. */
export const pairingCode = (r: HandshakeResult) =>
  String(Buffer.from(r.handshakeHash).readUInt32BE(0) % 1_000_000)
    .padStart(6, '0')
    .replace(/(...)/, '$1 ');

const NEAR = new BlockList();
for (const [net, bits] of [
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
] as const) // prettier-ignore
  NEAR.addSubnet(net, bits, 'ipv4');
/** An address of my own network, Tailscale's included. No other is ever connected to. */
export const isNear = (host: string) => isIPv4(host) && NEAR.check(host, 'ipv4');

// ---- The invitation: what one PC shows and I paste on the other ----

export interface Invite {
  hosts: string[];
  port: number;
  /** The link certificate's fingerprint, which the other PC accepts and nothing else. */
  fingerprint: string;
  pcId: string;
  identityKey: string;
  token: string;
  name: string;
}

export function inviteLink(i: Invite): string {
  const q = new URLSearchParams({
    v: '1',
    h: i.hosts.join(','),
    p: String(i.port),
    fp: i.fingerprint,
    pc: i.pcId,
    k: i.identityKey,
    t: i.token,
    n: i.name,
  });
  return `nightport://computer?${q}`;
}

export function readInvite(text: string): Invite {
  const bad = new UserError("That isn't an invitation from another computer. Copy the whole line it shows.");
  const said = text.trim();
  if (said.length > 2000 || !said.startsWith('nightport://computer?')) throw bad;
  const q = new URLSearchParams(said.slice(said.indexOf('?') + 1));
  if (q.get('v') !== '1') throw new UserError('That invitation is from a newer Nightport. Update this computer first.');
  const invite: Invite = {
    hosts: (q.get('h') ?? '').split(','),
    port: Number(q.get('p')),
    fingerprint: q.get('fp') ?? '',
    pcId: q.get('pc') ?? '',
    identityKey: q.get('k') ?? '',
    token: q.get('t') ?? '',
    name: cleanName(q.get('n') ?? '') || 'A computer',
  };
  if (
    !PC_ID.test(invite.pcId) ||
    ![invite.fingerprint, invite.identityKey, invite.token].every((k) => KEY.test(k)) ||
    !isPort(invite.port)
  )
    throw bad;
  if (invite.hosts.length > 16 || !invite.hosts.every(isNear))
    throw new UserError("That invitation leads outside your own network, so Nightport won't use it.");
  return invite;
}

const isPort = (n: number) => Number.isInteger(n) && n > 0 && n < 65_536;

// ---- What is said ----

export const PAIR_HELLO = z.object({
  token: z.string().max(100),
  pcId: z.string().regex(PC_ID),
  name: z.string().max(200),
});
export const READ_HELLO = z.object({ have: z.string().max(40).nullable() });

export const ANSWER = z.discriminatedUnion('state', [
  /** Nobody said yes on that PC yet. */
  z.object({ state: z.literal('waiting') }),
  /** Nothing changed since the revision I have. */
  z.object({ state: z.literal('same') }),
  z.object({
    state: z.literal('ok'),
    rev: z.string().max(40),
    /** Where that PC is now, for when its addresses change. */
    hosts: z.array(z.string().max(15)).max(16),
    port: z.number(),
    snapshot: SNAPSHOT,
  }),
]);
export type Answer = z.infer<typeof ANSWER>;

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
export const jsonOf = (bytes: Uint8Array): unknown =>
  JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

/** The answering side: a hello read, and what goes back. */
export function answerHello(o: {
  pattern: 'IK' | 'KK';
  pcId: string;
  readerId: string | null;
  me: KeyPair;
  them?: Uint8Array;
  hello: string;
}): {
  said: unknown;
  finish(payload?: unknown): { frames: string[]; result: HandshakeResult };
  seal(value: unknown): string[];
} {
  const hs = new Handshake({
    pattern: o.pattern,
    initiator: false,
    prologue: linkPrologue(o.pcId, o.readerId),
    s: o.me,
    ...(o.them ? { rs: o.them } : {}),
  });
  const said = jsonOf(hs.readMessage(readHandshakeFrame(new Uint8Array(Buffer.from(o.hello, 'base64')))));
  const finish = (payload: unknown = {}) => {
    const frames = [b64(handshakeFrame(hs.writeMessage(bytesOf(payload))))];
    return { frames, result: hs.result() };
  };
  return {
    said,
    finish,
    seal: (value) => {
      const { frames, result } = finish();
      const channel = new SealedChannel(result.send, result.receive);
      return [...frames, ...channel.seal(encodeJson(value)).map(b64)];
    },
  };
}

// ---- Asking ----

/** Why nothing came: `removed` is that PC's own word that this one may not (or no longer) read it. */
export class AskError extends Error {
  constructor(
    readonly why: 'offline' | 'other' | 'removed' | 'off' | 'refused',
    message: string,
  ) {
    super(message);
  }
}

export interface Place {
  pcId: string;
  hosts: string[];
  port: number;
  fingerprint: string;
  identityKey: string;
}

/** One POST, sent only once the certificate turned out to be the one the invitation named. */
function post(host: string, place: Place, path: string, body: unknown, signal: AbortSignal): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const fail = (e: unknown) => reject(e instanceof AskError ? e : new AskError('offline', "It can't be reached."));
    const req = https.request(
      {
        host,
        port: place.port,
        path,
        method: 'POST',
        agent: false,
        // The certificate is its own; what counts is the fingerprint, checked below before anything is sent.
        rejectUnauthorized: false,
        minVersion: 'TLSv1.2',
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(TRY_MS)]),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('error', fail);
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > MAX_ANSWER_BYTES) return void req.destroy(new AskError('other', 'Its answer is too long.'));
          chunks.push(c);
        });
        res.on('end', () => {
          if (res.statusCode === 401)
            return reject(new AskError('removed', "That computer doesn't let this one see its workspace."));
          if (res.statusCode === 404)
            return reject(new AskError('off', "That computer isn't sharing its workspace now."));
          if (res.statusCode !== 200) return reject(new AskError('refused', "That computer couldn't answer just now."));
          try {
            const frames = (JSON.parse(Buffer.concat(chunks).toString('utf8')) as { data?: { frames?: unknown } }).data
              ?.frames;
            resolve(z.array(z.string()).min(1).max(64).parse(frames));
          } catch {
            reject(new AskError('other', "Its answer couldn't be read."));
          }
        });
      },
    );
    req.on('error', fail);
    req.on('socket', (s) =>
      s.once('secureConnect', () => {
        const cert = (s as TLSSocket).getPeerX509Certificate();
        if (!cert || fingerprintOf(cert.raw) !== place.fingerprint)
          return void req.destroy(
            new AskError('other', 'A different computer, or a new certificate, is at that address.'),
          );
        req.end(JSON.stringify(body));
      }),
    );
  });
}

/** Each address in turn until one is that PC. */
async function anywhere<T>(place: Place, act: (host: string) => Promise<T>): Promise<T> {
  let last = new AskError('offline', "It can't be reached.");
  for (const host of place.hosts.filter(isNear)) {
    try {
      return await act(host);
    } catch (e) {
      if (!(e instanceof AskError)) throw e;
      // That PC itself answered: no other address will say anything else.
      if (e.why !== 'offline' && e.why !== 'other') throw e;
      if (last.why === 'offline') last = e;
    }
  }
  throw last;
}

/** What one side of an opened session makes of a bad answer: never the bytes, only that it was bad. */
function opened<T>(read: () => T): T {
  try {
    return read();
  } catch (e) {
    if (e instanceof AskError) throw e;
    throw new AskError('other', "Its answer couldn't be read.");
  }
}

/** Asks to be let in: the other PC then shows the same six digits and waits for a yes there. */
export function askToPair(
  invite: Invite,
  me: { key: KeyPair; pcId: string; name: string },
  signal: AbortSignal,
): Promise<{ id: string; code: string }> {
  return anywhere(invite, async (host) => {
    const hs = new Handshake({
      pattern: 'IK',
      initiator: true,
      prologue: linkPrologue(invite.pcId, null),
      s: me.key,
      rs: keyBytes(invite.identityKey),
    });
    const hello = b64(handshakeFrame(hs.writeMessage(bytesOf({ token: invite.token, pcId: me.pcId, name: me.name }))));
    const [first] = await post(host, invite, PAIR_PATH, { hello }, signal);
    return opened(() => {
      const said = jsonOf(hs.readMessage(readHandshakeFrame(new Uint8Array(Buffer.from(first!, 'base64')))));
      return { id: z.object({ id: z.string().regex(READER_ID) }).parse(said).id, code: pairingCode(hs.result()) };
    });
  });
}

/** Reads the other PC's workspace on my own network. `have`: the revision I already hold. */
export function askToRead(
  place: Place & { id: string },
  key: KeyPair,
  have: string | null,
  signal: AbortSignal,
): Promise<Answer> {
  return anywhere(place, async (host) => {
    const hs = new Handshake({
      pattern: 'KK',
      initiator: true,
      prologue: linkPrologue(place.pcId, place.id),
      s: key,
      rs: keyBytes(place.identityKey),
    });
    const hello = b64(handshakeFrame(hs.writeMessage(bytesOf({ have }))));
    const [first, ...sealed] = await post(host, place, READ_PATH, { id: place.id, hello }, signal);
    return opened(() => {
      hs.readMessage(readHandshakeFrame(new Uint8Array(Buffer.from(first!, 'base64'))));
      const r = hs.result();
      const channel = new SealedChannel(r.send, r.receive);
      for (const f of sealed) {
        const m = channel.open(new Uint8Array(Buffer.from(f, 'base64')));
        if (m && m !== 'closed') return ANSWER.parse(jsonValue(m));
      }
      throw new AskError('other', "Its answer couldn't be read.");
    });
  });
}

function jsonValue(message: Uint8Array): unknown {
  const inner = decodeInner(message);
  if (inner.kind !== 'json') throw new AskError('other', "Its answer couldn't be read.");
  return inner.value;
}

export interface RelayWay {
  url: string;
  token(): Promise<string | null>;
  connect?(url: string): RelaySocket;
}

/** The same read over a relay: a lane of its own for this one question, then it hangs up. */
export async function askOverRelay(
  way: RelayWay,
  place: { id: string; pcId: string; identityKey: string },
  key: KeyPair,
  have: string | null,
  signal: AbortSignal,
): Promise<Answer> {
  const away = () => new AskError('offline', "It can't be reached.");
  const token = await way.token().catch(() => null);
  if (!token || signal.aborted) throw away();
  const hs = new Handshake({
    pattern: 'KK',
    initiator: true,
    prologue: linkPrologue(place.pcId, place.id),
    s: key,
    rs: keyBytes(place.identityKey),
  });
  const ws = way.connect ? way.connect(way.url) : (new WebSocket(way.url) as unknown as RelaySocket);
  ws.binaryType = 'arraybuffer';
  const end = AbortSignal.any([signal, AbortSignal.timeout(TRY_MS)]);
  let channel: SealedChannel | null = null;
  let checked = false;
  try {
    return await new Promise<Answer>((resolve, reject) => {
      const send = (value: unknown) => {
        for (const f of channel!.seal(encodeJson(value))) ws.send(f);
      };
      const onMessage = (data: unknown) => {
        if (typeof data === 'string') {
          const m = JSON.parse(data) as { type?: string; pc?: boolean };
          if (m.type !== 'ready') return;
          if (m.pc !== true) return reject(away());
          return ws.send(handshakeFrame(hs.writeMessage()));
        }
        const bytes = new Uint8Array(data as ArrayBuffer);
        if (!channel) {
          hs.readMessage(readHandshakeFrame(bytes));
          const r = hs.result();
          channel = new SealedChannel(r.send, r.receive);
          // Where a phone gives its key, a PC says who it is: the session itself is its proof.
          return send({ deviceKey: place.id });
        }
        const m = channel.open(bytes);
        if (m === null) return;
        if (m === 'closed') return reject(away());
        if (!checked) {
          checked = true;
          return send({ id: 1, method: 'POST', path: READ_PATH, body: { have } });
        }
        const said = z.object({ status: z.number(), body: z.object({ data: z.unknown() }) }).parse(jsonValue(m));
        if (said.status === 401)
          return reject(new AskError('removed', "That computer doesn't let this one see its workspace."));
        if (said.status !== 200) return reject(new AskError('refused', "That computer couldn't answer just now."));
        resolve(ANSWER.parse(said.body.data));
      };
      ws.onopen = () =>
        ws.send(JSON.stringify({ type: 'auth', token, role: 'phone', pc: place.pcId, device: place.id }));
      ws.onmessage = (ev) => {
        try {
          opened(() => onMessage(ev.data));
        } catch (e) {
          reject(e as Error);
        }
      };
      ws.onclose = () => reject(away());
      ws.onerror = () => reject(away());
      end.addEventListener('abort', () => reject(away()), { once: true });
    });
  } finally {
    try {
      ws.close(1000, 'done');
    } catch {
      // Already gone.
    }
  }
}

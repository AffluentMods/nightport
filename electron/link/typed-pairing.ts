// Pairing a phone by eight typed letters (docs/PAIRING.md): the code on screen, the runs that are made with it, and
// the question on the PC. Everything lives in memory and ends with the app. The phone goes first in every step, a
// begun run is a used try whether or not it is finished, and the phone's key is made only after a yes on both sides.
// server.ts hands the three calls here. No Electron imports.
import { randomBytes } from 'node:crypto';
import type { TypedPairingView } from '../shared/types';
import { invalid, LinkError } from './core';
import {
  cpaceKey,
  cpacePoint,
  finishSeal,
  newCode,
  numberOf,
  pairContext,
  pcSeal,
  phoneSays,
  phoneSeal,
  promiseOf,
  sameBytes,
  spaced,
  times,
} from './pair-math';

/**
 * The switch for pairing by a typed code. Off until somebody who didn't build it has checked it (docs/PAIRING.md).
 * Off, the page shows no code and the three calls are unknown, as on an older PC. The phone app has its own:
 * `typedPairing` in phone/lib/link/typed_pairing.dart.
 */
export const TYPED_PAIRING = false;

export const PAIR_VERSION = 1;
export const CODE_MS = 10 * 60_000;
/** Begun runs one code is good for, from everybody together. */
export const CODE_TRIES = 5;
/** From a run's start to its proof. */
export const RUN_MS = 10_000;
/** How long the question waits for an answer. */
export const ASK_MS = 2 * 60_000;
/** So many codes used up within this time, and typing rests for as long. */
export const PAUSE_AFTER = 3;
export const PAUSE_MS = 10 * 60_000;
/** A phone whose last answer got lost gets it again for so long. */
export const AGAIN_MS = 60_000;

/** What a phone is given once it is let in. */
export interface Admitted {
  deviceId: string;
  answer: Record<string, unknown>;
}

export interface TypedPairingDeps {
  pcName(): string;
  /** As many phones as there may be. */
  full(): boolean;
  /** The code was right: the square code goes too. */
  spent(): void;
  /** Makes the phone's key. */
  admit(phone: { name: string; platform: string; identityKey?: string; source: string }): Admitted;
  /** A phone that was let in said no after all. */
  remove(deviceId: string): void;
  /** What the PC shows changed. */
  changed?(view: TypedPairingView): void;
  log: { info(e: string, d?: Record<string, unknown>): void; warn(e: string, d?: Record<string, unknown>): void };
  now?(): number;
}

/** Where the code says this PC is. */
export interface CodePlace {
  /** The certificate's SHA-256, raw. */
  fingerprint: Uint8Array;
  /** This PC's address on the home network; else one it has, and `home` is false. */
  address: string;
  home: boolean;
  /** With the port, when it isn't the usual one. */
  shown: string;
}

interface Code {
  letters: string;
  place: CodePlace;
  expires: number;
  begun: number;
  /** Run numbers this code has seen. */
  seen: Set<string>;
}

interface Run {
  id: string;
  sid: Buffer;
  key: Buffer;
  phoneY: Buffer;
  says: Buffer;
  promise: Buffer;
  y: Uint8Array;
  random: Buffer;
  name: string;
  platform: 'android' | 'ios';
  source: string;
  until: number;
}

interface Asked {
  run: Run;
  number: string;
  until: number;
  /** The PC said yes. */
  yes: boolean;
}

type How = NonNullable<TypedPairingView['ended']>['how'];

/** A run that is over, for the phone that still asks. */
interface Over {
  run: Run;
  how: How;
  admitted: Admitted | null;
  until: number;
}

const B64 = /^[A-Za-z0-9_-]+$/;
const bytesOf = (v: unknown, length: number): Buffer => {
  const b = typeof v === 'string' && v.length < 200 && B64.test(v) ? Buffer.from(v, 'base64url') : null;
  if (b?.length !== length) throw invalid();
  return b;
};
const text = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const fieldsOf = (raw: unknown) => (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

/** A phone's own name, as it may stand in a question: no control signs, none that turn or hide text. */
export function shownName(raw: string): string {
  const clean = raw
    .replace(/\s+/g, ' ')
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '')
    .trim();
  return [...clean].slice(0, 60).join('').trim() || 'A phone';
}

const gone = () =>
  new LinkError(410, 'code_over', 'This code no longer works. Press "Show a new code" on the computer.');
const full = () => new LinkError(409, 'phones_full', 'This computer already has 10 phones. Remove one there first.');

export class TypedPairing {
  private code: Code | null = null;
  private run: Run | null = null;
  private asked: Asked | null = null;
  private last: Over | null = null;
  /** Why there is no code, for the page. */
  private over: TypedPairingView['over'] = null;
  private ended: TypedPairingView['ended'] = null;
  private usedUp: number[] = [];
  private pausedUntil = 0;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly deps: TypedPairingDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  // ---- The PC's side ----

  /** A new code on screen. Any earlier one stops working, and an open question counts as no. */
  show(place: CodePlace): TypedPairingView {
    this.settle();
    // `last` stays: a phone whose answer got lost still gets it. What is said about it goes, see `finish`.
    if (this.asked) this.end('no');
    this.code = null;
    this.run = null;
    this.over = null;
    this.ended = null;
    if (this.pausedUntil > this.now()) this.over = 'paused';
    else if (this.deps.full()) this.over = 'full';
    else {
      const octet = Number(place.address.split('.')[3] ?? 0) & 0xff;
      this.code = { letters: newCode(octet), place, expires: this.now() + CODE_MS, begun: 0, seen: new Set() };
    }
    return this.say();
  }

  /**
   * Nobody looks at the code any more: its page was left or loaded again. An open question counts as no. A phone that
   * was let in may still ask for a lost answer.
   */
  stop(): void {
    this.settle();
    if (this.asked) this.end('no');
    this.over = this.code ? 'off' : null;
    this.code = null;
    this.run = null;
    this.say();
  }

  /** The link went off, or this PC is on another network: nothing of a pairing is left, the last answer neither. */
  drop(): void {
    this.stop();
    this.last = null;
  }

  /** A phone that was let in was removed, or used its key: its answer, with that key in it, isn't kept any longer. */
  forget(deviceId: string): void {
    if (this.last?.admitted?.deviceId === deviceId) this.last = null;
  }

  /** A phone came in by the square code: one code, one phone. Somebody already being asked about stays. */
  spentElsewhere(): void {
    this.code = null;
    this.run = null;
    this.say();
  }

  /** The answer on the PC. False when that question is no longer open. */
  answer(id: string, yes: boolean): boolean {
    this.fresh();
    if (this.asked?.run.id !== id) return false;
    if (yes) this.asked.yes = true;
    else this.end('no');
    this.say();
    return true;
  }

  view(): TypedPairingView {
    this.fresh();
    return this.look();
  }

  private look(): TypedPairingView {
    const { code, asked } = this;
    return {
      code: code && spaced(code.letters),
      address: code?.place.shown ?? null,
      home: code?.place.home ?? true,
      expiresAt: code?.expires ?? null,
      over: this.over,
      ask: asked && {
        id: asked.run.id,
        number: asked.number,
        name: shownName(asked.run.name),
        platform: asked.run.platform,
        address: asked.run.source,
        yes: asked.yes,
      },
      ended: this.ended,
    };
  }

  // ---- The phone's three calls ----

  /** Begins a run. Counted before anything is answered. */
  start(source: string, raw: unknown): { y: string; random: string } {
    const b = fieldsOf(raw);
    this.fresh();
    if (typeof b.v !== 'number') throw invalid();
    if (b.v < PAIR_VERSION) throw new LinkError(426, 'app_old', 'Update Nightport on this phone first.');
    if (b.v > PAIR_VERSION)
      throw new LinkError(426, 'pc_old', 'The Nightport on your computer is too old for this. Update it there.');
    const { code } = this;
    if (!code) throw this.noCode();
    if (this.run)
      throw new LinkError(409, 'code_busy', 'The computer is busy with another phone. Try again in a few seconds.');
    const sid = bytesOf(b.run, 16);
    const phoneY = bytesOf(b.y, 32);
    const promise = bytesOf(b.promise, 32);
    const { name, platform } = b;
    if (typeof name !== 'string' || !name.trim() || name.length > 120) throw invalid();
    if (platform !== 'android' && platform !== 'ios') throw invalid();
    const id = sid.toString('hex');
    if (code.seen.has(id)) throw invalid();
    if (this.deps.full()) throw full();

    code.seen.add(id);
    code.begun++;
    const secret = randomBytes(32);
    const random = randomBytes(16);
    const says = phoneSays(name, platform, promise);
    let y: Uint8Array;
    let key: Buffer;
    try {
      y = times(secret, cpacePoint(Buffer.from(code.letters), pairContext(code.place.fingerprint), sid));
      key = cpaceKey(sid, times(secret, phoneY), { y: phoneY, ad: says }, { y, ad: random });
    } catch {
      // A point that would force the key.
      this.failed(source);
      throw invalid();
    }
    const until = this.now() + RUN_MS;
    this.run = { id, sid, key, phoneY, says, promise, y, random, name, platform, source, until };
    this.wake();
    return { y: text(y), random: text(random) };
  }

  /** The phone shows that it knows the code. Only then does the PC show the same, and ask. */
  prove(source: string, raw: unknown): { seal: string; pcName: string } {
    const b = fieldsOf(raw);
    this.fresh();
    const { run } = this;
    if (!run || bytesOf(b.run, 16).toString('hex') !== run.id) throw this.noCode();
    this.run = null;
    const random = this.proven(run, b);
    if (!random) {
      const left = this.failed(source);
      throw new LinkError(401, 'code_wrong', 'This code does not match. Look at the computer again.', { left });
    }
    this.code = null;
    this.asked = { run, number: numberOf(run.key, random, run.random), until: this.now() + ASK_MS, yes: false };
    this.deps.spent();
    this.say();
    const pcName = this.deps.pcName().slice(0, 60);
    return { seal: text(pcSeal(run.key, run.y, run.random, pcName)), pcName };
  }

  /** The random value the phone promised, if that and its seal are right. */
  private proven(run: Run, b: Record<string, unknown>): Buffer | null {
    try {
      const random = bytesOf(b.random, 16);
      const sealed = sameBytes(bytesOf(b.seal, 64), phoneSeal(run.key, run.phoneY, run.says));
      const kept = sameBytes(promiseOf(random), run.promise);
      return sealed && kept ? random : null;
    } catch (e) {
      if (e instanceof LinkError) return null;
      throw e;
    }
  }

  /** The phone's answer about the number, asked again until the PC has one too. Null: not yet. */
  finish(raw: unknown): Record<string, unknown> | null {
    const b = fieldsOf(raw);
    this.fresh();
    const id = bytesOf(b.run, 16).toString('hex');
    const sealed = bytesOf(b.seal, 64);
    if (typeof b.same !== 'boolean') throw invalid();
    // Somebody went back at the number: that says nothing about the number.
    const stopped = !b.same && b.stopped === true;
    const identityKey = b.identityKey ?? '';
    if (typeof identityKey !== 'string' || (identityKey && !/^[A-Za-z0-9_-]{43}$/.test(identityKey))) throw invalid();
    const over = this.last?.run.id === id ? this.last : null;
    const asked = this.asked?.run.id === id ? this.asked : null;
    const run = over?.run ?? asked?.run;
    if (!run || !sameBytes(sealed, finishSeal(run.key, run.sid, b.same ? 'yes' : stopped ? 'stop' : 'no', identityKey)))
      throw gone();
    if (!b.same) {
      if (asked) this.end(stopped ? 'gone' : 'phone-no');
      else if (over?.admitted) {
        // It was let in, and couldn't keep its key or changed its mind.
        this.deps.remove(over.admitted.deviceId);
        over.admitted = null;
        over.how = 'gone';
        // Said only where the page still speaks of this phone. Since a new code is shown, `ended` is empty, and what
        // the page shows then is about another phone. Not 'phone-no': the number was the same, it stopped later.
        if (this.ended) this.ended = { how: 'gone', name: shownName(run.name) };
      }
      this.say();
      return {};
    }
    if (over) return this.again(over);
    if (!asked?.yes) return null;
    try {
      const phone = { name: shownName(run.name), platform: run.platform, source: run.source };
      this.end('connected', this.deps.admit({ ...phone, ...(identityKey ? { identityKey } : {}) }));
    } catch (e) {
      if (!this.deps.full()) throw e;
      this.end('full');
    }
    this.say();
    return this.again(this.last!);
  }

  private again(over: Over): Record<string, unknown> {
    if (over.admitted) return over.admitted.answer;
    if (over.how === 'full') throw full();
    if (over.how === 'no') throw new LinkError(403, 'pc_no', 'The computer said no.');
    if (over.how === 'no-answer') throw new LinkError(408, 'pc_silent', 'Nobody said yes on the computer.');
    throw gone();
  }

  // ---- What time does ----

  private noCode(): LinkError {
    if (this.pausedUntil > this.now())
      return new LinkError(429, 'code_paused', 'Too many wrong codes. Wait 10 minutes, or use the camera.');
    if (this.over === 'tries')
      return new LinkError(
        429,
        'code_used_up',
        'That was too many tries. Press "Show a new code" on the computer and type the new one.',
      );
    return gone();
  }

  /** A run that came to nothing. Gives how many are left. */
  private failed(source: string): number {
    this.run = null;
    this.deps.log.warn('link_typed_pair_failed', { source });
    const { code } = this;
    if (!code) return 0;
    const left = CODE_TRIES - code.begun;
    if (left <= 0) {
      const now = this.now();
      this.code = null;
      this.over = 'tries';
      this.usedUp = [...this.usedUp.filter((t) => now - t < PAUSE_MS), now];
      if (this.usedUp.length >= PAUSE_AFTER) {
        this.over = 'paused';
        this.pausedUntil = now + PAUSE_MS;
        this.usedUp = [];
      }
    }
    this.say();
    return Math.max(0, left);
  }

  private end(how: How, admitted: Admitted | null = null): void {
    const { asked } = this;
    if (!asked) return;
    this.asked = null;
    this.last = { run: asked.run, how, admitted, until: this.now() + AGAIN_MS };
    this.ended = { how, name: shownName(asked.run.name), ...(admitted ? { deviceId: admitted.deviceId } : {}) };
    if (how !== 'connected') this.deps.log.info('link_typed_pair_ended', { how, source: asked.run.source });
  }

  /** `settle`, and the page hears of it: after a sleep the timer here may come later than a call. */
  private fresh(): void {
    const { run, code, asked, over } = this;
    this.settle();
    if (run !== this.run || code !== this.code || asked !== this.asked || over !== this.over) this.say();
  }

  /** Lets go of what its time is over for. */
  private settle(): void {
    const now = this.now();
    if (this.run && now >= this.run.until) this.failed(this.run.source);
    if (this.code && !this.run && now >= this.code.expires) {
      this.code = null;
      this.over = 'time';
    }
    if (this.asked && now >= this.asked.until) this.end(this.asked.yes ? 'gone' : 'no-answer');
    if (this.last && now >= this.last.until) this.last = null;
    if (this.over === 'paused' && now >= this.pausedUntil) this.over = null;
  }

  /** Comes back by itself when the next thing runs out. */
  private wake(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const next = [
      this.run?.until,
      this.run ? undefined : this.code?.expires,
      this.asked?.until,
      this.last?.until,
      this.over === 'paused' ? this.pausedUntil : undefined,
    ].filter((t) => t !== undefined);
    if (!next.length) return;
    const wait = Math.max(20, Math.min(...next) - this.now());
    this.timer = setTimeout(() => {
      this.settle();
      this.say();
    }, wait);
    this.timer.unref();
  }

  private say(): TypedPairingView {
    this.wake();
    const view = this.look();
    this.deps.changed?.(view);
    return view;
  }
}

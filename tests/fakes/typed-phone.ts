// A phone that types the code, for tests: what it sends is made by the same math as the PC's, and every part of it can
// be made wrong, so it also plays the one who attacks.
import { randomBytes } from 'node:crypto';
import {
  cpaceKey,
  cpacePoint,
  finishSeal,
  numberOf,
  pairContext,
  pcSeal,
  phoneSays,
  phoneSeal,
  promiseOf,
  sameBytes,
  times,
} from '../../electron/link/pair-math';

const text = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const bytes = (s: string) => Buffer.from(s, 'base64url');

export class TypedPhone {
  readonly sid = randomBytes(16);
  readonly secret = randomBytes(32);
  readonly random = randomBytes(16);
  y = new Uint8Array();
  says: Uint8Array = Buffer.alloc(0);
  key: Uint8Array = Buffer.alloc(0);
  pc = { y: Buffer.alloc(0), random: Buffer.alloc(0) };

  constructor(
    /** As the PC shows it, or eight letters guessed. */
    readonly code: string,
    /** The certificate this phone was shown: SHA-256, base64url. */
    readonly seen: string,
    readonly name = 'Pixel 9',
    readonly platform = 'android',
  ) {}

  get run(): string {
    return text(this.sid);
  }

  start(): Record<string, unknown> {
    const prs = Buffer.from(this.code.replace(/\s/g, ''));
    this.y = new Uint8Array(times(this.secret, cpacePoint(prs, pairContext(bytes(this.seen)), this.sid)));
    const promise = promiseOf(this.random);
    this.says = phoneSays(this.name, this.platform, promise);
    return {
      v: 1,
      run: this.run,
      y: text(this.y),
      promise: text(promise),
      name: this.name,
      platform: this.platform,
    };
  }

  prove(answer: { y: string; random: string }): Record<string, unknown> {
    this.pc = { y: bytes(answer.y), random: bytes(answer.random) };
    const shared = times(this.secret, this.pc.y);
    this.key = cpaceKey(this.sid, shared, { y: this.y, ad: this.says }, { y: this.pc.y, ad: this.pc.random });
    return { run: this.run, random: text(this.random), seal: text(phoneSeal(this.key, this.y, this.says)) };
  }

  /** The number this phone shows, or null when what answered can't be the PC. */
  number(answer: { seal: string; pcName: string }): string | null {
    const want = pcSeal(this.key, this.pc.y, this.pc.random, answer.pcName);
    return sameBytes(want, bytes(answer.seal)) ? numberOf(this.key, this.random, this.pc.random) : null;
  }

  /** `stopped`: somebody went back at the number, and said nothing about it. */
  finish(same: boolean, identityKey?: string, stopped = false): Record<string, unknown> {
    return {
      run: this.run,
      same,
      ...(stopped ? { stopped } : {}),
      ...(identityKey ? { identityKey } : {}),
      seal: text(finishSeal(this.key, this.sid, same ? 'yes' : stopped ? 'stop' : 'no', identityKey ?? '')),
    };
  }
}

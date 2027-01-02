import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CODE_LETTERS,
  codeOf,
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
  times,
} from '../../electron/link/pair-math';

// The math of pairing by a typed code (docs/PAIRING.md). The same file of numbers is read by the phone app's test
// (phone/test/link/pair_math_test.dart), so the two can't drift apart.
const v = JSON.parse(readFileSync(path.join(__dirname, '../fixtures/pair-vectors.json'), 'utf8'));
const un = (s: string) => Buffer.from(s, 'hex');
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('CPace', () => {
  it("gives the draft's own numbers", () => {
    const d = v.draft;
    const point = cpacePoint(un(d.prs), un(d.ci), un(d.sid));
    expect(hex(point)).toBe(d.point);
    const ya = times(un(d.a), point);
    const yb = times(un(d.b), point);
    expect([hex(ya), hex(yb)]).toEqual([d.ya, d.yb]);
    expect([hex(times(un(d.a), yb)), hex(times(un(d.b), ya))]).toEqual([d.shared, d.shared]);
    expect(hex(cpaceKey(un(d.sid), un(d.shared), { y: ya, ad: un(d.ada) }, { y: yb, ad: un(d.adb) }))).toBe(d.key);
  });

  it('refuses every point that would force the key', () => {
    expect(v.low).toHaveLength(7);
    for (const low of v.low) expect(() => times(un(v.draft.a), un(low)), low).toThrow();
  });

  it('makes only points of the curve, and another one for another code, certificate or run', () => {
    const P = 2n ** 255n - 19n;
    const pow = (b: bigint, e: bigint): bigint => (e === 0n ? 1n : ((e & 1n ? b : 1n) * pow((b * b) % P, e >> 1n)) % P);
    const all = new Set<string>();
    for (const p of v.points) {
      const made = hex(cpacePoint(Buffer.from(p.code), un(v.context), un(p.sid)));
      expect(made).toBe(p.point);
      all.add(made);
      const x = BigInt(`0x${Buffer.from(un(made)).reverse().toString('hex')}`);
      expect(pow((x ** 3n + 486662n * x ** 2n + x) % P, (P - 1n) / 2n)).toBe(1n);
    }
    expect(all.size).toBe(v.points.length);
    const sid = un(v.points[0].sid);
    const a = hex(cpacePoint(Buffer.from('K7QP4MXT'), pairContext(Buffer.alloc(32, 1)), sid));
    expect(hex(cpacePoint(Buffer.from('K7QP4MXT'), pairContext(Buffer.alloc(32, 2)), sid))).not.toBe(a);
  });
});

describe('a whole run', () => {
  it('gives the numbers both apps have on file', () => {
    for (const r of v.runs) {
      const point = cpacePoint(Buffer.from(r.code), pairContext(un(r.fingerprint)), un(r.sid));
      const phoneY = times(un(r.phoneSecret), point);
      const pcY = times(un(r.pcSecret), point);
      const says = phoneSays(r.name, r.platform, promiseOf(un(r.phoneRandom)));
      const key = cpaceKey(
        un(r.sid),
        times(un(r.pcSecret), phoneY),
        { y: phoneY, ad: says },
        { y: pcY, ad: un(r.pcRandom) },
      );
      expect({
        point: hex(point),
        phoneY: hex(phoneY),
        pcY: hex(pcY),
        says: hex(says),
        key: hex(key),
        phoneSeal: hex(phoneSeal(key, phoneY, says)),
        pcSeal: hex(pcSeal(key, pcY, un(r.pcRandom), r.pcName)),
        finishYes: hex(finishSeal(key, un(r.sid), 'yes', r.identityKey)),
        finishNo: hex(finishSeal(key, un(r.sid), 'no', '')),
        number: numberOf(key, un(r.phoneRandom), un(r.pcRandom)),
      }).toEqual({
        point: r.point,
        phoneY: r.phoneY,
        pcY: r.pcY,
        says: r.says,
        key: r.key,
        phoneSeal: r.phoneSeal,
        pcSeal: r.pcSeal,
        finishYes: r.finishYes,
        finishNo: r.finishNo,
        number: r.number,
      });
      expect(r.number).toMatch(/^\d{6}$/);
    }
  });
});

describe('the code', () => {
  it('is eight letters that are not mistaken for others, as both apps have them on file', () => {
    expect(CODE_LETTERS).toHaveLength(31);
    expect(CODE_LETTERS).not.toMatch(/[01OIL]/);
    for (const c of v.codes) expect(codeOf(c.octet, c.secret)).toBe(c.code);
    const many = new Set(Array.from({ length: 2000 }, () => newCode(20)));
    expect(many.size).toBeGreaterThan(1990);
    for (const c of many) expect(c).toMatch(new RegExp(`^[${CODE_LETTERS}]{8}$`));
  });
});

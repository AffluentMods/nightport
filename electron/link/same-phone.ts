// A phone that is paired again shows that it is the one from before, and then takes its old place in the list
// (docs/PAIRING.md, "Paired again"). It does so on its new key, after the pairing is complete, by using the private
// half of the identity key it paired with over values made for this one proof. Its name proves nothing, and neither
// does the public half. Nothing here is kept: a question lives for a minute in memory. No Electron imports.
import { randomBytes } from 'node:crypto';
import { type Devices, PAIR_WINDOW_MS } from '../remote/devices';
import { invalid, LinkError } from './core';
import { dh, generateKeyPair, type KeyPair, NoiseError } from './noise';
import { sameBytes, samePhoneSeal } from './pair-math';

/** How long a question may wait for its answer. */
export const PROOF_MS = 60_000;

interface Question {
  own: KeyPair;
  random: Buffer;
  until: number;
}

export interface SamePhoneDeps {
  devices: Devices;
  pcId(): string;
  fingerprint(): Uint8Array | null;
  now(): number;
}

const notProven = () => new LinkError(403, 'not_same', 'This phone did not show that it is the one from before.');

export class SamePhoneProof {
  /** One for each phone, good for one answer. */
  private readonly open = new Map<string, Question>();

  constructor(private readonly deps: SamePhoneDeps) {}

  /** What the phone has to use its key on. */
  ask(deviceId: string): { point: string; random: string } {
    const now = this.deps.now();
    for (const [id, q] of this.open) if (now >= q.until) this.open.delete(id);
    const device = this.deps.devices.get(deviceId);
    // Only as part of a pairing: later a phone's place in the list is mine to change.
    if (!device || now - device.created >= PAIR_WINDOW_MS || !this.deps.devices.identityKey(deviceId))
      throw notProven();
    const q = { own: generateKeyPair(), random: randomBytes(32), until: now + PROOF_MS };
    this.open.set(deviceId, q);
    return { point: Buffer.from(q.own.publicKey).toString('base64url'), random: q.random.toString('base64url') };
  }

  /** Throws unless the phone holds the private half of the identity key it paired with. */
  prove(deviceId: string, raw: unknown): void {
    const q = this.open.get(deviceId);
    // Right or wrong, it was the one answer.
    this.open.delete(deviceId);
    const sealed = (raw && typeof raw === 'object' ? raw : {}) as { seal?: unknown };
    if (typeof sealed.seal !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(sealed.seal)) throw invalid();
    const phoneKey = this.deps.devices.identityKey(deviceId);
    const fingerprint = this.deps.fingerprint();
    if (!q || this.deps.now() >= q.until || !phoneKey || !fingerprint) throw notProven();
    let want: Buffer;
    try {
      want = samePhoneSeal(dh(q.own, phoneKey), {
        pcId: this.deps.pcId(),
        deviceId,
        fingerprint,
        random: q.random,
        pcPoint: q.own.publicKey,
        phoneKey,
      });
    } catch (e) {
      // A public key that gives the same answer whatever the private one is.
      if (e instanceof NoiseError) throw notProven();
      throw e;
    }
    if (!sameBytes(Buffer.from(sealed.seal, 'base64url'), want)) throw notProven();
  }
}

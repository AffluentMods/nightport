// The phones paired with Nightport. Each has its own random key; only the key's SHA-256 is kept
// (in the settings table), so the database alone can't be used to pose as a phone. A key that was
// made but never used is dropped after PAIR_WINDOW_MS. No Electron imports.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { UserError } from '../store/repo';

export const DEVICES_KEY = 'remoteDevices';
export const PAIR_WINDOW_MS = 10 * 60 * 1000;
const MAX_DEVICES = 10;

export interface Device {
  id: string;
  name: string;
  /** SHA-256 of the key, hex. */
  hash: string;
  created: number;
  /** When the phone last made a call; null until it first does (still pairing). */
  lastSeen: number | null;
}

/** What Settings shows: never the hash. */
export interface DeviceInfo {
  id: string;
  name: string;
  created: number;
  lastSeen: number | null;
}

export interface DeviceStorage {
  load(): Device[];
  save(devices: Device[]): void;
}

const hashOf = (key: string) => createHash('sha256').update(key).digest();

export class Devices {
  constructor(
    private readonly storage: DeviceStorage,
    private readonly now: () => number = Date.now,
  ) {}

  /** The paired phones, after dropping keys never used in time. */
  private live(): Device[] {
    const all = this.storage.load();
    const kept = all.filter((d) => d.lastSeen !== null || this.now() - d.created < PAIR_WINDOW_MS);
    if (kept.length !== all.length) this.storage.save(kept);
    return kept;
  }

  list(): DeviceInfo[] {
    return this.live().map(({ id, name, created, lastSeen }) => ({ id, name, created, lastSeen }));
  }

  /** A new phone's key. It is shown once (in the pairing link) and never stored. */
  pair(name: string): { device: DeviceInfo; key: string } {
    const devices = this.live();
    if (devices.length >= MAX_DEVICES)
      throw new UserError(`At most ${MAX_DEVICES} phones can be paired. Remove one first.`);
    const key = randomBytes(32).toString('base64url');
    const device: Device = {
      id: randomBytes(6).toString('hex'),
      name,
      hash: hashOf(key).toString('hex'),
      created: this.now(),
      lastSeen: null,
    };
    this.storage.save([...devices, device]);
    return { device: { id: device.id, name, created: device.created, lastSeen: null }, key };
  }

  revoke(id: string): boolean {
    const devices = this.live();
    const kept = devices.filter((d) => d.id !== id);
    this.storage.save(kept);
    return kept.length !== devices.length;
  }

  /**
   * The phone this key belongs to, or null. Marks it seen; `first` is true the first time a phone
   * uses its key, so the PC can say a new phone just connected.
   */
  check(key: string): { device: DeviceInfo; first: boolean } | null {
    const want = hashOf(key);
    const devices = this.live();
    const found = devices.find((d) => {
      const have = Buffer.from(d.hash, 'hex');
      return have.length === want.length && timingSafeEqual(have, want);
    });
    if (!found) return null;
    const first = found.lastSeen === null;
    // Saved at most once a minute: every call checks the key.
    if (first || this.now() - (found.lastSeen ?? 0) > 60_000) {
      found.lastSeen = this.now();
      this.storage.save(devices);
    }
    const { id, name, created, lastSeen } = found;
    return { device: { id, name, created, lastSeen }, first };
  }
}

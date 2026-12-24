// The phones paired with Nightport. Each has its own random key; only the key's SHA-256 is kept
// (in the settings table), so the database alone can't be used to pose as a phone. A key that was
// made but never used is dropped after PAIR_WINDOW_MS. A list may also let keys lapse when they go
// unused for a while (the Desktop link's does, after 90 days; the browser phone access's doesn't).
// No Electron imports.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { UserError } from '../store/repo';

export const DEVICES_KEY = 'remoteDevices';
export const PAIR_WINDOW_MS = 10 * 60 * 1000;
/** How long a Desktop link phone's key stays good without being used. */
export const LINK_KEY_LAPSE_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_DEVICES = 10;

export interface Device {
  id: string;
  name: string;
  /** SHA-256 of the key, hex. */
  hash: string;
  created: number;
  /** When the phone last made a call; null until it first does (still pairing). */
  lastSeen: number | null;
  /** "May approve from outside my network". Missing means yes (phones paired before the switch). */
  approveRemote?: boolean;
  /** The phone's public identity key (X25519, base64url), given when it paired; the relay's sealed session uses it. */
  identityKey?: string;
}

/** What Settings shows: never the hash. */
export interface DeviceInfo {
  id: string;
  name: string;
  created: number;
  lastSeen: number | null;
  /** Whether this phone may answer permission requests when it isn't on my own network. */
  approveRemote: boolean;
}

const infoOf = ({ id, name, created, lastSeen, approveRemote }: Device): DeviceInfo => ({
  id,
  name,
  created,
  lastSeen,
  approveRemote: approveRemote !== false,
});

export interface DeviceStorage {
  load(): Device[];
  save(devices: Device[]): void;
}

const hashOf = (key: string) => createHash('sha256').update(key).digest();

export class Devices {
  constructor(
    private readonly storage: DeviceStorage,
    private readonly now: () => number = Date.now,
    /** A used key that then goes this long unused stops working; null: keys never lapse. */
    private readonly lapseMs: number | null = null,
  ) {}

  /** The paired phones, after dropping keys never used in time. */
  private live(): Device[] {
    const all = this.storage.load();
    const now = this.now();
    const kept = all.filter((d) =>
      d.lastSeen === null
        ? now - d.created < PAIR_WINDOW_MS
        : this.lapseMs === null || now - d.lastSeen <= this.lapseMs,
    );
    if (kept.length !== all.length) this.storage.save(kept);
    return kept;
  }

  list(): DeviceInfo[] {
    return this.live().map(infoOf);
  }

  /** Whether a phone with this id is paired now. */
  has(id: string): boolean {
    return this.live().some((d) => d.id === id);
  }

  /** One paired phone, or null. */
  get(id: string): DeviceInfo | null {
    const d = this.live().find((x) => x.id === id);
    return d ? infoOf(d) : null;
  }

  /** A paired phone's public identity key, or null if it has none (paired before there was one). */
  identityKey(id: string): Uint8Array | null {
    const key = this.live().find((d) => d.id === id)?.identityKey;
    return key ? new Uint8Array(Buffer.from(key, 'base64url')) : null;
  }

  /** Sets whether a phone may approve from outside my network. False if it isn't paired. */
  setApproveRemote(id: string, on: boolean): boolean {
    const devices = this.live();
    const found = devices.find((d) => d.id === id);
    if (!found) return false;
    found.approveRemote = on;
    this.storage.save(devices);
    return true;
  }

  /** A new phone's key. It is shown once (in the pairing link) and never stored. */
  pair(name: string, identityKey?: string): { device: DeviceInfo; key: string } {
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
      approveRemote: true,
      ...(identityKey ? { identityKey } : {}),
    };
    this.storage.save([...devices, device]);
    return { device: infoOf(device), key };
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
    return { device: infoOf(found), first };
  }
}

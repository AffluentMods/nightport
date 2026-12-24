import { beforeEach, describe, expect, it } from 'vitest';
import { publicFromPrivate } from '../../electron/link/noise';
import { LinkService } from '../../electron/link/service';

// This PC's identity key for the link: made once, kept in the OS's encrypted storage, and its
// public half told to a phone in the pairing answer.
let settings: Map<string, unknown>;
let secrets: Map<string, string | null>;
let refuseSecrets: boolean;

function make() {
  return new LinkService({
    settings: {
      getSetting: <T>(k: string, f: T) => (settings.has(k) ? (structuredClone(settings.get(k)) as T) : f),
      setSetting: (k, v) => void settings.set(k, structuredClone(v)),
    },
    secrets: {
      get: (n) => secrets.get(n) ?? null,
      set: (n, v) => {
        if (refuseSecrets) throw new Error('no encrypted storage');
        secrets.set(n, v);
      },
    },
    call: () => undefined,
    log: { info: () => undefined, warn: () => undefined },
    notify: () => undefined,
    appVersion: '0.0.0',
    edition: 'public',
    interfaces: () => ({}),
    port: 0,
  });
}

const pair = (service: LinkService) =>
  service.core.pair('192.0.2.10', {
    token: service.core.newToken().value,
    deviceName: 'Demo phone',
    platform: 'android',
  }).body as { ok: boolean; data: { deviceId: string; pcIdentityKey?: string } };

beforeEach(() => {
  settings = new Map();
  secrets = new Map();
  refuseSecrets = false;
});

describe("the PC's identity key for the link", () => {
  it('is told to a phone as it pairs: the public half, 43 characters, of a key kept only in encrypted storage', () => {
    const service = make();
    const answer = pair(service);
    const told = answer.data.pcIdentityKey!;
    expect(told).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The private half is in the secrets, and nowhere in the settings table or the answer.
    const kept = secrets.get('link-identity')!;
    expect(Buffer.from(kept, 'base64url')).toHaveLength(32);
    expect(Buffer.from(publicFromPrivate(new Uint8Array(Buffer.from(kept, 'base64url')))).toString('base64url')).toBe(
      told,
    );
    expect(JSON.stringify([...settings])).not.toContain(kept);
    expect(JSON.stringify(answer)).not.toContain(kept);
    // It is the key the relay's sealed session uses.
    expect(Buffer.from(service.identity().publicKey).toString('base64url')).toBe(told);
  });

  it('is made once: the next phone and the next run are told the same key', () => {
    const first = pair(make()).data.pcIdentityKey;
    const service = make();
    expect(pair(service).data.pcIdentityKey).toBe(first);
    expect(pair(service).data.pcIdentityKey).toBe(first);
    // A damaged saved key is replaced, not used.
    secrets.set('link-identity', 'not-a-key');
    const again = pair(make()).data.pcIdentityKey;
    expect(again).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(again).not.toBe(first);
  });

  it('with no encrypted storage, pairing still works and no key is told', () => {
    refuseSecrets = true;
    const answer = pair(make());
    expect(answer.ok).toBe(true);
    expect(answer.data.deviceId).toMatch(/^[0-9a-f]{12}$/);
    expect('pcIdentityKey' in answer.data).toBe(false);
  });
});

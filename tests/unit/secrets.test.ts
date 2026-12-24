import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Secrets } from '../../electron/secrets';

// Each key file is read and decrypted once: the answers are asked for at every tool step.

const CONNECTION = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed';
let dir: string;
let decrypts: number;
let broken: boolean;
let secrets: Secrets;

const flip = (b: Uint8Array) => Buffer.from([...b].map((x) => x ^ 0x5a));
const make = () =>
  new Secrets(dir, {
    available: () => true,
    encrypt: (s) => flip(Buffer.from(s)),
    decrypt: (b) => {
      decrypts++;
      if (broken) throw new Error('no answer from the keyring');
      return flip(b).toString();
    },
  });

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-secrets-'));
  decrypts = 0;
  broken = false;
  secrets = make();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('the key files', () => {
  it('are read once each, also after a restart', () => {
    secrets.set('gemini', 'g-key');
    secrets.setConnection(CONNECTION, 'c-key');
    secrets.setMcp('files', { TOKEN: 'one' });
    secrets.setMcpOAuth('files', { tokens: { access_token: 'a' } });
    const again = make();
    for (let i = 0; i < 3; i++) {
      expect(again.get('gemini')).toBe('g-key');
      expect(again.has('gemini')).toBe(true);
      expect(again.getConnection(CONNECTION)).toBe('c-key');
      expect(again.hasConnection(CONNECTION)).toBe(true);
      expect(again.getMcp('files')).toEqual({ TOKEN: 'one' });
      expect(again.getMcpOAuth('files')).toEqual({ tokens: { access_token: 'a' } });
      expect(again.hasMcpOAuth('files')).toBe(true);
    }
    expect(decrypts).toBe(4);
  });

  it("a file that isn't there is looked for once", () => {
    expect(secrets.get('lab')).toBeNull();
    expect(secrets.getMcp('files')).toEqual({});
    expect(secrets.getMcpOAuth('files')).toBeNull();
    // Written behind its back: only a second look at the disk would find these.
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'lab.key'), flip(Buffer.from('late')));
    writeFileSync(path.join(dir, 'mcp-files.key'), flip(Buffer.from('{"A":"b"}')));
    expect(secrets.get('lab')).toBeNull();
    expect(secrets.getMcp('files')).toEqual({});
    expect(decrypts).toBe(0);
  });

  it('a changed or removed value is the answer at once', () => {
    expect(secrets.get('gemini')).toBeNull();
    secrets.set('gemini', ' first ');
    expect(secrets.get('gemini')).toBe('first');
    secrets.set('gemini', 'second');
    expect(secrets.get('gemini')).toBe('second');
    secrets.set('gemini', null);
    expect(secrets.has('gemini')).toBe(false);

    secrets.setConnection(CONNECTION, 'one');
    secrets.setConnection(CONNECTION, 'two');
    expect(secrets.getConnection(CONNECTION)).toBe('two');
    secrets.setConnection(CONNECTION, null);
    expect(secrets.hasConnection(CONNECTION)).toBe(false);

    secrets.setMcp('files', { A: '1' });
    secrets.setMcp('files', { B: '2' });
    expect(secrets.getMcp('files')).toEqual({ B: '2' });
    secrets.setMcp('files', null);
    expect(secrets.getMcp('files')).toEqual({});

    secrets.setMcpOAuth('files', { tokens: { access_token: 'old' } });
    secrets.setMcpOAuth('files', { tokens: { access_token: 'new' } });
    expect(secrets.getMcpOAuth('files')).toEqual({ tokens: { access_token: 'new' } });
    secrets.setMcpOAuth('files', null);
    expect(secrets.hasMcpOAuth('files')).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('a failed decrypt is not remembered as "no key"', () => {
    secrets.set('gemini', 'g-key');
    secrets.setMcpOAuth('files', { tokens: { access_token: 'a' } });
    const again = make();
    broken = true;
    expect(again.get('gemini')).toBeNull();
    expect(again.getMcpOAuth('files')).toBeNull();
    broken = false;
    expect(again.get('gemini')).toBe('g-key');
    expect(again.hasMcpOAuth('files')).toBe(true);
  });

  it('a failed write leaves the value that is on the disk', () => {
    secrets.set('gemini', 'kept');
    const stop = new Secrets(dir, {
      available: () => true,
      encrypt: () => {
        throw new Error('no');
      },
      decrypt: (b) => flip(b).toString(),
    });
    expect(stop.get('gemini')).toBe('kept');
    expect(() => stop.set('gemini', 'lost')).toThrow();
    expect(stop.get('gemini')).toBe('kept');
    // A folder where the file should go: the rename fails, and the next question asks the disk.
    mkdirSync(path.join(dir, 'lab.key'));
    writeFileSync(path.join(dir, 'lab.key', 'x'), '');
    expect(() => secrets.set('lab', 'lost')).toThrow();
    expect(secrets.get('lab')).toBeNull();
  });

  it("changing an answer doesn't change the next one", () => {
    secrets.setMcp('files', { A: '1' });
    secrets.setMcpOAuth('files', { tokens: { access_token: 'a' } });
    secrets.getMcp('files').A = 'changed';
    (secrets.getMcpOAuth('files')!.tokens as Record<string, unknown>).access_token = 'changed';
    expect(secrets.getMcp('files')).toEqual({ A: '1' });
    expect(secrets.getMcpOAuth('files')).toEqual({ tokens: { access_token: 'a' } });
  });
});

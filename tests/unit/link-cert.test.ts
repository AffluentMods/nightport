import { describe, expect, it } from 'vitest';
import { X509Certificate, createPublicKey } from 'node:crypto';
import https from 'node:https';
import tls from 'node:tls';
import type { AddressInfo } from 'node:net';
import { fingerprintOf, makeLinkCert } from '../../electron/link/cert';

// The Desktop link's certificate: valid X.509 that verifies, and pinnable by its fingerprint.
describe('link certificate', () => {
  it('is a self-signed P-256 certificate that verifies with its own key', () => {
    const c = makeLinkCert(new Date('2026-12-03T12:00:00Z'));
    const x = new X509Certificate(c.certPem);
    expect(x.verify(createPublicKey(c.keyPem))).toBe(true);
    expect(x.subject).toBe('CN=Nightport Desktop link');
    expect(x.issuer).toBe(x.subject);
    expect(x.ca).toBe(false);
    expect(new Date(x.validTo).getUTCFullYear()).toBe(2046);
    expect(x.publicKey.asymmetricKeyDetails?.namedCurve).toBe('prime256v1');
    expect(c.fingerprint).toBe(fingerprintOf(x.raw));
    expect(c.fingerprint).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Each one is new.
    expect(makeLinkCert().fingerprint).not.toBe(c.fingerprint);
  });

  it('has a positive serial in minimal DER (16 bytes, no padding zero), every time', () => {
    for (let i = 0; i < 200; i++) {
      const serial = new X509Certificate(makeLinkCert().certPem).serialNumber;
      expect(serial).toMatch(/^[4-7][0-9A-F]{31}$/);
    }
  });

  it('serves TLS, and a client pinning the fingerprint connects while a wrong pin is refused', async () => {
    const c = makeLinkCert();
    const server = https.createServer({ key: c.keyPem, cert: c.certPem }, (_q, r) => r.end('ok'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    const connect = (pin: string) =>
      new Promise<string>((resolve, reject) => {
        const s = tls.connect({
          host: '127.0.0.1',
          port,
          rejectUnauthorized: false,
          checkServerIdentity: () => undefined,
        });
        s.on('secureConnect', () => {
          const got = fingerprintOf(s.getPeerCertificate(false).raw);
          s.end();
          if (got === pin) resolve('pinned');
          else reject(new Error('fingerprint mismatch'));
        });
        s.on('error', reject);
      });
    try {
      await expect(connect(c.fingerprint)).resolves.toBe('pinned');
      await expect(connect(makeLinkCert().fingerprint)).rejects.toThrow('mismatch');
    } finally {
      server.close();
    }
  });

  it('writes dates past 2049 as GeneralizedTime', () => {
    const c = makeLinkCert(new Date('2040-06-01T00:00:00Z'));
    expect(new Date(new X509Certificate(c.certPem).validTo).getUTCFullYear()).toBe(2060);
  });
});

// The Desktop link's own TLS certificate (docs/contracts.md, section 3): a self-signed ECDSA P-256
// certificate the phone pins by its SHA-256 fingerprint, so no CA, host name or expiry check is
// needed on the phone. Built here with node:crypto alone: a minimal X.509 v3 encoder, no packages.
// No Electron imports.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';

/** One DER element: tag, length, value. */
function der(tag: number, value: Buffer): Buffer {
  const n = value.length;
  const len =
    n < 0x80
      ? Buffer.from([n])
      : n < 0x100
        ? Buffer.from([0x81, n])
        : n < 0x10000
          ? Buffer.from([0x82, n >> 8, n & 0xff])
          : Buffer.from([0x83, n >> 16, (n >> 8) & 0xff, n & 0xff]);
  return Buffer.concat([Buffer.from([tag]), len, value]);
}
const seq = (...parts: Buffer[]) => der(0x30, Buffer.concat(parts));
const set = (...parts: Buffer[]) => der(0x31, Buffer.concat(parts));

function oid(dotted: string): Buffer {
  const [a, b, ...rest] = dotted.split('.').map(Number);
  const bytes = [a! * 40 + b!];
  for (const v of rest) {
    const chunk = [v & 0x7f];
    for (let x = v >> 7; x > 0; x >>= 7) chunk.unshift((x & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return der(0x06, Buffer.from(bytes));
}

/** A positive INTEGER from raw bytes (a leading zero when the top bit is set). */
const int = (b: Buffer) => der(0x02, b[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);

/** UTCTime up to 2049, GeneralizedTime from 2050, as RFC 5280 asks. */
function time(d: Date): Buffer {
  const iso = d.toISOString().replace(/[-:T]/g, '').slice(0, 14); // YYYYMMDDHHMMSS
  return d.getUTCFullYear() < 2050
    ? der(0x17, Buffer.from(`${iso.slice(2)}Z`, 'ascii'))
    : der(0x18, Buffer.from(`${iso}Z`, 'ascii'));
}

const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'));
const name = (cn: string) => seq(set(seq(oid('2.5.4.3'), der(0x0c, Buffer.from(cn, 'utf8')))));

export interface LinkCert {
  /** PEM, for the HTTPS server. Kept in the OS's encrypted storage. */
  keyPem: string;
  certPem: string;
  /** SHA-256 of the certificate's DER bytes, base64url without padding: what the QR carries. */
  fingerprint: string;
}

export const fingerprintOf = (certDer: Buffer) => createHash('sha256').update(certDer).digest('base64url');

/** A new certificate, good for 20 years (the phone pins it; expiry isn't what protects it). */
export function makeLinkCert(now = new Date(), commonName = 'Nightport Desktop link'): LinkCert {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  // Positive, nonzero and in minimal DER: a first byte of 0x40 to 0x7f needs no padding zero
  // and is never a redundant one.
  const serial = randomBytes(16);
  serial[0] = (serial[0]! & 0x3f) | 0x40;
  const notAfter = new Date(now);
  notAfter.setUTCFullYear(now.getUTCFullYear() + 20);
  const notBefore = new Date(now.getTime() - 60 * 60 * 1000); // an hour of slack for clocks
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  // basicConstraints: not a CA (critical).
  const extensions = der(0xa3, seq(seq(oid('2.5.29.19'), der(0x01, Buffer.from([0xff])), der(0x04, seq()))));
  const tbs = seq(
    der(0xa0, int(Buffer.from([2]))), // v3
    int(serial),
    ECDSA_SHA256,
    name(commonName),
    seq(time(notBefore), time(notAfter)),
    name(commonName),
    spki,
    extensions,
  );
  const signature = sign('sha256', tbs, { key: privateKey as KeyObject, dsaEncoding: 'der' });
  const certDer = seq(tbs, ECDSA_SHA256, der(0x03, Buffer.concat([Buffer.from([0]), signature])));
  const b64 = certDer.toString('base64').replace(/.{64}/g, '$&\n');
  return {
    keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    certPem: `-----BEGIN CERTIFICATE-----\n${b64}${b64.endsWith('\n') ? '' : '\n'}-----END CERTIFICATE-----\n`,
    fingerprint: fingerprintOf(certDer),
  };
}

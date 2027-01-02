// What every request to a model provider goes through (the API engine and the model list): no
// redirects (a key is never carried to another address), plain http only when the name really
// resolves to a local address, and replies read with a byte limit. No Electron imports.
import { lookup as dnsLookup } from 'node:dns/promises';
import { isLocalHost } from '../store/profiles';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type Lookup = (host: string) => Promise<{ address: string }[]>;

const defaultLookup: Lookup = (host) => dnsLookup(host, { all: true, verbatim: true });

/** A provider request was refused before it was sent. */
export class TransportError extends Error {}

/**
 * Sends a provider request. For plain http, every address the name resolves to must be local
 * (contracts section 1): a name that looks local but resolves to the internet is refused. The
 * key never follows a redirect.
 */
export async function providerFetch(
  fetchImpl: Fetch,
  url: string,
  init: RequestInit,
  lookup: Lookup = defaultLookup,
): Promise<Response> {
  const u = new URL(url);
  if (u.protocol === 'http:') {
    const host = u.hostname.replace(/^\[|\]$/g, '');
    let addresses: { address: string }[];
    try {
      addresses = /^[\d.]+$|:/.test(host) ? [{ address: host }] : await lookup(host);
    } catch {
      throw new TransportError(`Couldn't find ${u.hostname}.`);
    }
    if (!addresses.length || addresses.some((a) => !isLocalHost(a.address)))
      throw new TransportError(
        `${u.hostname} isn't on this computer or its local network, so it needs https:// (plain http only goes to local addresses).`,
      );
  } else if (u.protocol !== 'https:') throw new TransportError('Only http and https addresses can be used.');
  return fetchImpl(url, { ...init, redirect: 'error' });
}

/** A reply body as text, refusing more than `max` bytes. After `withinMs`, what came by then. */
export async function readCapped(res: Response, max: number, withinMs?: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const timer = withinMs ? setTimeout(() => void reader.cancel().catch(() => undefined), withinMs) : undefined;
  try {
    return await readAll(reader, max);
  } finally {
    clearTimeout(timer);
  }
}

async function readAll(reader: ReadableStreamDefaultReader<Uint8Array>, max: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw new TransportError('The reply was too large.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Drops a reply body without reading it. */
export function discard(res: Response): void {
  void res.body?.cancel().catch(() => undefined);
}

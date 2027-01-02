// Gets one file over https and goes on where it stopped: after a pause, a lost connection or a restart. Only from the
// addresses given, also after a redirect. Whoever calls checks what arrived (verify.ts).
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { Stop } from './problems';

const MAX_REDIRECTS = 5;

export interface Net {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  hosts: readonly string[];
  /** Test runs only: a pretend server on this computer, without https. */
  plainHost?: string;
  /** No byte for this long counts as a lost connection. */
  stallMs?: number;
}

function allowed(url: URL, net: Net): boolean {
  if (net.plainHost && url.host === net.plainHost) return true;
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && net.hosts.includes(url.hostname);
}

/** Follows redirects by hand, so each address is looked at before it is asked. */
export async function ask(address: string, net: Net, init: RequestInit): Promise<{ res: Response; url: string }> {
  let url = new URL(address);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (!allowed(url, net)) throw new Stop('notSigned', `address not allowed: ${url.protocol}//${url.host}`);
    const res = await net.fetch(url.href, { ...init, redirect: 'manual' });
    const to = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!to) {
      if (res.ok || res.status === 416) return { res, url: url.href };
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 404 || res.status === 410) throw new Stop('missing', `${res.status} ${url.host}`);
      throw new Error(`answered ${res.status}`);
    }
    await res.body?.cancel().catch(() => undefined);
    url = new URL(to, url);
  }
  throw new Error('too many redirects');
}

const sizeOf = (file: string): Promise<number> =>
  stat(file).then(
    (s) => s.size,
    () => 0,
  );

/**
 * Downloads to `file`, adding to what is there when the server still has the same file (its ETag, kept beside it).
 * `onBytes` gets how much of it is here, and its full size once known.
 */
export async function fetchFile(
  address: string,
  file: string,
  net: Net,
  signal: AbortSignal,
  onBytes: (here: number, full: number | null) => void,
): Promise<void> {
  const stall = new AbortController();
  const both = AbortSignal.any([signal, stall.signal]);
  let timer: NodeJS.Timeout | undefined;
  const moving = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stall.abort(new Error('no data')), net.stallMs ?? 45_000);
  };
  const tagFile = `${file}.etag`;
  moving();
  try {
    let here = await sizeOf(file);
    const tag = here ? await readFile(tagFile, 'utf8').catch(() => '') : '';
    // Without a strong tag nobody can say it is still the same file.
    if (here && !tag.startsWith('"')) here = 0;
    const { res } = await ask(address, net, {
      signal: both,
      headers: here ? { range: `bytes=${here}-`, 'if-range': tag } : {},
    });
    if (res.status === 416) {
      // All of it is here already, or it is another file by now. The check says which.
      await res.body?.cancel().catch(() => undefined);
      const full = Number(/\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1]);
      if (full === here) return onBytes(here, full);
      await rm(file, { force: true });
      throw new Error('the file changed');
    }
    const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(res.headers.get('content-range') ?? '');
    const goesOn = res.status === 206 && range !== null && Number(range[1]) === here;
    if (res.status === 206 && !goesOn) {
      await res.body?.cancel().catch(() => undefined);
      await rm(file, { force: true });
      throw new Error('the server sent another part');
    }
    if (!goesOn) here = 0;
    const length = Number(res.headers.get('content-length')) || 0;
    const full = goesOn ? Number(range[2]) : length || null;
    if (!res.body) throw new Error('empty answer');
    const out = await open(file, goesOn ? 'a' : 'w');
    try {
      await writeFile(tagFile, res.headers.get('etag') ?? '');
      onBytes(here, full);
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        both.throwIfAborted();
        moving();
        await out.writeFile(chunk);
        here += chunk.length;
        if (full !== null && here > full) throw new Error('longer than it said');
        onBytes(here, full);
      }
      both.throwIfAborted();
      if (full !== null && here !== full) throw new Error('cut off');
      await out.sync();
    } finally {
      await out.close();
    }
  } catch (e) {
    if (stall.signal.aborted && !signal.aborted) throw new Error('no data for a while', { cause: e });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** A small text, whole or not at all. */
export async function fetchText(address: string, net: Net, signal: AbortSignal): Promise<string> {
  const { res } = await ask(address, net, { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
  const text = await res.text();
  if (text.length > 100_000) throw new Stop('damaged', 'the list of checksums is too long');
  return text;
}

export async function sha256(file: string, signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20, signal })) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

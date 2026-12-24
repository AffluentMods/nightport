// The Official Cloud catalog client against a fake backend and file host: off while CATALOG_LIVE
// is off, the pass, search results checked, and a download written only inside the
// project's assets/catalog folder after its size and SHA-256 match, with a provenance line.
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CATALOG_LIVE, CatalogClient, parseCatalogItem, safeCatalogFileName } from '../../electron/assets/catalog';

const temps: string[] = [];
function tmp(): string {
  const d = mkdtempSync(path.join(os.tmpdir(), 'np-catalog-'));
  temps.push(d);
  return d;
}
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

const FILE = Buffer.from('glTF demo crate bytes');
const SHA = createHash('sha256').update(FILE).digest('hex');
const ITEM = {
  id: 'crate-01',
  name: 'Demo Crate',
  kind: '3d',
  style: 'low poly',
  triangles: 320,
  rigged: false,
  license: 'Affluent Labs Vault Licence',
  attribution: '',
  previews: ['https://cdn.example.test/crate-01/front.png', 'http://insecure.example.test/x.png'],
  files: [{ format: 'glb', bytes: FILE.length, sha256: SHA }],
};

interface Opts {
  pass?: boolean;
  token?: string | null;
  ticket?: Record<string, unknown>;
  body?: Buffer;
  down?: boolean;
}

function fakeFetch(o: Opts = {}) {
  const calls: { url: string; method: string; auth: string | null; body: unknown }[] = [];
  const json = (status: number, v: unknown) =>
    new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      method: init?.method ?? 'GET',
      auth: headers.get('authorization'),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    if (o.down) throw new TypeError('fetch failed');
    const u = new URL(url);
    if (u.host === 'files.example.test') return new Response(new Uint8Array(o.body ?? FILE), { status: 200 });
    if (u.pathname === '/v1/catalog/pass') return json(200, { ok: true, data: { active: o.pass ?? false } });
    if (u.pathname === '/v1/catalog/search')
      return json(200, {
        ok: true,
        data: { items: [ITEM, { id: '../evil', name: 'x', kind: '3d', license: 'x', files: [] }] },
      });
    if (u.pathname === '/v1/catalog/items/crate-01') return json(200, { ok: true, data: ITEM });
    if (u.pathname === '/v1/catalog/items/crate-01/download') {
      if (!o.pass) return json(403, { ok: false, error: 'no', code: 'no_pass' });
      return json(200, {
        ok: true,
        data: {
          url: 'https://files.example.test/crate-01.glb?sig=demo',
          fileName: 'Demo Crate.glb',
          format: 'glb',
          bytes: FILE.length,
          sha256: SHA,
          license: ITEM.license,
          attribution: 'Affluent Labs',
          ...o.ticket,
        },
      });
    }
    return json(404, { ok: false, error: 'not found', code: 'not_found' });
  }) as typeof fetch;
  return { f, calls };
}

function client(o: Opts = {}, live = true) {
  const { f, calls } = fakeFetch(o);
  const c = new CatalogClient({
    api: 'https://relay.example.test',
    accessToken: async () => (o.token === undefined ? 'access-demo' : o.token),
    fetch: f,
    live,
  });
  return { c, calls };
}

describe('Official Cloud catalog client', () => {
  it('is off in this build, and while off it calls nothing', async () => {
    expect(CATALOG_LIVE).toBe(false);
    const { f, calls } = fakeFetch({ pass: true });
    const c = new CatalogClient({
      api: 'https://relay.example.test',
      accessToken: async () => 'access-demo',
      fetch: f,
    });
    expect(c.live).toBe(false);
    await expect(c.search({ query: 'crate' })).rejects.toMatchObject({ code: 'not_live' });
    await expect(c.pass()).rejects.toMatchObject({ code: 'not_live' });
    const root = tmp();
    await expect(c.addToProject({ itemId: 'crate-01', format: 'glb', projectRoot: root })).rejects.toMatchObject({
      code: 'not_live',
    });
    expect(calls).toEqual([]);
    expect(existsSync(path.join(root, 'assets'))).toBe(false);
  });

  it('searches with the account token and keeps only well-formed items, with https previews only', async () => {
    const { c, calls } = client();
    const items = await c.search({ query: ' crate ', style: 'low poly', maxTriangles: 2000, riggedOnly: true });
    expect(items.map((i) => i.id)).toEqual(['crate-01']);
    expect(items[0]!.previews).toEqual(['https://cdn.example.test/crate-01/front.png']);
    const u = new URL(calls[0]!.url);
    expect(u.origin).toBe('https://relay.example.test');
    expect(u.pathname).toBe('/v1/catalog/search');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      q: 'crate',
      style: 'low poly',
      maxTriangles: '2000',
      rigged: 'true',
      limit: '60',
    });
    expect(calls[0]!.auth).toBe('Bearer access-demo');
  });

  it('signed out or offline, it says so in plain words', async () => {
    await expect(client({ token: null }).c.search()).rejects.toMatchObject({ code: 'signed_out' });
    await expect(client({ down: true }).c.search()).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('reads the pass', async () => {
    expect(await client({ pass: true }).c.pass()).toBe(true);
    expect(await client({ pass: false }).c.pass()).toBe(false);
  });

  it('without a pass, adding is refused and nothing is written', async () => {
    const root = tmp();
    const { c } = client({ pass: false });
    await expect(c.addToProject({ itemId: 'crate-01', format: 'glb', projectRoot: root })).rejects.toMatchObject({
      code: 'needs_pass',
    });
    expect(existsSync(path.join(root, 'assets', 'provenance.md'))).toBe(false);
  });

  it('adds a checked file into assets/catalog/<item>/ with a provenance line, and the same file twice is kept once', async () => {
    const root = tmp();
    const { c, calls } = client({ pass: true });
    const added = await c.addToProject({ itemId: 'crate-01', format: 'glb', projectRoot: root });
    expect(added.destRelPath).toBe('assets/catalog/crate-01/Demo-Crate.glb');
    expect(readFileSync(added.destPath)).toEqual(FILE);
    const prov = readFileSync(path.join(root, 'assets', 'provenance.md'), 'utf8');
    expect(prov).toContain(
      '| Demo Crate | Affluent Labs Official Cloud (crate-01) | Affluent Labs Vault Licence | Affluent Labs | 320 |',
    );
    expect(prov).toContain('`assets/catalog/crate-01/Demo-Crate.glb`');
    const dl = calls.find((x) => x.url.endsWith('/download'))!;
    expect(dl.method).toBe('POST');
    expect(dl.body).toEqual({ format: 'glb' });
    // The signed file address gets no account token.
    expect(calls.find((x) => x.url.startsWith('https://files.example.test'))!.auth).toBeNull();

    const again = await c.addToProject({ itemId: 'crate-01', format: 'glb', projectRoot: root });
    expect(again.destPath).toBe(added.destPath);
    expect(readdirSync(path.dirname(added.destPath))).toEqual(['Demo-Crate.glb']);
  });

  it('a different file with the same name gets a number instead of replacing it', async () => {
    const root = tmp();
    const dir = path.join(root, 'assets', 'catalog', 'crate-01');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'Demo-Crate.glb'), 'my own edit');
    const added = await client({ pass: true }).c.addToProject({ itemId: 'crate-01', format: 'glb', projectRoot: root });
    expect(path.basename(added.destPath)).toBe('Demo-Crate-2.glb');
    expect(readFileSync(path.join(dir, 'Demo-Crate.glb'), 'utf8')).toBe('my own edit');
  });

  it('a file whose bytes or checksum are wrong is never kept', async () => {
    for (const o of [
      { body: Buffer.from('glTF demo crate bytez') }, // same size, wrong bytes
      { body: Buffer.from('short') },
      { body: Buffer.alloc(FILE.length * 4096, 7) }, // longer than listed, no length: stopped while reading
    ]) {
      const root = tmp();
      await expect(
        client({ pass: true, ...o }).c.addToProject({ itemId: 'crate-01', format: 'glb', projectRoot: root }),
      ).rejects.toMatchObject({ code: 'bad_file' });
      const dir = path.join(root, 'assets', 'catalog', 'crate-01');
      expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
      expect(existsSync(path.join(root, 'assets', 'provenance.md'))).toBe(false);
    }
  });

  it('refuses tickets that disagree with the item, are not https, or are too big', async () => {
    for (const ticket of [
      { sha256: 'a'.repeat(64) },
      { url: 'http://files.example.test/crate-01.glb' },
      { url: 'file:///C:/Windows/win.ini' },
      { format: 'fbx' },
      { bytes: 300 * 1024 * 1024 },
    ]) {
      const root = tmp();
      await expect(
        client({ pass: true, ticket }).c.addToProject({ itemId: 'crate-01', format: 'glb', projectRoot: root }),
      ).rejects.toMatchObject({ code: expect.stringMatching(/bad_answer|bad_file/) });
      expect(existsSync(path.join(root, 'assets', 'provenance.md'))).toBe(false);
    }
  });

  it('a file name from the server cannot leave the item folder', async () => {
    const root = tmp();
    const added = await client({ pass: true, ticket: { fileName: '..\\..\\..\\evil.glb' } }).c.addToProject({
      itemId: 'crate-01',
      format: 'glb',
      projectRoot: root,
    });
    expect(added.destRelPath).toBe('assets/catalog/crate-01/evil.glb');
    expect(safeCatalogFileName('../../x.exe', 'glb')).toBe('x.glb');
    expect(safeCatalogFileName('***', 'ogg')).toBe('asset.ogg');
  });

  it('refuses to write through an assets folder that links outside the project', async () => {
    const root = tmp();
    const outside = tmp();
    try {
      symlinkSync(outside, path.join(root, 'assets'), 'junction');
    } catch {
      return; // No link rights on this machine: nothing to check.
    }
    await expect(
      client({ pass: true }).c.addToProject({ itemId: 'crate-01', format: 'glb', projectRoot: root }),
    ).rejects.toMatchObject({ code: 'bad_file' });
    expect(readdirSync(outside)).toEqual([]);
  });

  it('item ids from the server are checked', () => {
    expect(parseCatalogItem({ ...ITEM, id: '../x' })).toBeNull();
    expect(parseCatalogItem({ ...ITEM, files: [{ format: 'exe', bytes: 1, sha256: SHA }] })).toBeNull();
    expect(parseCatalogItem({ ...ITEM, license: '' })).toBeNull();
    expect(parseCatalogItem(ITEM)?.id).toBe('crate-01');
  });
});

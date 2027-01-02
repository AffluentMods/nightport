// The Official Cloud catalog: Affluent Labs' hosted asset library (models and sounds), searched and
// downloaded through the Nightport account backend, at the same host as electron/account/endpoints.ts.
//
// The service does not exist yet. This is the client side only, behind CATALOG_LIVE (off, like
// ACCOUNT_LIVE): while it is false nothing here is called, and the app says plainly that the catalog
// is not open. The contract the backend is to serve:
//
//   GET  /v1/catalog/search?q=&style=&kind=&maxTriangles=&rigged=&limit=   -> { items: CatalogItem[] }
//   GET  /v1/catalog/items/:id                                               -> CatalogItem
//   GET  /v1/catalog/pass                                                    -> { active: boolean }
//   POST /v1/catalog/items/:id/download { format }                           -> CatalogDownloadTicket
//        (403 { code: "no_pass" } without a pass)
//
// Every answer is { ok: true, data } or { ok: false, error, code }, like the account routes. The
// file itself comes from the ticket's https url (R2, signed); its size and SHA-256 are checked before
// it is kept, it is written only inside the project's assets/catalog folder, and a provenance line
// records where it came from and its licence.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { appendProvenanceRow } from './vault';

/** Off until the catalog service is built, stocked and approved to go live. */
export const CATALOG_LIVE = false;

export type CatalogFormat = 'glb' | 'fbx' | 'ogg' | 'wav' | 'mp3';
export type CatalogKind = '3d' | 'audio';

export interface CatalogFile {
  format: CatalogFormat;
  bytes: number;
  sha256: string;
}

export interface CatalogItem {
  id: string;
  name: string;
  kind: CatalogKind;
  style: string;
  /** Triangles of the model (0 for a sound). */
  triangles: number;
  rigged: boolean;
  license: string;
  attribution: string;
  /** Up to four preview pictures (front, side, back, three-quarter), https. */
  previews: string[];
  files: CatalogFile[];
}

export interface CatalogSearch {
  query?: string;
  style?: string;
  kind?: CatalogKind;
  maxTriangles?: number;
  riggedOnly?: boolean;
  limit?: number;
}

export interface CatalogDownloadTicket {
  url: string;
  fileName: string;
  format: CatalogFormat;
  bytes: number;
  sha256: string;
  license: string;
  attribution: string;
}

export interface CatalogAdded {
  itemId: string;
  destPath: string;
  destRelPath: string;
  provenancePath: string;
  sha256: string;
}

export class CatalogError extends Error {
  constructor(
    message: string,
    readonly code: 'not_live' | 'signed_out' | 'needs_pass' | 'unreachable' | 'bad_answer' | 'bad_file' | 'failed',
  ) {
    super(message);
  }
}

/** The biggest file the catalog may hand over. */
export const CATALOG_MAX_BYTES = 256 * 1024 * 1024;

const FORMATS: readonly CatalogFormat[] = ['glb', 'fbx', 'ogg', 'wav', 'mp3'];
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const SHA_RE = /^[a-f0-9]{64}$/;

const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

function parseFile(v: unknown): CatalogFile | null {
  if (!v || typeof v !== 'object') return null;
  const f = v as Record<string, unknown>;
  if (!FORMATS.includes(f.format as CatalogFormat) || !isNum(f.bytes) || !isStr(f.sha256) || !SHA_RE.test(f.sha256))
    return null;
  return { format: f.format as CatalogFormat, bytes: f.bytes, sha256: f.sha256 };
}

/** One catalog item from the server, or null when it is not one (it is then left out). */
export function parseCatalogItem(v: unknown): CatalogItem | null {
  if (!v || typeof v !== 'object') return null;
  const i = v as Record<string, unknown>;
  if (!isStr(i.id) || !ID_RE.test(i.id) || !isStr(i.name) || (i.kind !== '3d' && i.kind !== 'audio')) return null;
  if (!isStr(i.license) || !i.license.trim()) return null;
  const files = Array.isArray(i.files) ? i.files.map(parseFile) : [];
  if (files.length === 0 || files.some((f) => f === null)) return null;
  const previews = Array.isArray(i.previews)
    ? i.previews.filter((p): p is string => isStr(p) && p.startsWith('https://')).slice(0, 4)
    : [];
  return {
    id: i.id,
    name: i.name.slice(0, 160),
    kind: i.kind,
    style: isStr(i.style) ? i.style.slice(0, 60) : '',
    triangles: isNum(i.triangles) ? Math.round(i.triangles) : 0,
    rigged: i.rigged === true,
    license: i.license.slice(0, 120),
    attribution: isStr(i.attribution) ? i.attribution.slice(0, 240) : '',
    previews,
    files: files as CatalogFile[],
  };
}

/** A file name safe on every OS: letters, digits, dot, dash and underscore, with the format's extension. */
export function safeCatalogFileName(raw: string, format: CatalogFormat): string {
  const base = path
    .basename(raw.replace(/\\/g, '/'))
    .replace(/\.[^.]*$/, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${base || 'asset'}.${format}`;
}

function inside(root: string, target: string): boolean {
  // Windows paths compare without case.
  const fold = (x: string) => (process.platform === 'win32' ? x.toLowerCase() : x);
  return fold(target) === fold(root) || fold(target).startsWith(`${fold(root)}${path.sep}`);
}

export interface CatalogClientDeps {
  /** The account backend (ACCOUNT_ENDPOINTS.api in electron/account/endpoints.ts). */
  api: string;
  /** The account's access token, or null when signed out. */
  accessToken(): Promise<string | null>;
  fetch?: typeof fetch;
  /** Whether the catalog is live; CATALOG_LIVE unless a test says otherwise. */
  live?: boolean;
}

export class CatalogClient {
  constructor(private readonly d: CatalogClientDeps) {}

  get live(): boolean {
    return this.d.live ?? CATALOG_LIVE;
  }

  private get fetch(): typeof fetch {
    return this.d.fetch ?? fetch;
  }

  private async call(method: 'GET' | 'POST', route: string, body?: unknown): Promise<unknown> {
    if (!this.live) throw new CatalogError('The Official Cloud catalog is not open yet.', 'not_live');
    const token = await this.d.accessToken();
    if (!token) throw new CatalogError('Sign in to your Nightport account to use the Official Cloud.', 'signed_out');
    let res: Response;
    try {
      res = await this.fetch(new URL(route, this.d.api).toString(), {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new CatalogError(
        "Couldn't reach the Official Cloud. Check this computer's internet connection.",
        'unreachable',
      );
    }
    let j: unknown = null;
    try {
      j = await res.json();
    } catch {
      j = null;
    }
    const o = (j && typeof j === 'object' ? j : {}) as {
      ok?: unknown;
      data?: unknown;
      code?: unknown;
      error?: unknown;
    };
    if (res.ok && o.ok === true) return o.data;
    if (res.status === 401) throw new CatalogError('You were signed out. Sign in again.', 'signed_out');
    if (res.status === 403 && o.code === 'no_pass')
      throw new CatalogError('Adding from the Official Cloud needs a pass.', 'needs_pass');
    if (res.status >= 500 || !res.ok)
      throw new CatalogError(
        isStr(o.error) && res.status < 500 ? o.error : 'The Official Cloud had a problem. Try again in a moment.',
        'failed',
      );
    throw new CatalogError('The Official Cloud sent an answer this app does not understand.', 'bad_answer');
  }

  async search(s: CatalogSearch = {}): Promise<CatalogItem[]> {
    const q = new URLSearchParams();
    if (s.query?.trim()) q.set('q', s.query.trim().slice(0, 200));
    if (s.style) q.set('style', s.style);
    if (s.kind) q.set('kind', s.kind);
    if (s.maxTriangles !== undefined) q.set('maxTriangles', String(Math.max(0, Math.round(s.maxTriangles))));
    if (s.riggedOnly) q.set('rigged', 'true');
    q.set('limit', String(Math.min(Math.max(s.limit ?? 60, 1), 200)));
    const d = await this.call('GET', `/v1/catalog/search?${q.toString()}`);
    const items = d && typeof d === 'object' ? (d as { items?: unknown }).items : null;
    if (!Array.isArray(items)) throw new CatalogError('The Official Cloud sent no results.', 'bad_answer');
    return items.map(parseCatalogItem).filter((i): i is CatalogItem => i !== null);
  }

  async item(id: string): Promise<CatalogItem> {
    if (!ID_RE.test(id)) throw new CatalogError('That is not a catalog item.', 'bad_answer');
    const item = parseCatalogItem(await this.call('GET', `/v1/catalog/items/${encodeURIComponent(id)}`));
    if (!item || item.id !== id)
      throw new CatalogError('The Official Cloud sent an item this app does not understand.', 'bad_answer');
    return item;
  }

  /** Whether this account has a pass for the catalog. */
  async pass(): Promise<boolean> {
    const d = await this.call('GET', '/v1/catalog/pass');
    return !!d && typeof d === 'object' && (d as { active?: unknown }).active === true;
  }

  /**
   * Downloads one file of an item into the project's assets/catalog/<item>/ folder, checks its size
   * and SHA-256 against the server's ticket, and logs it in assets/provenance.md with its licence.
   * Nothing is written when any check fails.
   */
  async addToProject(input: { itemId: string; format: CatalogFormat; projectRoot: string }): Promise<CatalogAdded> {
    const item = await this.item(input.itemId);
    const listed = item.files.find((f) => f.format === input.format);
    if (!listed) throw new CatalogError(`This item has no .${input.format} file.`, 'bad_answer');

    const d = await this.call('POST', `/v1/catalog/items/${encodeURIComponent(item.id)}/download`, {
      format: input.format,
    });
    const t = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>;
    if (
      !isStr(t.url) ||
      !isStr(t.fileName) ||
      t.format !== input.format ||
      !isNum(t.bytes) ||
      !isStr(t.sha256) ||
      !SHA_RE.test(t.sha256) ||
      t.sha256 !== listed.sha256 ||
      !isStr(t.license)
    )
      throw new CatalogError('The Official Cloud sent a download this app does not understand.', 'bad_answer');
    let url: URL;
    try {
      url = new URL(t.url);
    } catch {
      throw new CatalogError('The Official Cloud sent a bad download address.', 'bad_answer');
    }
    if (url.protocol !== 'https:')
      throw new CatalogError('The Official Cloud sent a download that is not https.', 'bad_answer');
    if (t.bytes > CATALOG_MAX_BYTES) throw new CatalogError('That file is too big to add here.', 'bad_file');

    // Where it goes, checked before the download: inside the project's real folder, never through a link out.
    if (!existsSync(input.projectRoot)) throw new CatalogError('That project folder no longer exists.', 'failed');
    const root = realpathSync(path.resolve(input.projectRoot));
    // One level at a time, each checked before the next is made, so nothing is made outside it.
    let realDir = root;
    for (const seg of ['assets', 'catalog', item.id]) {
      const next = path.join(realDir, seg);
      if (!existsSync(next)) mkdirSync(next);
      realDir = realpathSync(next);
      if (!inside(root, realDir))
        throw new CatalogError("The project's assets folder points outside the project.", 'bad_file');
    }

    let res: Response;
    try {
      res = await this.fetch(url.toString(), { signal: AbortSignal.timeout(10 * 60_000) });
    } catch {
      throw new CatalogError("Couldn't download the file. Check this computer's internet connection.", 'unreachable');
    }
    if (!res.ok) throw new CatalogError('The download failed. Try again in a moment.', 'unreachable');
    const said = Number(res.headers.get('content-length') ?? NaN);
    if (Number.isFinite(said) && said > CATALOG_MAX_BYTES)
      throw new CatalogError('That file is too big to add here.', 'bad_file');
    // Read it in pieces and stop at the cap, so a body with no length (or a wrong one) can't fill memory.
    const parts: Buffer[] = [];
    let got = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        got += value.byteLength;
        if (got > CATALOG_MAX_BYTES || got > t.bytes) {
          await reader.cancel().catch(() => undefined);
          throw new CatalogError(
            'The downloaded file is not the size the catalog said. Nothing was added.',
            'bad_file',
          );
        }
        parts.push(Buffer.from(value));
      }
    }
    const buf = Buffer.concat(parts);
    if (buf.length !== t.bytes || buf.length > CATALOG_MAX_BYTES)
      throw new CatalogError('The downloaded file is not the size the catalog said. Nothing was added.', 'bad_file');
    const sha = createHash('sha256').update(buf).digest('hex');
    if (sha !== t.sha256)
      throw new CatalogError(
        "The downloaded file doesn't match the catalog's checksum. Nothing was added.",
        'bad_file',
      );

    // The same file already there is kept as it is; a different one with the name gets a number.
    const name = safeCatalogFileName(t.fileName, input.format);
    const stem = name.slice(0, -(input.format.length + 1));
    let dest = path.join(realDir, name);
    for (let n = 2; existsSync(dest); n++) {
      if (createHash('sha256').update(readFileSync(dest)).digest('hex') === sha) break;
      dest = path.join(realDir, `${stem}-${n}.${input.format}`);
    }
    if (!inside(realDir, dest)) throw new CatalogError('Refused a file name outside the catalog folder.', 'bad_file');
    if (!existsSync(dest)) {
      const tmp = path.join(realDir, `.${randomBytes(6).toString('hex')}.part`);
      try {
        writeFileSync(tmp, buf);
        renameSync(tmp, dest);
      } catch (e) {
        rmSync(tmp, { force: true });
        throw e;
      }
    }
    const destRelPath = path.relative(root, dest).replace(/\\/g, '/');
    const provenancePath = appendProvenanceRow({
      gameRepoPath: root,
      assetName: item.name,
      sourceLabel: `Affluent Labs Official Cloud (${item.id})`,
      license: t.license || item.license,
      attribution: isStr(t.attribution) ? t.attribution : item.attribution,
      triangles: item.triangles,
      sha256: sha,
      destRelPath,
    });
    return { itemId: item.id, destPath: dest, destRelPath, provenancePath, sha256: sha };
  }
}

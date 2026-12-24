// What the full review of 22 Dec 2026 found and 1.2.88 fixed, main process: each of these went wrong before.
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArtworkVaultService } from '../../electron/assets/vault';
import { buildSafeZip } from '../../electron/assets/zip';
import { WORKSPACE_GRANTS_KEY } from '../../electron/chat/workspace-grant';
import { buildGraph } from '../../electron/graph/build';
import { warmGraph } from '../../electron/graph/parsed';
import type { McpLive } from '../../electron/mcp/connect';
import { McpHub } from '../../electron/mcp/hub';
import { bumpMcpOAuthEpoch, storedOAuthProvider, type McpOAuthStored } from '../../electron/mcp/oauth';
import type { ResolvedMcpServer } from '../../electron/mcp/servers';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

const temps: string[] = [];
const tmp = (prefix: string) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
};
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('a deleted chat', () => {
  it('gives neither its id nor its project access to the next chat', () => {
    const db = openDatabase(':memory:');
    const store = new Store(db);
    const project = store.addProject('C:/Projects/demo', 'demo').id;
    const first = store.createChat(project, 'First', 'claude').id;
    const last = store.createChat(project, 'Last', 'claude').id;
    store.setSetting(WORKSPACE_GRANTS_KEY, {
      [first]: { root: 'C:/Projects/demo', connection: 'x' },
      [last]: { root: 'C:/Projects/demo', connection: 'x' },
      [last + 1]: { root: 'left behind by an older version', connection: 'x' },
    });
    store.archiveChat(last);
    store.deleteChatForever(last);
    const next = store.createChat(project, 'Next', 'claude').id;
    expect(next).toBe(last + 1);
    expect(Object.keys(store.getSetting(WORKSPACE_GRANTS_KEY, {}))).toEqual([String(first)]);
    db.close();
  });
});

const live = (close: () => void): McpLive =>
  ({ tools: [], call: async () => ({ content: [] }), close: async () => close() }) as unknown as McpLive;

describe('a tool server signed in through the browser', () => {
  const server = (token?: string) =>
    ({ name: 'demo', transport: 'http', url: 'https://mcp.example/mcp', oauthAccessToken: token }) as ResolvedMcpServer;

  it('stays connected when its token is renewed, and connects again after signing out and in', async () => {
    let token: string | undefined = 'one';
    let closed = 0;
    const connect = vi.fn(async () => live(() => void closed++));
    const hub = new McpHub(() => [server(token)], connect);
    await hub.tools();
    token = 'two';
    await hub.tools();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(closed).toBe(0);
    bumpMcpOAuthEpoch('demo');
    await hub.tools();
    expect(connect).toHaveBeenCalledTimes(2);
    token = undefined;
    await hub.tools();
    expect(connect).toHaveBeenCalledTimes(3);
  });

  function signedIn(expiresInMs: number) {
    const url = 'https://mcp.example/mcp';
    const tokens = (n: string) => ({ access_token: `a-${n}`, refresh_token: `r-${n}`, token_type: 'Bearer' });
    let saved: McpOAuthStored | null = {
      url,
      tokens: tokens('old'),
      obtainedAt: Date.now() - 3_600_000,
      expiresAt: Date.now() + expiresInMs,
    } as McpOAuthStored;
    const secrets = {
      getMcpOAuth: () => (saved ? { ...saved } : null),
      setMcpOAuth: (_name: string, v: McpOAuthStored | null) => {
        saved = v;
      },
    };
    const save = (n: string) => {
      saved = { ...saved!, tokens: tokens(n), expiresAt: Date.now() + 3_600_000 };
    };
    return { url, secrets, save, now: () => saved };
  }

  it('is given a token renewed by the one refresh the app does, not by a second one of its own', async () => {
    const s = signedIn(5_000);
    const renew = vi.fn(async () => s.save('new'));
    const provider = storedOAuthProvider('renewing', s.url, s.secrets as never, { renew });
    expect((await provider.tokens())?.access_token).toBe('a-new');
    await provider.tokens();
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it('keeps newer tokens when an old one is refused, and drops the ones that were refused', async () => {
    const s = signedIn(3_600_000);
    const provider = storedOAuthProvider('refused', s.url, s.secrets as never);
    await provider.tokens();
    s.save('newer');
    await provider.invalidateCredentials!('tokens');
    expect(s.now()?.tokens?.refresh_token).toBe('r-newer');
    await provider.tokens();
    await provider.invalidateCredentials!('tokens');
    expect(s.now()?.tokens).toBeUndefined();
  });
});

describe('asset packs', () => {
  const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  function pack(dir: string, version: string, assets: { id: string; file: string; bytes: string }[]): string {
    const manifest = {
      packId: 'demo-pack',
      packName: 'Demo pack',
      version,
      license: 'CC0-1.0',
      author: 'Demo',
      createdAt: '2026-12-22T00:00:00Z',
      assets: assets.map((a) => ({
        id: a.id,
        name: a.id,
        category: 'Props',
        style: 'Plain',
        tier: 'low_poly',
        triangles: 10,
        format: 'glb',
        modelFile: a.file,
        source: 'Demo',
        license: 'CC0-1.0',
        sha256: sha(Buffer.from(a.bytes)),
      })),
    };
    const zip = path.join(dir, `demo-${version}.zip`);
    writeFileSync(
      zip,
      buildSafeZip([
        { path: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
        ...[...new Map(assets.map((a) => [a.file, a])).values()].map((a) => ({
          path: a.file,
          data: Buffer.from(a.bytes),
        })),
      ]),
    );
    return zip;
  }

  it('never writes over a file in the project: another asset, or one I changed, keeps its name', () => {
    const root = tmp('np-pack-');
    const project = tmp('np-pack-project-');
    const db = openDatabase(':memory:');
    const vault = new ArtworkVaultService(db, path.join(root, 'vault'));
    vault.installPack(
      pack(root, '1', [
        { id: 'red', file: 'red/crate.glb', bytes: 'glTF red' },
        { id: 'blue', file: 'blue/crate.glb', bytes: 'glTF blue' },
      ]),
    );
    const red = vault.stageAssetToGame('demo-pack:red', project).destPath;
    const blue = vault.stageAssetToGame('demo-pack:blue', project).destPath;
    expect(path.basename(red)).toBe('crate.glb');
    expect(path.basename(blue)).toBe('crate-blue.glb');
    expect(readFileSync(red, 'utf8')).toBe('glTF red');
    // The same one again is the same file.
    expect(vault.stageAssetToGame('demo-pack:red', project).destPath).toBe(red);
    writeFileSync(red, 'glTF my own changes');
    expect(path.basename(vault.stageAssetToGame('demo-pack:red', project).destPath)).toBe('crate-red.glb');
    expect(readFileSync(red, 'utf8')).toBe('glTF my own changes');
    db.close();
  });

  it('keeps the installed version when a new one fails, and refuses two assets with one id', () => {
    const root = tmp('np-pack-');
    const db = openDatabase(':memory:');
    const vault = new ArtworkVaultService(db, path.join(root, 'vault'));
    const one = [{ id: 'red', file: 'crate.glb', bytes: 'glTF one' }];
    const installed = vault.installPack(pack(root, '1', one));
    const model = path.join(installed.installDir, 'crate.glb');

    expect(() => vault.installPack(pack(root, '2', [...one, ...one]))).toThrow(/two assets are both called "red"/);

    db.exec(`CREATE TRIGGER full BEFORE INSERT ON artwork_assets BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    expect(() => vault.installPack(pack(root, '3', [{ ...one[0]!, bytes: 'glTF three' }]))).toThrow(/disk full/);
    expect(readFileSync(model, 'utf8')).toBe('glTF one');
    expect(vault.getPack('demo-pack')?.version).toBe('1');

    db.exec('DROP TRIGGER full');
    vault.installPack(pack(root, '3', [{ ...one[0]!, bytes: 'glTF three' }]));
    expect(readFileSync(model, 'utf8')).toBe('glTF three');
    expect(readdirSync(path.dirname(installed.installDir))).toEqual(['demo-pack']);
    expect(existsSync(installed.installDir)).toBe(true);
    db.close();
  });
});

describe('the knowledge graph between two builds', () => {
  it('shows a note as it is now, and forgets one that is gone', async () => {
    const db = openDatabase(':memory:');
    const put = (name: string, at: number, text: string) =>
      db
        .prepare(
          `INSERT INTO vault_files (path, kind, title, chat_id, url, mtime_ms, size, text) VALUES (?, 'library', ?, NULL, NULL, ?, ?, ?)
           ON CONFLICT (path) DO UPDATE SET mtime_ms = excluded.mtime_ms, text = excluded.text`,
        )
        .run(`library/${name}.md`, name, at, text.length, text);
    put('One', 1, 'This note talks about #alpha and links to [[Two]] in plain words.');
    put('Two', 1, 'The second note, with nothing else in it at all.');
    await warmGraph(db);
    const tags = () =>
      buildGraph(db, { docs: false })
        .nodes.filter((n) => n.type === 'tag')
        .map((n) => n.label);
    const links = () => buildGraph(db, { docs: false }).edges.filter((e) => e.kind === 'links').length;
    expect(tags()).toEqual(['#alpha']);
    expect(links()).toBe(1);
    put('One', 2, 'This note talks about #gamma and links to nothing any more now.');
    expect(tags()).toEqual(['#gamma']);
    expect(links()).toBe(0);
    db.prepare("DELETE FROM vault_files WHERE path = 'library/One.md'").run();
    expect(tags()).toEqual([]);
    db.close();
  });
});

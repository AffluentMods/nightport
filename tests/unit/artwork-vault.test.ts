import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, parseMigrations } from '../../electron/store/db';
import { executeVaultTool } from '../../electron/assets/mcp-tools';
import { ArtworkVaultService } from '../../electron/assets/vault';
import { buildSafeZip, readSafeZip, sanitizeArchivePath, UnsafeArchiveError } from '../../electron/assets/zip';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length) {
    const dir = temps.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function openTestDb(root: string) {
  const m31 = readFileSync(
    path.join(__dirname, '../../electron/store/migrations/031_artwork_vault_create.sql'),
    'utf8',
  );
  return openDatabase(path.join(root, 'test.db'), parseMigrations({ '031_artwork_vault_create.sql': m31 }));
}

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function createSamplePackZip(
  root: string,
  overrides?: { triangles?: number; tamperSha?: boolean; pbrMaps?: Record<string, string> },
) {
  const glbBytes = Buffer.from('glTF\x02\x00\x00\x00sample-crate-mesh', 'utf8');
  const thumbBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
  const pbrBytes = Buffer.from('fake-albedo-png-bytes', 'utf8');

  const manifest = {
    packId: 'starter-cc0',
    packName: 'Starter CC0',
    version: '1.0.0',
    license: 'CC0-1.0',
    author: 'Affluent Labs LLC',
    createdAt: '2026-12-09T00:00:00Z',
    assets: [
      {
        id: 'wooden-crate',
        name: 'Wooden Crate',
        category: 'Props',
        style: 'Stylized',
        tier: 'low_poly',
        triangles: overrides?.triangles ?? 640,
        vertices: 410,
        materialCount: 1,
        textureMaxPx: 512,
        studBounds: { x: 4, y: 4, z: 4 },
        rigged: false,
        format: 'glb',
        modelFile: 'models/wooden-crate.glb',
        thumbnailFile: 'thumbs/wooden-crate.png',
        pbrMaps: overrides?.pbrMaps ?? { albedo: 'textures/crate_albedo.png' },
        tags: ['crate', 'wood', 'tycoon', 'storage'],
        source: 'Procedural CC0',
        license: 'CC0-1.0',
        attribution: '',
        sha256: overrides?.tamperSha ? '0'.repeat(64) : sha256(glbBytes),
      },
    ],
  };

  const zipBuf = buildSafeZip([
    { path: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') },
    { path: 'models/wooden-crate.glb', data: glbBytes },
    { path: 'thumbs/wooden-crate.png', data: thumbBytes },
    { path: 'textures/crate_albedo.png', data: pbrBytes },
  ]);

  const zipPath = path.join(root, 'starter-cc0.zip');
  writeFileSync(zipPath, zipBuf);
  return { zipPath, glbBytes, thumbBytes };
}

describe('Safe ZIP reader and Artwork Vault', () => {
  it('blocks path traversal, absolute paths, Windows reserved names, and NUL bytes', () => {
    expect(() => sanitizeArchivePath('../escape.txt')).toThrow(UnsafeArchiveError);
    expect(() => sanitizeArchivePath('models/../../escape.txt')).toThrow(UnsafeArchiveError);
    expect(() => sanitizeArchivePath('/etc/passwd')).toThrow(UnsafeArchiveError);
    expect(() => sanitizeArchivePath('C:\\Windows\\evil.dll')).toThrow(UnsafeArchiveError);
    expect(() => sanitizeArchivePath('models/CON.glb')).toThrow(UnsafeArchiveError);
    expect(() => sanitizeArchivePath('models/bad\0.glb')).toThrow(UnsafeArchiveError);
    expect(sanitizeArchivePath('models\\crate.glb')).toBe('models/crate.glb');
  });

  it('rejects ZIP archives with tampered CRC-32 or POSIX symlink mode', () => {
    const valid = buildSafeZip([{ path: 'hello.txt', data: Buffer.from('hello world', 'utf8') }]);
    // Flip a byte in the CRC field of the Central Directory to simulate corruption/tampering.
    const tampered = Buffer.from(valid);
    const cdSig = tampered.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    tampered[cdSig + 16] = (tampered[cdSig + 16] ?? 0) ^ 0xff;
    expect(() => readSafeZip(tampered)).toThrow(UnsafeArchiveError);

    // Mark entry externalAttr as POSIX symlink (0o120777).
    const symlinkZip = Buffer.from(valid);
    symlinkZip.writeUInt32LE((0o120777 << 16) >>> 0, cdSig + 38);
    expect(() => readSafeZip(symlinkZip)).toThrow(/symlink/i);
  });

  it('installs a verified .rblxpack.zip, searches assets, serves thumbnail/GLB, stages to game, and logs provenance', () => {
    const root = makeTmp('bf-vault-');
    const db = openTestDb(root);
    try {
      const vault = new ArtworkVaultService(db, path.join(root, 'vault'));
      const { zipPath, glbBytes } = createSamplePackZip(root);

      const pack = vault.installPack(zipPath);
      expect(pack.id).toBe('starter-cc0');
      expect(pack.assetCount).toBe(1);
      expect(vault.listPacks()).toHaveLength(1);

      const facets = vault.facets();
      expect(facets.totalAssets).toBe(1);
      expect(facets.categories).toEqual(['Props']);
      expect(facets.styles).toEqual(['Stylized']);

      const hits = vault.searchAssets({ query: 'tycoon crate', tier: 'low_poly', maxTriangles: 2000 });
      expect(hits).toHaveLength(1);
      const asset = hits[0]!;
      expect(asset.id).toBe('starter-cc0:wooden-crate');
      expect(asset.triangles).toBe(640);

      const thumb = vault.readThumbnailDataUrl(asset.id);
      expect(thumb).toMatch(/^data:image\/png;base64,/);

      const model = vault.readModelBase64(asset.id);
      expect(model?.format).toBe('glb');
      expect(Buffer.from(model!.base64, 'base64').equals(glbBytes)).toBe(true);

      // Stage into a game repo and verify provenance.md + PBR map copy.
      const gameRepo = makeTmp('bf-game-');
      const staged = vault.stageAssetToGame(asset.id, gameRepo);
      expect(existsSync(staged.destPath)).toBe(true);
      expect(staged.pbrDestPaths).toHaveLength(1);
      expect(existsSync(staged.pbrDestPaths[0]!)).toBe(true);
      const prov = readFileSync(staged.provenancePath, 'utf8');
      expect(prov).toContain('Wooden Crate');
      expect(prov).toContain('CC0-1.0');
      expect(prov).toContain('640');

      // MCP tools expose search_artwork_vault and stage_asset cleanly.
      const mcpSearch = JSON.parse(executeVaultTool(vault, 'search_artwork_vault', { query: 'wood' })) as {
        count: number;
        assets: { id: string }[];
      };
      expect(mcpSearch.count).toBe(1);
      expect(mcpSearch.assets[0]!.id).toBe('starter-cc0:wooden-crate');

      const mcpStage = JSON.parse(
        executeVaultTool(vault, 'stage_asset', { assetId: asset.id, gameRepoPath: gameRepo }),
      ) as { destPath: string };
      expect(existsSync(mcpStage.destPath)).toBe(true);

      expect(vault.removePack('starter-cc0')).toBe(true);
      expect(vault.listPacks()).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it('rejects packs with meshes exceeding Roblox 20,000 triangle cap or mismatched SHA-256', () => {
    const root = makeTmp('bf-vault-reject-');
    const db = openTestDb(root);
    try {
      const vault = new ArtworkVaultService(db, path.join(root, 'vault'));

      const highTri = createSamplePackZip(root, { triangles: 25_000 });
      expect(() => vault.installPack(highTri.zipPath)).toThrow(/20000/);

      const badSha = createSamplePackZip(root, { tamperSha: true });
      expect(() => vault.installPack(badSha.zipPath)).toThrow(/SHA-256 mismatch/);
      expect(vault.listPacks()).toHaveLength(0);

      // Hostile pbrMaps key must be rejected at manifest validation (blocks arbitrary file write).
      const hostilePbr = createSamplePackZip(root, {
        pbrMaps: { 'x/../../../../.git/hooks/pre-commit': 'textures/crate_albedo.png' },
      });
      expect(() => vault.installPack(hostilePbr.zipPath)).toThrow(/PBR channel name|Invalid pack manifest/i);
      expect(vault.listPacks()).toHaveLength(0);

      // Even if a hostile channel key exists in SQLite, stageAssetToGame must refuse to write outside destDir.
      const good = createSamplePackZip(root);
      vault.installPack(good.zipPath);
      db.prepare('UPDATE artwork_assets SET pbr_maps_json = ? WHERE id = ?').run(
        JSON.stringify({ 'x/../../../../escaped': 'textures/crate_albedo.png' }),
        'starter-cc0:wooden-crate',
      );
      const targetProj = makeTmp('bf-proj-hostile-');
      expect(() => vault.stageAssetToGame('starter-cc0:wooden-crate', targetProj)).toThrow(/Invalid PBR map channel/i);
      expect(existsSync(path.join(targetProj, 'escaped.png'))).toBe(false);
    } finally {
      db.close();
    }
  });

  it('installs the real Blender-generated 24-asset Free CC0 Starter Pack when present', () => {
    const starterZip = path.resolve(
      __dirname,
      '../../../../tools/blender-normalizer/dist/bloxforge-starter-cc0.rblxpack.zip',
    );
    const altStarterZip = path.resolve(
      __dirname,
      '../../tools/blender-normalizer/dist/bloxforge-starter-cc0.rblxpack.zip',
    );
    const zipPath = existsSync(starterZip) ? starterZip : existsSync(altStarterZip) ? altStarterZip : null;
    if (!zipPath) return;

    const root = makeTmp('bf-starter-e2e-');
    const db = openTestDb(root);
    try {
      const vault = new ArtworkVaultService(db, path.join(root, 'vault'));
      const pack = vault.installPack(zipPath);
      expect(pack.assetCount).toBe(24);
      const all = vault.searchAssets({ limit: 50 });
      expect(all).toHaveLength(24);
      expect(all.every((a) => a.triangles > 0 && a.triangles <= 2000)).toBe(true);
      const firstThumb = vault.readThumbnailDataUrl(all[0]!.id);
      expect(firstThumb).toMatch(/^data:image\/png;base64,/);
    } finally {
      db.close();
    }
  });
});

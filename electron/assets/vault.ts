// Local Asset Vault service: installs verified asset pack ZIP bundles, indexes assets in SQLite,
// serves thumbnails and GLB bytes for 3D preview, and stages assets into project folders with provenance.
import { createHash } from 'node:crypto';
import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { UserError } from '../store/repo';
import {
  MAX_ASSET_TRIANGLES,
  PBR_MAP_KEY_RE,
  packManifestSchema,
  type ArtworkAssetRecord,
  type ArtworkPackRecord,
  type ArtworkSearchFilter,
  type AssetFormat,
  type AssetTier,
  type PackManifest,
  type StagedAssetResult,
} from './types';
import { readSafeZip, sanitizeArchivePath } from './zip';

interface PackRow {
  id: string;
  name: string;
  version: string;
  license: string;
  author: string;
  source_path: string;
  install_dir: string;
  asset_count: number;
  sha256: string;
  installed_at: number;
}

interface AssetRow {
  id: string;
  pack_id: string;
  name: string;
  category: string;
  style: string;
  tier: string;
  triangles: number;
  vertices: number;
  material_count: number;
  texture_max_px: number;
  stud_x: number;
  stud_y: number;
  stud_z: number;
  rigged: number;
  format: string;
  model_rel_path: string;
  thumb_rel_path: string | null;
  pbr_maps_json: string;
  tags_json: string;
  source: string;
  license: string;
  attribution: string;
  sha256: string;
}

export interface VaultFacets {
  totalAssets: number;
  packCount: number;
  categories: string[];
  styles: string[];
  tiers: AssetTier[];
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

/** A file's bytes, or null when it is gone. A page asks for one with each card on it. */
const bytesOf = (file: string): Promise<Buffer | null> =>
  readFile(file).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });

function resolveInside(rootDir: string, relPath: string): string {
  const safe = sanitizeArchivePath(relPath);
  const root = path.resolve(rootDir);
  const target = path.resolve(root, safe);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
    throw new UserError(`Path escapes allowed folder: ${relPath}`);
  }
  return target;
}

function toPackRecord(row: PackRow): ArtworkPackRecord {
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    license: row.license,
    author: row.author,
    sourcePath: row.source_path,
    installDir: row.install_dir,
    assetCount: row.asset_count,
    sha256: row.sha256,
    installedAt: row.installed_at,
  };
}

function toAssetRecord(row: AssetRow): ArtworkAssetRecord {
  let pbrMaps: Record<string, string> = {};
  let tags: string[] = [];
  try {
    pbrMaps = JSON.parse(row.pbr_maps_json) as Record<string, string>;
  } catch {
    pbrMaps = {};
  }
  try {
    tags = JSON.parse(row.tags_json) as string[];
  } catch {
    tags = [];
  }
  return {
    id: row.id,
    packId: row.pack_id,
    name: row.name,
    category: row.category,
    style: row.style,
    tier: row.tier as AssetTier,
    triangles: row.triangles,
    vertices: row.vertices,
    materialCount: row.material_count,
    textureMaxPx: row.texture_max_px,
    studBounds: { x: row.stud_x, y: row.stud_y, z: row.stud_z },
    rigged: row.rigged === 1,
    format: row.format as AssetFormat,
    modelRelPath: row.model_rel_path,
    thumbRelPath: row.thumb_rel_path,
    pbrMaps,
    tags,
    source: row.source,
    license: row.license,
    attribution: row.attribution,
    sha256: row.sha256,
  };
}

function ensureProvenanceHeader(filePath: string): void {
  if (existsSync(filePath)) return;
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(
    filePath,
    [
      '# Asset Provenance',
      '',
      '| Date | Asset | Pack / Provider | License | Attribution | Triangles | SHA-256 | Destination |',
      '|---|---|---|---|---|---:|---|---|',
      '',
    ].join('\n'),
    'utf8',
  );
}

/** Where a project notes where its assets came from. Never through a link: that would write somewhere else. */
export function provenanceFile(gameRepoPath: string): string {
  const file = path.join(path.resolve(gameRepoPath), 'assets', 'provenance.md');
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink())
    throw new UserError("That project's assets/provenance.md is a link to another file, so nothing was added to it.");
  return file;
}

export function appendProvenanceRow(input: {
  gameRepoPath: string;
  assetName: string;
  sourceLabel: string;
  license: string;
  attribution: string;
  triangles: number;
  sha256: string;
  destRelPath: string;
}): string {
  const provenancePath = provenanceFile(input.gameRepoPath);
  ensureProvenanceHeader(provenancePath);
  const esc = (s: string) => s.replace(/\|/g, '/').replace(/\r?\n/g, ' ').trim();
  const date = new Date().toISOString().slice(0, 10);
  const line = `| ${date} | ${esc(input.assetName)} | ${esc(input.sourceLabel)} | ${esc(input.license)} | ${esc(input.attribution || 'None required')} | ${input.triangles} | \`${input.sha256.slice(0, 12)}\` | \`${esc(input.destRelPath)}\` |\n`;
  const existing = readFileSync(provenancePath, 'utf8');
  writeFileSync(provenancePath, existing.endsWith('\n') ? `${existing}${line}` : `${existing}\n${line}`, 'utf8');
  return provenancePath;
}

/**
 * Copies a file in under its name, or, where another file already has that name (a second asset called
 * crate.glb, or one I changed since), under a name of its own: nothing in the project is written over.
 */
export function copyBeside(src: string, dir: string, fileName: string, assetId: string): string {
  const bytes = readFileSync(src);
  const { name, ext } = path.parse(fileName);
  const own = `${name}-${assetId.slice(assetId.indexOf(':') + 1).replace(/[^a-zA-Z0-9._-]+/g, '_')}`;
  for (let n = 0; n < 1000; n++) {
    const dest = resolveInside(dir, `${n === 0 ? name : n === 1 ? own : `${own}-${n}`}${ext}`);
    if (!existsSync(dest)) {
      // Nothing to see there can still be a link to a file that is gone: never written through.
      if (lstatSync(dest, { throwIfNoEntry: false })) continue;
      try {
        copyFileSync(src, dest, constants.COPYFILE_EXCL);
        return dest;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        continue;
      }
    }
    if (statSync(dest).size === bytes.length && readFileSync(dest).equals(bytes)) return dest;
  }
  throw new UserError(`There are too many files called ${fileName} in ${dir}.`);
}

export class ArtworkVaultService {
  readonly packsDir: string;

  constructor(
    private readonly db: DatabaseSync,
    vaultRootDir: string,
  ) {
    this.packsDir = path.join(path.resolve(vaultRootDir), 'packs');
  }

  /** Installs or updates a verified asset pack ZIP bundle into the local Asset Vault. */
  installPack(zipPath: string): ArtworkPackRecord {
    const resolvedZip = path.resolve(zipPath);
    if (!existsSync(resolvedZip)) {
      throw new UserError(`Pack file not found: ${resolvedZip}`);
    }
    if (statSync(resolvedZip).size > 128 * 1024 * 1024) {
      throw new UserError('Pack archive is larger than the 128 MB limit.');
    }
    const zipBytes = readFileSync(resolvedZip);
    const packSha = sha256Hex(zipBytes);
    const entries = readSafeZip(zipBytes);

    const manifestBytes = entries.get('manifest.json');
    if (!manifestBytes) {
      throw new UserError('Pack archive is missing manifest.json at its root.');
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(manifestBytes.toString('utf8'));
    } catch {
      throw new UserError('Pack manifest.json is not valid JSON.');
    }

    const parsed = packManifestSchema.safeParse(rawJson);
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join('.') || 'manifest'}: ${i.message}`).join('; ');
      throw new UserError(`Invalid pack manifest.json: ${msg}`);
    }
    const manifest: PackManifest = parsed.data;

    // Validate mesh polygon limits and per-asset SHA-256 checksums before writing a single byte to disk.
    for (const asset of manifest.assets) {
      const isMesh = asset.format === 'glb' || asset.format === 'fbx';
      if (isMesh && asset.triangles > MAX_ASSET_TRIANGLES) {
        throw new UserError(
          `Asset "${asset.name}" has ${asset.triangles} triangles, exceeding the ${MAX_ASSET_TRIANGLES} limit.`,
        );
      }
      const modelRel = sanitizeArchivePath(asset.modelFile);
      const modelBytes = entries.get(modelRel);
      if (!modelBytes) {
        throw new UserError(`Asset "${asset.id}" references missing file in archive: ${modelRel}`);
      }
      const actualSha = sha256Hex(modelBytes);
      if (actualSha.toLowerCase() !== asset.sha256.toLowerCase()) {
        throw new UserError(
          `SHA-256 mismatch for asset "${asset.id}" (${modelRel}): expected ${asset.sha256}, got ${actualSha}.`,
        );
      }
      if (asset.thumbnailFile) {
        const thumbRel = sanitizeArchivePath(asset.thumbnailFile);
        if (!entries.has(thumbRel)) {
          throw new UserError(`Asset "${asset.id}" references missing thumbnail in archive: ${thumbRel}`);
        }
      }
      for (const mapPath of Object.values(asset.pbrMaps)) {
        const mapRel = sanitizeArchivePath(mapPath);
        if (!entries.has(mapRel)) {
          throw new UserError(`Asset "${asset.id}" references missing PBR map in archive: ${mapRel}`);
        }
      }
    }

    // Extract safely into <packsDir>/<packId> via staging folder then swap.
    const installDir = path.join(this.packsDir, manifest.packId);
    const stagingDir = `${installDir}.staging-${Date.now()}`;
    const previousDir = `${installDir}.previous-${Date.now()}`;
    /** Undoes a failed install: the new files go and the version that was here comes back. */
    const putBack = () => {
      rmSync(stagingDir, { recursive: true, force: true });
      if (!existsSync(previousDir)) return;
      rmSync(installDir, { recursive: true, force: true });
      renameSync(previousDir, installDir);
    };
    mkdirSync(stagingDir, { recursive: true });
    try {
      for (const [relPath, data] of entries) {
        const dest = resolveInside(stagingDir, relPath);
        mkdirSync(path.dirname(dest), { recursive: true });
        writeFileSync(dest, data);
      }
      // The version already here steps aside until the new one is in the list; both folders are beside
      // each other, so each step is one rename.
      if (existsSync(installDir)) renameSync(installDir, previousDir);
      renameSync(stagingDir, installDir);
    } catch (err) {
      putBack();
      throw err;
    }

    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM artwork_packs WHERE id = ?').run(manifest.packId);
      this.db
        .prepare(
          `INSERT INTO artwork_packs (id, name, version, license, author, source_path, install_dir, asset_count, sha256, installed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          manifest.packId,
          manifest.packName,
          manifest.version,
          manifest.license,
          manifest.author,
          resolvedZip,
          installDir,
          manifest.assets.length,
          packSha,
          now,
        );

      const insertAsset = this.db.prepare(
        `INSERT INTO artwork_assets (
          id, pack_id, name, category, style, tier, triangles, vertices, material_count, texture_max_px,
          stud_x, stud_y, stud_z, rigged, format, model_rel_path, thumb_rel_path, pbr_maps_json, tags_json,
          source, license, attribution, sha256
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      for (const a of manifest.assets) {
        const scopedId = a.id.includes(':') ? a.id : `${manifest.packId}:${a.id}`;
        insertAsset.run(
          scopedId,
          manifest.packId,
          a.name,
          a.category,
          a.style,
          a.tier,
          a.triangles,
          a.vertices,
          a.materialCount,
          a.textureMaxPx,
          a.studBounds.x,
          a.studBounds.y,
          a.studBounds.z,
          a.rigged ? 1 : 0,
          a.format,
          sanitizeArchivePath(a.modelFile),
          a.thumbnailFile ? sanitizeArchivePath(a.thumbnailFile) : null,
          JSON.stringify(a.pbrMaps),
          JSON.stringify(a.tags),
          a.source,
          a.license,
          a.attribution,
          a.sha256.toLowerCase(),
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      if (existsSync(previousDir)) putBack();
      else rmSync(installDir, { recursive: true, force: true });
      throw err;
    }
    // It is installed; an old folder that can't go now (a file open in Blender) is only left over.
    try {
      rmSync(previousDir, { recursive: true, force: true });
    } catch {
      // Left on disk.
    }

    return this.getPack(manifest.packId)!;
  }

  listPacks(): ArtworkPackRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM artwork_packs ORDER BY installed_at DESC, name ASC')
      .all() as unknown as PackRow[];
    return rows.map(toPackRecord);
  }

  getPack(packId: string): ArtworkPackRecord | null {
    const row = this.db.prepare('SELECT * FROM artwork_packs WHERE id = ?').get(packId) as unknown as
      | PackRow
      | undefined;
    return row ? toPackRecord(row) : null;
  }

  removePack(packId: string): boolean {
    const pack = this.getPack(packId);
    if (!pack) return false;
    this.db.prepare('DELETE FROM artwork_packs WHERE id = ?').run(packId);
    const resolvedPacks = path.resolve(this.packsDir);
    const target = path.resolve(pack.installDir);
    if (target.startsWith(`${resolvedPacks}${path.sep}`)) {
      rmSync(target, { recursive: true, force: true });
    }
    return true;
  }

  facets(): VaultFacets {
    const countRow = this.db.prepare('SELECT COUNT(*) as c FROM artwork_assets').get() as unknown as { c: number };
    const packRow = this.db.prepare('SELECT COUNT(*) as c FROM artwork_packs').get() as unknown as { c: number };
    const cats = (
      this.db.prepare('SELECT DISTINCT category FROM artwork_assets ORDER BY category ASC').all() as unknown as {
        category: string;
      }[]
    ).map((r) => r.category);
    const styles = (
      this.db.prepare('SELECT DISTINCT style FROM artwork_assets ORDER BY style ASC').all() as unknown as {
        style: string;
      }[]
    ).map((r) => r.style);
    const tiers = (
      this.db.prepare('SELECT DISTINCT tier FROM artwork_assets ORDER BY tier ASC').all() as unknown as {
        tier: string;
      }[]
    ).map((r) => r.tier as AssetTier);
    return {
      totalAssets: countRow.c,
      packCount: packRow.c,
      categories: cats,
      styles,
      tiers,
    };
  }

  searchAssets(filter: ArtworkSearchFilter = {}): ArtworkAssetRecord[] {
    const where: string[] = [];
    const params: (string | number)[] = [];

    if (filter.packId) {
      where.push('pack_id = ?');
      params.push(filter.packId);
    }
    if (filter.category) {
      where.push('LOWER(category) = LOWER(?)');
      params.push(filter.category);
    }
    if (filter.style) {
      where.push('LOWER(style) = LOWER(?)');
      params.push(filter.style);
    }
    if (filter.tier) {
      where.push('tier = ?');
      params.push(filter.tier);
    }
    if (filter.riggedOnly) {
      where.push('rigged = 1');
    }
    if (typeof filter.maxTriangles === 'number' && Number.isFinite(filter.maxTriangles)) {
      where.push('triangles <= ?');
      params.push(Math.max(0, Math.floor(filter.maxTriangles)));
    }
    if (filter.query && filter.query.trim()) {
      const terms = filter.query.trim().toLowerCase().split(/\s+/).slice(0, 8);
      for (const term of terms) {
        const like = `%${term}%`;
        where.push('(LOWER(name) LIKE ? OR LOWER(category) LIKE ? OR LOWER(style) LIKE ? OR LOWER(tags_json) LIKE ?)');
        params.push(like, like, like, like);
      }
    }

    const limit = Math.min(Math.max(filter.limit ?? 120, 1), 500);
    const sql = `SELECT * FROM artwork_assets ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY name ASC LIMIT ?`;
    params.push(limit);

    const rows = this.db.prepare(sql).all(...params) as unknown as AssetRow[];
    return rows.map(toAssetRecord);
  }

  getAsset(assetId: string): ArtworkAssetRecord | null {
    const row = this.db.prepare('SELECT * FROM artwork_assets WHERE id = ?').get(assetId) as unknown as
      | AssetRow
      | undefined;
    return row ? toAssetRecord(row) : null;
  }

  async readThumbnailDataUrl(assetId: string): Promise<string | null> {
    const asset = this.getAsset(assetId);
    if (!asset || !asset.thumbRelPath) return null;
    const pack = this.getPack(asset.packId);
    if (!pack) return null;
    const filePath = resolveInside(pack.installDir, asset.thumbRelPath);
    const buf = await bytesOf(filePath);
    if (!buf) return null;
    const ext = path.extname(filePath).toLowerCase();
    const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
    return `data:${mime};base64,${buf.toString('base64')}`;
  }

  async readModelBase64(assetId: string): Promise<{ format: AssetFormat; base64: string; byteLength: number } | null> {
    const asset = this.getAsset(assetId);
    if (!asset) return null;
    const pack = this.getPack(asset.packId);
    if (!pack) return null;
    const buf = await bytesOf(resolveInside(pack.installDir, asset.modelRelPath));
    if (!buf) return null;
    return { format: asset.format, base64: buf.toString('base64'), byteLength: buf.length };
  }

  /** Copies a vault asset (and any PBR maps) into a project folder and logs its provenance. */
  stageAssetToGame(assetId: string, gameRepoPath: string): StagedAssetResult {
    const asset = this.getAsset(assetId);
    if (!asset) throw new UserError(`Asset Vault item not found: ${assetId}`);
    const pack = this.getPack(asset.packId);
    if (!pack) throw new UserError(`Pack not found for asset: ${assetId}`);

    const resolvedRepo = path.resolve(gameRepoPath);
    if (!existsSync(resolvedRepo)) {
      throw new UserError(`Project folder does not exist: ${resolvedRepo}`);
    }

    const srcModel = resolveInside(pack.installDir, asset.modelRelPath);
    if (!existsSync(srcModel)) {
      throw new UserError(`Installed model file is missing on disk: ${asset.modelRelPath}`);
    }

    const destDir = path.join(resolvedRepo, 'assets', 'vault', pack.id);
    mkdirSync(destDir, { recursive: true });
    const baseName = path.basename(srcModel);
    const destPath = copyBeside(srcModel, destDir, baseName, asset.id);

    const pbrDestPaths: string[] = [];
    for (const [channel, relMap] of Object.entries(asset.pbrMaps)) {
      if (!PBR_MAP_KEY_RE.test(channel)) {
        throw new UserError(`Invalid PBR map channel name: ${channel}`);
      }
      const srcMap = resolveInside(pack.installDir, relMap);
      if (!existsSync(srcMap)) continue;
      const mapFileName = `${path.parse(destPath).name}_${channel}${path.extname(srcMap)}`;
      pbrDestPaths.push(copyBeside(srcMap, destDir, mapFileName, asset.id));
    }

    const relDest = path.relative(resolvedRepo, destPath).replace(/\\/g, '/');
    const provenancePath = appendProvenanceRow({
      gameRepoPath: resolvedRepo,
      assetName: asset.name,
      sourceLabel: `${pack.name} (${pack.id})`,
      license: asset.license,
      attribution: asset.attribution,
      triangles: asset.triangles,
      sha256: asset.sha256,
      destRelPath: relDest,
    });

    return {
      assetId: asset.id,
      packId: pack.id,
      destPath,
      pbrDestPaths,
      provenancePath,
    };
  }
}

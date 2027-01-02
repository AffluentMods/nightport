// Opt-in Google Drive desktop cold asset archive and restore adapter.
// Hard invariants:
// - Opt-in by default (enabled: false); refuses all actions until enabled with a user-selected folder.
// - No deletion of source files, live backups, archives, or pre-existing restore targets.
// - No account access, OAuth, network calls, or local Drive client credential database reads.
// - Explicitly distinguishes local staging from verified cloud copy.
// - Explicitly distinguishes unknown actual cloud quota from 20 TB / 5 TB policy checks.
import { createHash, randomBytes } from 'node:crypto';
import { constants, createReadStream, createWriteStream, existsSync, lstatSync, realpathSync } from 'node:fs';
import { copyFile, link, lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { DEFAULT_LOCK_TIMEOUT_MS, withArchiveRootLock } from './lock';
import {
  buildManifest,
  canonicalJson,
  computeTotals,
  digestsEqual,
  parseAndVerifyManifest,
  parseOrMigrateArchiveIndex,
  sha256File,
  sha256Text,
} from './manifest';
import {
  blobRelPathFor,
  classifyAssetKind,
  isStrictlyInside,
  normalizeRelPath,
  pathsOverlap,
  refusedArchiveRelPath,
  validateSelectedDirectory,
} from './paths';
import { assessArchiveSpace, assessLocalDiskSpace, defaultStatFsProbe } from './quota';
import {
  ARCHIVE_ID_RE,
  ARCHIVE_SCHEMA_VERSION,
  type AdapterStatus,
  type ArchiveEntry,
  type ArchiveIndex,
  type ArchiveManifest,
  type ArchiveRecord,
  type ArchiveRequest,
  type ArchiveResult,
  type CloudCopyState,
  type CloudVerificationProofInput,
  type DriveArchiveConfig,
  type DriveArchiveConfigInput,
  type DriveArchiveDeps,
  DriveArchiveError,
  IDEMPOTENCY_KEY_RE,
  INDEX_SCHEMA_VERSION,
  type LocalValidationIssue,
  type LocalValidationReport,
  type PlanTier,
  type RestoreConflict,
  type RestoreConflictPolicy,
  type RestorePlan,
  type RestoreRequest,
  type RestoreResult,
  SHA256_RE,
  type SpaceAssessment,
  archiveIndexSchema,
  archiveRootMarkerSchema,
  cloudVerificationProofSchema,
  driveArchiveConfigSchema,
} from './types';

const MAX_SCAN_FILES = 50_000;
const MAX_SCAN_DEPTH = 16;
const INDEX_FILE = 'archive-index.json';
const ROOT_MARKER_FILE = 'archive-root.json';

interface ScannedSourceFile {
  absPath: string;
  relPath: string;
  sizeBytes: number;
  mtimeMs: number;
  sha256: string;
  assetKind: ArchiveEntry['assetKind'];
  blobRelPath: string;
}

/** Streams src to dest while verifying SHA-256 and exact expected byte length. */
async function streamCopyWithDigest(
  srcPath: string,
  destPath: string,
  expectedSha256: string,
  expectedBytes: number,
): Promise<void> {
  const hash = createHash('sha256');
  let written = 0;
  const reader = createReadStream(srcPath);
  const writer = createWriteStream(destPath, { flags: 'wx' });
  reader.on('data', (chunk: Buffer | string) => {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    written += buf.byteLength;
    hash.update(buf);
  });
  await pipeline(reader, writer);
  const digest = hash.digest('hex');
  if (written !== expectedBytes || !digestsEqual(digest, expectedSha256)) {
    throw new DriveArchiveError(
      'checksum_mismatch',
      `File changed or corrupted during copy (expected ${expectedBytes} bytes / ${expectedSha256.slice(0, 12)}, got ${written} bytes / ${digest.slice(0, 12)}).`,
    );
  }
}

/** Creates nested subdirectories one level at a time, refusing symlinks or escapes outside root. */
async function ensureSafeSubdir(realRoot: string, relDirSegments: readonly string[]): Promise<string> {
  let current = realRoot;
  for (const seg of relDirSegments) {
    const next = path.join(current, seg);
    if (existsSync(next)) {
      const st = await lstat(next);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new DriveArchiveError(
          'unsafe_path',
          `Restore subdirectory "${seg}" is a symlink or non-directory inside destination.`,
        );
      }
    } else {
      await mkdir(next);
    }
    const realNext = realpathSync(next);
    if (!isStrictlyInside(realRoot, realNext)) {
      throw new DriveArchiveError('unsafe_path', `Restore subdirectory "${seg}" resolves outside destination.`);
    }
    current = realNext;
  }
  return current;
}

/** Commits a temp file into a final no-clobber path, falling back when hard links are unsupported. */
async function commitExclusiveFile(tmpPath: string, finalPath: string): Promise<void> {
  try {
    await link(tmpPath, finalPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') throw err;
    await copyFile(tmpPath, finalPath, constants.COPYFILE_EXCL);
  }
}

/** Atomically replaces an index file via temp file + rename (with brief Windows EPERM/EBUSY retry). */
async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  const dir = path.dirname(filePath);
  const tmp = path.join(dir, `.np-meta-${randomBytes(6).toString('hex')}.tmp`);
  try {
    await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await rename(tmp, filePath);
        return;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if ((code === 'EPERM' || code === 'EBUSY') && attempt < 4) {
          await new Promise((resolve) => setTimeout(resolve, 15 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

/** Computes a deterministic request fingerprint over sourceLabel and file contents (no raw host paths). */
function computeRequestFingerprint(sourceLabel: string, entries: readonly ArchiveEntry[]): string {
  const payload = {
    sourceLabel,
    entries: entries.map((e) => ({ relPath: e.relPath, sizeBytes: e.sizeBytes, sha256: e.sha256 })),
  };
  return sha256Text(canonicalJson(payload));
}

export class DriveArchiveAdapter {
  private readonly config: DriveArchiveConfig;
  private readonly now: () => number;
  private readonly statFs: NonNullable<DriveArchiveDeps['statFs']>;
  private readonly onStageHook?: DriveArchiveDeps['onStageHook'];
  private readonly lockTimeoutMs: number;

  constructor(configInput: DriveArchiveConfigInput, deps: DriveArchiveDeps = {}) {
    const parsed = driveArchiveConfigSchema.safeParse(configInput);
    if (!parsed.success) {
      throw new DriveArchiveError('invalid_config', `Invalid drive archive config: ${parsed.error.message}`);
    }
    this.config = parsed.data;
    this.now = deps.now ?? (() => Date.now());
    this.statFs = deps.statFs ?? defaultStatFsProbe;
    this.onStageHook = deps.onStageHook;
    const timeoutMs = deps.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
    if (typeof timeoutMs !== 'number' || !Number.isInteger(timeoutMs) || timeoutMs < 0) {
      throw new DriveArchiveError('invalid_config', 'lockTimeoutMs must be a non-negative integer.');
    }
    this.lockTimeoutMs = timeoutMs;
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private assertEnabledAndConfigured(): { driveRoot: string; archiveRoot: string } {
    if (this.config.enabled !== true) {
      throw new DriveArchiveError(
        'disabled',
        'Google Drive cold asset archive is opt-in and currently disabled. Enable it explicitly before running archive or restore operations.',
      );
    }
    if (!this.config.driveFolder) {
      throw new DriveArchiveError(
        'invalid_config',
        'No Google Drive desktop folder is selected. Choose a folder explicitly first.',
      );
    }
    const driveRoot = validateSelectedDirectory(this.config.driveFolder, 'Google Drive desktop folder', {
      allowMissing: false,
      protectedDirs: this.config.protectedLiveDirs,
    });
    const archiveRoot = path.join(driveRoot, this.config.archiveSubdir);
    if (!isStrictlyInside(driveRoot, archiveRoot)) {
      throw new DriveArchiveError('unsafe_path', 'Archive subfolder escapes the selected Google Drive desktop folder.');
    }
    if (existsSync(archiveRoot)) {
      const st = lstatSync(archiveRoot);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new DriveArchiveError('unsafe_path', 'Archive subfolder must be a real directory, not a symbolic link.');
      }
      const realArchiveRoot = realpathSync(archiveRoot);
      if (!isStrictlyInside(driveRoot, realArchiveRoot)) {
        throw new DriveArchiveError('unsafe_path', 'Archive subfolder resolves outside the Drive desktop folder.');
      }
    }
    return { driveRoot, archiveRoot };
  }

  /** Ensures the dedicated archive subfolder layout exists without touching unrelated Drive files. */
  private async ensureArchiveLayout(archiveRoot: string): Promise<void> {
    await mkdir(archiveRoot, { recursive: true });
    await mkdir(path.join(archiveRoot, 'blobs'), { recursive: true });
    await mkdir(path.join(archiveRoot, 'manifests'), { recursive: true });
    await mkdir(path.join(archiveRoot, 'staging'), { recursive: true });

    const markerPath = path.join(archiveRoot, ROOT_MARKER_FILE);
    if (existsSync(markerPath)) {
      const raw = await readFile(markerPath, 'utf8');
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new DriveArchiveError('manifest_invalid', 'Archive root marker is corrupt JSON.');
      }
      const checked = archiveRootMarkerSchema.safeParse(parsed);
      if (!checked.success) {
        throw new DriveArchiveError('manifest_invalid', 'Archive root marker failed validation.');
      }
    } else {
      const marker = archiveRootMarkerSchema.parse({
        format: 'nightport-drive-cold-archive',
        schemaVersion: ARCHIVE_SCHEMA_VERSION,
        createdAt: this.nowIso(),
        accountAccess: false,
        deletionSupported: false,
      });
      await writeJsonAtomic(markerPath, marker);
    }
  }

  /** Loads archive-index.json (migrating legacy v0 safely with a backup copy if encountered). */
  private async loadIndex(archiveRoot: string, persistMigration: boolean): Promise<ArchiveIndex> {
    const indexPath = path.join(archiveRoot, INDEX_FILE);
    if (!existsSync(indexPath)) {
      return archiveIndexSchema.parse({
        schemaVersion: INDEX_SCHEMA_VERSION,
        updatedAt: this.nowIso(),
        archives: [],
      });
    }
    const raw = await readFile(indexPath, 'utf8');
    const result = parseOrMigrateArchiveIndex(raw, this.nowIso());
    if (result.migratedFromVersion !== null && persistMigration) {
      const backupPath = path.join(archiveRoot, `archive-index.v${result.migratedFromVersion}.bak-${this.now()}.json`);
      await writeFile(backupPath, raw, { encoding: 'utf8', flag: 'wx' });
      await writeJsonAtomic(indexPath, result.index);
    }
    return result.index;
  }

  /** Measures unique blob bytes already stored in archiveRoot/blobs (never follows symlinks). */
  private async measureExistingBlobs(archiveRoot: string): Promise<{ bytes: number; digests: Map<string, number> }> {
    const blobsDir = path.join(archiveRoot, 'blobs');
    const digests = new Map<string, number>();
    let bytes = 0;
    if (!existsSync(blobsDir)) return { bytes, digests };

    const prefixes = await readdir(blobsDir, { withFileTypes: true }).catch(() => []);
    for (const prefix of prefixes) {
      if (prefix.isSymbolicLink() || !prefix.isDirectory() || !/^[a-f0-9]{2}$/.test(prefix.name)) continue;
      const prefixDir = path.join(blobsDir, prefix.name);
      const files = await readdir(prefixDir, { withFileTypes: true }).catch(() => []);
      for (const file of files) {
        if (file.isSymbolicLink() || !file.isFile() || !SHA256_RE.test(file.name)) continue;
        if (!file.name.startsWith(prefix.name)) continue;
        const st = await lstat(path.join(prefixDir, file.name)).catch(() => null);
        if (!st || !st.isFile()) continue;
        digests.set(file.name, st.size);
        bytes += st.size;
      }
    }
    return { bytes, digests };
  }

  /** Scans sourceDir read-only, refusing symlinks, escapes, and sensitive/live database files. */
  private async scanSourceDirectory(sourceRoot: string): Promise<ScannedSourceFile[]> {
    const found: ScannedSourceFile[] = [];

    const walk = async (dir: string, depth: number): Promise<void> => {
      if (depth > MAX_SCAN_DEPTH) {
        throw new DriveArchiveError('unsafe_path', `Source directory exceeds maximum depth (${MAX_SCAN_DEPTH}).`);
      }
      const entries = await readdir(dir, { withFileTypes: true });
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

      for (const entry of entries) {
        const abs = path.join(dir, entry.name);
        const st = await lstat(abs);
        if (st.isSymbolicLink()) {
          throw new DriveArchiveError(
            'unsafe_path',
            `Symbolic link refused inside archive source: "${path.relative(sourceRoot, abs)}".`,
          );
        }
        const rel = normalizeRelPath(path.relative(sourceRoot, abs));
        if (st.isDirectory()) {
          const refusedDir = refusedArchiveRelPath(`${rel}/placeholder.txt`);
          if (refusedDir) {
            throw new DriveArchiveError('secret_refused', `Refused source directory "${rel}": ${refusedDir}.`);
          }
          await walk(abs, depth + 1);
          continue;
        }
        if (!st.isFile()) {
          throw new DriveArchiveError('unsafe_path', `Unsupported non-regular file in archive source: "${rel}".`);
        }
        const refused = refusedArchiveRelPath(rel);
        if (refused) {
          throw new DriveArchiveError('secret_refused', `Refused source file "${rel}": ${refused}.`);
        }
        if (found.length >= MAX_SCAN_FILES) {
          throw new DriveArchiveError('invalid_config', `Archive source exceeds file limit (${MAX_SCAN_FILES}).`);
        }
        const realAbs = realpathSync(abs);
        if (!isStrictlyInside(sourceRoot, realAbs)) {
          throw new DriveArchiveError('unsafe_path', `Source file resolves outside source root: "${rel}".`);
        }
        const { sha256, bytes } = await sha256File(realAbs);
        found.push({
          absPath: realAbs,
          relPath: rel,
          sizeBytes: bytes,
          mtimeMs: Math.max(0, Math.floor(st.mtimeMs)),
          sha256,
          assetKind: classifyAssetKind(rel),
          blobRelPath: blobRelPathFor(sha256),
        });
      }
    };

    await walk(sourceRoot, 0);
    found.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
    return found;
  }

  /** Safe read-only status summary (works even while disabled). */
  async status(): Promise<AdapterStatus> {
    const stateCounts: Record<CloudCopyState, number> = {
      local_staged: 0,
      cloud_attested: 0,
      cloud_verified: 0,
    };
    let archiveCount = 0;
    let existingBlobBytes = 0;
    let configured = false;

    if (this.config.driveFolder && existsSync(this.config.driveFolder)) {
      try {
        const driveRoot = validateSelectedDirectory(this.config.driveFolder, 'Google Drive desktop folder', {
          allowMissing: false,
          protectedDirs: this.config.protectedLiveDirs,
        });
        configured = true;
        const archiveRoot = path.join(driveRoot, this.config.archiveSubdir);
        if (existsSync(archiveRoot) && !lstatSync(archiveRoot).isSymbolicLink()) {
          const index = await this.loadIndex(archiveRoot, false);
          archiveCount = index.archives.length;
          for (const rec of index.archives) {
            stateCounts[rec.copyState] += 1;
          }
          const blobs = await this.measureExistingBlobs(archiveRoot);
          existingBlobBytes = blobs.bytes;
        }
      } catch {
        configured = false;
      }
    }

    return {
      enabled: this.config.enabled,
      configured,
      driveFolderConfigured: this.config.driveFolder !== null,
      archiveSubdir: this.config.archiveSubdir,
      accountAccess: false,
      deletionSupported: false,
      actualCloudQuotaKnown: false,
      targetPlanTier: this.config.targetPlanTier,
      enforceDowngrade5TB: this.config.enforceDowngrade5TB,
      archiveCount,
      existingBlobBytes,
      stateCounts,
    };
  }

  /** Lists all recorded archives with their staging/cloud verification state. */
  async listArchives(): Promise<ArchiveRecord[]> {
    const { archiveRoot } = this.assertEnabledAndConfigured();
    if (!existsSync(archiveRoot)) return [];
    const index = await this.loadIndex(archiveRoot, false);
    return index.archives.map((rec) => ({ ...rec }));
  }

  /** Inspects local staging space and 20 TB / 5 TB downgrade readiness without writing anything. */
  async inspectSpace(options: {
    sourceDir?: string;
    incomingLogicalBytes?: number;
    incomingNewBlobBytes?: number;
    quotaOverride?: ArchiveRequest['quotaOverride'];
  }): Promise<SpaceAssessment> {
    const { driveRoot, archiveRoot } = this.assertEnabledAndConfigured();
    const existing = await this.measureExistingBlobs(archiveRoot);

    let incomingLogicalBytes = options.incomingLogicalBytes ?? 0;
    let incomingNewBlobBytes = options.incomingNewBlobBytes ?? 0;

    if (options.sourceDir) {
      const sourceRoot = validateSelectedDirectory(options.sourceDir, 'Archive source folder', {
        allowMissing: false,
        protectedDirs: this.config.protectedLiveDirs,
      });
      if (pathsOverlap(sourceRoot, driveRoot)) {
        throw new DriveArchiveError(
          'unsafe_path',
          'Archive source folder cannot overlap the selected Google Drive desktop folder.',
        );
      }
      const scanned = await this.scanSourceDirectory(sourceRoot);
      const seenNew = new Map<string, number>();
      incomingLogicalBytes = 0;
      for (const file of scanned) {
        incomingLogicalBytes += file.sizeBytes;
        if (!existing.digests.has(file.sha256) && !seenNew.has(file.sha256)) {
          seenNew.set(file.sha256, file.sizeBytes);
        }
      }
      incomingNewBlobBytes = 0;
      for (const size of seenNew.values()) incomingNewBlobBytes += size;
    }

    const sample = await this.statFs(driveRoot);
    return assessArchiveSpace({
      checkedAt: this.nowIso(),
      existingArchiveBytes: existing.bytes,
      incomingNewBlobBytes,
      incomingLogicalBytes,
      localDriveSample: sample,
      localDiskBufferBytes: this.config.localDiskBufferBytes,
      targetPlanTier: options.quotaOverride?.targetPlanTier ?? this.config.targetPlanTier,
      enforceDowngrade5TB: options.quotaOverride?.enforceDowngrade5TB ?? this.config.enforceDowngrade5TB,
      userReportedCloudQuotaBytes:
        options.quotaOverride?.userReportedCloudQuotaBytes !== undefined
          ? options.quotaOverride.userReportedCloudQuotaBytes
          : this.config.userReportedCloudQuotaBytes,
      userReportedOtherCloudUsedBytes:
        options.quotaOverride?.userReportedOtherCloudUsedBytes !== undefined
          ? options.quotaOverride.userReportedOtherCloudUsedBytes
          : this.config.userReportedOtherCloudUsedBytes,
      cloudHeadroomRatio: this.config.cloudHeadroomRatio,
    });
  }

  /**
   * Stages a read-only copy of cold assets into the user-selected Drive desktop folder,
   * writes a checksummed manifest, verifies every staged blob locally, and records
   * the archive as `local_staged` (never claiming verified cloud upload and never deleting sources).
   */
  async archive(request: ArchiveRequest): Promise<ArchiveResult> {
    const { driveRoot, archiveRoot } = this.assertEnabledAndConfigured();

    if (typeof request.archiveId !== 'string' || !ARCHIVE_ID_RE.test(request.archiveId)) {
      throw new DriveArchiveError(
        'invalid_config',
        'archiveId must be 1 to 80 lowercase alphanumeric, dot, underscore, or hyphen characters.',
      );
    }
    const sourceLabel = typeof request.sourceLabel === 'string' ? request.sourceLabel.trim() : '';
    if (sourceLabel.length === 0 || sourceLabel.length > 160 || /[\x00-\x1f\x7f]/.test(sourceLabel)) {
      throw new DriveArchiveError('invalid_config', 'sourceLabel must be 1 to 160 printable non-blank characters.');
    }
    if (/^[a-zA-Z]:[\\/]|^\/(Users|home|var|etc|Volumes)\b|\\\\/.test(sourceLabel)) {
      throw new DriveArchiveError('unsafe_path', 'sourceLabel must be a safe human label, not a raw OS path.');
    }
    const idempotencyKey = request.idempotencyKey ?? null;
    if (idempotencyKey !== null && (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY_RE.test(idempotencyKey))) {
      throw new DriveArchiveError('invalid_config', 'idempotencyKey must match allowed identifier characters.');
    }

    const sourceRoot = validateSelectedDirectory(request.sourceDir, 'Archive source folder', {
      allowMissing: false,
      protectedDirs: this.config.protectedLiveDirs,
    });
    if (pathsOverlap(sourceRoot, driveRoot)) {
      throw new DriveArchiveError(
        'unsafe_path',
        'Archive source folder cannot overlap the selected Google Drive desktop folder.',
      );
    }

    const scanned = await this.scanSourceDirectory(sourceRoot);
    if (scanned.length === 0) {
      throw new DriveArchiveError('invalid_config', 'Archive source folder contains no files to archive.');
    }

    const entries: ArchiveEntry[] = scanned.map((f) => ({
      relPath: f.relPath,
      sizeBytes: f.sizeBytes,
      sha256: f.sha256,
      mtimeMs: f.mtimeMs,
      assetKind: f.assetKind,
      blobRelPath: f.blobRelPath,
    }));
    const totals = computeTotals(entries);
    const requestFingerprint = computeRequestFingerprint(sourceLabel, entries);

    return withArchiveRootLock(
      archiveRoot,
      async () => {
        await this.ensureArchiveLayout(archiveRoot);
        const index = await this.loadIndex(archiveRoot, true);

        // 1. Idempotency check against committed index
        if (idempotencyKey !== null) {
          const priorByKey = index.archives.find((rec) => rec.idempotencyKey === idempotencyKey);
          if (priorByKey) {
            if (priorByKey.archiveId !== request.archiveId || priorByKey.requestFingerprint !== requestFingerprint) {
              throw new DriveArchiveError(
                'idempotency_conflict',
                `Idempotency key "${idempotencyKey}" was already used for a different archive payload.`,
              );
            }
            const existingManifest = await this.readVerifiedManifest(archiveRoot, priorByKey.manifestRelPath);
            const validation = await this.verifyManifestBlobs(archiveRoot, existingManifest, priorByKey.copyState);
            if (!validation.valid) {
              throw new DriveArchiveError(
                'checksum_mismatch',
                `Existing archived copy for idempotency key "${idempotencyKey}" failed local verification.`,
              );
            }
            return {
              archiveId: priorByKey.archiveId,
              idempotencyKey: priorByKey.idempotencyKey,
              repeated: true,
              copyState: priorByKey.copyState,
              cloudCopyVerified: priorByKey.copyState === 'cloud_verified',
              mayDeleteOriginal: false,
              manifestRelPath: priorByKey.manifestRelPath,
              manifestSha256: priorByKey.manifestSha256,
              totals: priorByKey.totals,
              newlyStagedBlobCount: 0,
              reusedBlobCount: priorByKey.totals.uniqueBlobCount,
              spaceAssessment: existingManifest.spaceCheckAtStage,
              localValidation: validation,
              manifest: existingManifest,
            };
          }
        }

        // 2. Check for an existing manifest on disk (either duplicate archiveId or interrupted-before-index recovery)
        const manifestRelPath = `manifests/${request.archiveId}.manifest.json`;
        const manifestAbsPath = path.join(archiveRoot, manifestRelPath);
        const priorById = index.archives.find((rec) => rec.archiveId === request.archiveId);
        if (priorById) {
          throw new DriveArchiveError(
            'archive_exists',
            `Archive "${request.archiveId}" already exists and is immutable. Choose a new archiveId.`,
          );
        }

        if (existsSync(manifestAbsPath)) {
          // Interrupted right after manifest commit and before index update? Recover ONLY if idempotencyKey + payload match.
          const existingManifest = await this.readVerifiedManifest(archiveRoot, manifestRelPath);
          const existingFingerprint = computeRequestFingerprint(existingManifest.sourceLabel, existingManifest.entries);
          if (
            idempotencyKey !== null &&
            existingManifest.idempotencyKey === idempotencyKey &&
            existingFingerprint === requestFingerprint
          ) {
            const validation = await this.verifyManifestBlobs(archiveRoot, existingManifest, 'local_staged');
            if (!validation.valid) {
              throw new DriveArchiveError(
                'checksum_mismatch',
                `Recovered manifest "${request.archiveId}" is missing or has corrupt staged blobs.`,
              );
            }
            const recoveredRecord: ArchiveRecord = {
              archiveId: existingManifest.archiveId,
              idempotencyKey: existingManifest.idempotencyKey,
              requestFingerprint,
              createdAt: existingManifest.createdAt,
              sourceLabel: existingManifest.sourceLabel,
              manifestRelPath,
              manifestSha256: existingManifest.manifestSha256,
              totals: existingManifest.totals,
              copyState: 'local_staged',
              localStageVerifiedAt: validation.checkedAt,
              cloudProof: null,
              mayDeleteOriginal: false,
            };
            const updatedIndex: ArchiveIndex = archiveIndexSchema.parse({
              schemaVersion: INDEX_SCHEMA_VERSION,
              updatedAt: this.nowIso(),
              archives: [...index.archives, recoveredRecord],
            });
            await writeJsonAtomic(path.join(archiveRoot, INDEX_FILE), updatedIndex);
            return {
              archiveId: recoveredRecord.archiveId,
              idempotencyKey: recoveredRecord.idempotencyKey,
              repeated: true,
              copyState: 'local_staged',
              cloudCopyVerified: false,
              mayDeleteOriginal: false,
              manifestRelPath,
              manifestSha256: existingManifest.manifestSha256,
              totals: existingManifest.totals,
              newlyStagedBlobCount: 0,
              reusedBlobCount: existingManifest.totals.uniqueBlobCount,
              spaceAssessment: existingManifest.spaceCheckAtStage,
              localValidation: validation,
              manifest: existingManifest,
            };
          }
          throw new DriveArchiveError(
            'archive_exists',
            `Manifest file for "${request.archiveId}" already exists on disk and cannot be overwritten.`,
          );
        }

        // 3. Space and 20 TB / 5 TB downgrade policy check before writing any blob
        const existingBlobs = await this.measureExistingBlobs(archiveRoot);
        const uniqueFilesByDigest = new Map<string, ScannedSourceFile>();
        for (const file of scanned) {
          if (!uniqueFilesByDigest.has(file.sha256)) {
            uniqueFilesByDigest.set(file.sha256, file);
          }
        }

        let incomingNewBlobBytes = 0;
        for (const [digest, file] of uniqueFilesByDigest) {
          if (!existingBlobs.digests.has(digest)) {
            incomingNewBlobBytes += file.sizeBytes;
          }
        }

        const driveSample = await this.statFs(driveRoot);
        const spaceAssessment = assessArchiveSpace({
          checkedAt: this.nowIso(),
          existingArchiveBytes: existingBlobs.bytes,
          incomingNewBlobBytes,
          incomingLogicalBytes: totals.totalBytes,
          localDriveSample: driveSample,
          localDiskBufferBytes: this.config.localDiskBufferBytes,
          targetPlanTier: request.quotaOverride?.targetPlanTier ?? this.config.targetPlanTier,
          enforceDowngrade5TB: request.quotaOverride?.enforceDowngrade5TB ?? this.config.enforceDowngrade5TB,
          userReportedCloudQuotaBytes:
            request.quotaOverride?.userReportedCloudQuotaBytes !== undefined
              ? request.quotaOverride.userReportedCloudQuotaBytes
              : this.config.userReportedCloudQuotaBytes,
          userReportedOtherCloudUsedBytes:
            request.quotaOverride?.userReportedOtherCloudUsedBytes !== undefined
              ? request.quotaOverride.userReportedOtherCloudUsedBytes
              : this.config.userReportedOtherCloudUsedBytes,
          cloudHeadroomRatio: this.config.cloudHeadroomRatio,
        });

        if (!spaceAssessment.canStageLocally) {
          if (spaceAssessment.localStagingDisk.status === 'insufficient') {
            throw new DriveArchiveError('insufficient_local_space', spaceAssessment.blockingReasons.join(' '), {
              spaceAssessment,
            });
          }
          if (
            (spaceAssessment.enforceDowngrade5TB || spaceAssessment.targetPlanTier === '5tb') &&
            spaceAssessment.downgrade5TB.status === 'exceeds_downgrade_limit'
          ) {
            throw new DriveArchiveError('downgrade_exceeded', spaceAssessment.blockingReasons.join(' '), {
              spaceAssessment,
            });
          }
          throw new DriveArchiveError('quota_exceeded', spaceAssessment.blockingReasons.join(' '), {
            spaceAssessment,
          });
        }

        // 4. Clean up any stale temporary files inside our own staging directory only
        const stagingDir = path.join(archiveRoot, 'staging');
        const leftoverStage = await readdir(stagingDir).catch(() => []);
        for (const name of leftoverStage) {
          if (/^\.np-(blob|manifest)-[a-f0-9]+\.(part|tmp)$/.test(name)) {
            await rm(path.join(stagingDir, name), { force: true }).catch(() => undefined);
          }
        }

        // 5. Stage content-addressed blobs atomically with streaming digest verification
        let newlyStagedBlobCount = 0;
        let reusedBlobCount = 0;

        for (const [digest, file] of uniqueFilesByDigest) {
          const blobAbsPath = path.join(archiveRoot, file.blobRelPath);
          const blobPrefixDir = path.dirname(blobAbsPath);
          await mkdir(blobPrefixDir, { recursive: true });

          if (existsSync(blobAbsPath)) {
            const st = await lstat(blobAbsPath);
            if (st.isSymbolicLink() || !st.isFile()) {
              throw new DriveArchiveError(
                'unsafe_path',
                `Existing blob path is not a regular file: ${file.blobRelPath}`,
              );
            }
            const existingCheck = await sha256File(blobAbsPath);
            if (existingCheck.bytes !== file.sizeBytes || !digestsEqual(existingCheck.sha256, digest)) {
              throw new DriveArchiveError(
                'checksum_mismatch',
                `Pre-existing blob "${file.blobRelPath}" in archive is corrupted and cannot be reused.`,
              );
            }
            reusedBlobCount += 1;
            continue;
          }

          const partPath = path.join(stagingDir, `.np-blob-${randomBytes(6).toString('hex')}.part`);
          try {
            await streamCopyWithDigest(file.absPath, partPath, digest, file.sizeBytes);
            await this.onStageHook?.('before_blob_commit', { sha256: digest, relPath: file.relPath });
            try {
              await commitExclusiveFile(partPath, blobAbsPath);
              newlyStagedBlobCount += 1;
            } catch (err) {
              if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
                const raceCheck = await sha256File(blobAbsPath);
                if (raceCheck.bytes !== file.sizeBytes || !digestsEqual(raceCheck.sha256, digest)) {
                  throw new DriveArchiveError(
                    'checksum_mismatch',
                    `Conflicting corrupt blob appeared at ${file.blobRelPath}.`,
                  );
                }
                reusedBlobCount += 1;
              } else {
                throw err;
              }
            }
          } finally {
            await rm(partPath, { force: true }).catch(() => undefined);
          }
        }

        await this.onStageHook?.('after_blobs_before_manifest', { archiveId: request.archiveId });

        // 6. Build and atomically write immutable manifest (no-clobber)
        const createdAt = this.nowIso();
        const manifest = buildManifest({
          schemaVersion: ARCHIVE_SCHEMA_VERSION,
          archiveId: request.archiveId,
          idempotencyKey,
          createdAt,
          sourceLabel,
          sourceFingerprint: requestFingerprint,
          totals,
          entries,
          spaceCheckAtStage: spaceAssessment,
        });

        const manifestTmp = path.join(stagingDir, `.np-manifest-${randomBytes(6).toString('hex')}.tmp`);
        try {
          await writeFile(manifestTmp, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
          await commitExclusiveFile(manifestTmp, manifestAbsPath);
        } finally {
          await rm(manifestTmp, { force: true }).catch(() => undefined);
        }

        await this.onStageHook?.('after_manifest_before_index', {
          archiveId: request.archiveId,
          manifestSha256: manifest.manifestSha256,
        });

        // 7. Re-read and verify local staged archive before marking complete in index
        const verifiedManifest = await this.readVerifiedManifest(archiveRoot, manifestRelPath);
        const localValidation = await this.verifyManifestBlobs(archiveRoot, verifiedManifest, 'local_staged');
        if (!localValidation.valid) {
          throw new DriveArchiveError(
            'checksum_mismatch',
            `Newly staged archive "${request.archiveId}" failed immediate local checksum verification.`,
          );
        }

        const record: ArchiveRecord = {
          archiveId: manifest.archiveId,
          idempotencyKey,
          requestFingerprint,
          createdAt,
          sourceLabel,
          manifestRelPath,
          manifestSha256: manifest.manifestSha256,
          totals: manifest.totals,
          copyState: 'local_staged',
          localStageVerifiedAt: localValidation.checkedAt,
          cloudProof: null,
          mayDeleteOriginal: false,
        };

        const nextIndex: ArchiveIndex = archiveIndexSchema.parse({
          schemaVersion: INDEX_SCHEMA_VERSION,
          updatedAt: this.nowIso(),
          archives: [...index.archives, record],
        });
        await writeJsonAtomic(path.join(archiveRoot, INDEX_FILE), nextIndex);

        await this.onStageHook?.('after_index_before_return', {
          archiveId: request.archiveId,
          manifestSha256: manifest.manifestSha256,
        });

        return {
          archiveId: manifest.archiveId,
          idempotencyKey,
          repeated: false,
          copyState: 'local_staged',
          cloudCopyVerified: false,
          mayDeleteOriginal: false,
          manifestRelPath,
          manifestSha256: manifest.manifestSha256,
          totals: manifest.totals,
          newlyStagedBlobCount,
          reusedBlobCount,
          spaceAssessment,
          localValidation,
          manifest: verifiedManifest,
        };
      },
      { timeoutMs: this.lockTimeoutMs, now: this.now, onStageHook: this.onStageHook },
    );
  }

  private async readVerifiedManifest(archiveRoot: string, manifestRelPath: string): Promise<ArchiveManifest> {
    const abs = path.join(archiveRoot, manifestRelPath);
    if (!isStrictlyInside(archiveRoot, abs)) {
      throw new DriveArchiveError('unsafe_path', 'Manifest path escapes archive root.');
    }
    if (!existsSync(abs)) {
      throw new DriveArchiveError('not_found', `Archive manifest not found: ${manifestRelPath}`);
    }
    const st = await lstat(abs);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new DriveArchiveError('unsafe_path', `Manifest is not a regular file: ${manifestRelPath}`);
    }
    const real = realpathSync(abs);
    if (!isStrictlyInside(archiveRoot, real)) {
      throw new DriveArchiveError('unsafe_path', 'Manifest resolves outside archive root.');
    }
    const raw = await readFile(real, 'utf8');
    return parseAndVerifyManifest(raw);
  }

  private async verifyManifestBlobs(
    archiveRoot: string,
    manifest: ArchiveManifest,
    copyState: CloudCopyState,
  ): Promise<LocalValidationReport> {
    const issues: LocalValidationIssue[] = [];
    const checkedBlobCache = new Map<
      string,
      { ok: boolean; actualBytes?: number; actualSha256?: string; issue?: LocalValidationIssue['kind'] }
    >();
    let checkedBytes = 0;

    for (const entry of manifest.entries) {
      let cached = checkedBlobCache.get(entry.sha256);
      if (!cached) {
        const blobAbs = path.join(archiveRoot, entry.blobRelPath);
        if (!isStrictlyInside(archiveRoot, blobAbs) || !existsSync(blobAbs)) {
          cached = { ok: false, issue: 'missing_blob' };
        } else {
          const st = await lstat(blobAbs);
          if (st.isSymbolicLink() || !st.isFile()) {
            cached = { ok: false, issue: 'not_regular_file' };
          } else {
            const realBlob = realpathSync(blobAbs);
            if (!isStrictlyInside(archiveRoot, realBlob)) {
              cached = { ok: false, issue: 'not_regular_file' };
            } else {
              const actual = await sha256File(realBlob);
              if (actual.bytes !== entry.sizeBytes) {
                cached = {
                  ok: false,
                  issue: 'size_mismatch',
                  actualBytes: actual.bytes,
                  actualSha256: actual.sha256,
                };
              } else if (!digestsEqual(actual.sha256, entry.sha256)) {
                cached = {
                  ok: false,
                  issue: 'checksum_mismatch',
                  actualBytes: actual.bytes,
                  actualSha256: actual.sha256,
                };
              } else {
                cached = { ok: true, actualBytes: actual.bytes, actualSha256: actual.sha256 };
              }
            }
          }
        }
        checkedBlobCache.set(entry.sha256, cached);
      }

      if (!cached.ok && cached.issue) {
        issues.push({
          kind: cached.issue,
          relPath: entry.relPath,
          blobRelPath: entry.blobRelPath,
          expectedSha256: entry.sha256,
          actualSha256: cached.actualSha256,
          expectedBytes: entry.sizeBytes,
          actualBytes: cached.actualBytes,
        });
      } else {
        checkedBytes += entry.sizeBytes;
      }
    }

    const cloudCopyVerified = copyState === 'cloud_verified';
    const note =
      copyState === 'cloud_verified'
        ? 'Local staged copy verified against manifest checksums; an external remote checksum receipt is also recorded.'
        : copyState === 'cloud_attested'
          ? 'Local staged copy verified against manifest checksums; cloud upload was user-attested only (no remote checksum receipt).'
          : 'Local staged copy verified on this computer only; cloud upload to Google Drive has NOT been verified.';

    return {
      archiveId: manifest.archiveId,
      valid: issues.length === 0,
      checkedAt: this.nowIso(),
      manifestSha256: manifest.manifestSha256,
      checkedFiles: manifest.entries.length,
      checkedBytes,
      copyState,
      cloudCopyVerified,
      issues,
      note,
    };
  }

  /** Verifies the manifest and every referenced blob currently present in the local Drive desktop folder. */
  async verifyLocalStage(archiveId: string): Promise<LocalValidationReport> {
    const { archiveRoot } = this.assertEnabledAndConfigured();
    if (!ARCHIVE_ID_RE.test(archiveId)) {
      throw new DriveArchiveError('invalid_config', 'Invalid archiveId.');
    }
    const index = await this.loadIndex(archiveRoot, false);
    const record = index.archives.find((r) => r.archiveId === archiveId);
    if (!record) {
      throw new DriveArchiveError('not_found', `Archive "${archiveId}" is not in the archive index.`);
    }
    const manifest = await this.readVerifiedManifest(archiveRoot, record.manifestRelPath);
    if (!digestsEqual(manifest.manifestSha256, record.manifestSha256)) {
      throw new DriveArchiveError(
        'manifest_invalid',
        `Manifest digest for "${archiveId}" does not match archive index record.`,
      );
    }
    return this.verifyManifestBlobs(archiveRoot, manifest, record.copyState);
  }

  /**
   * Records an explicit user attestation or external remote checksum receipt for an archive.
   * Rejects mismatched digests, mismatched file counts/bytes, or timestamps older than creation.
   * Never authorizes deletion (mayDeleteOriginal stays false).
   */
  async recordCloudVerification(archiveId: string, proofInput: CloudVerificationProofInput): Promise<ArchiveRecord> {
    const { archiveRoot } = this.assertEnabledAndConfigured();
    if (!ARCHIVE_ID_RE.test(archiveId)) {
      throw new DriveArchiveError('invalid_config', 'Invalid archiveId.');
    }
    const parsedProof = cloudVerificationProofSchema.safeParse(proofInput);
    if (!parsedProof.success) {
      throw new DriveArchiveError(
        'verification_rejected',
        `Invalid cloud verification proof: ${parsedProof.error.message}`,
      );
    }
    const proof = parsedProof.data;
    if (proof.method !== 'remote_checksum_receipt' && proof.remoteBlobDigestsVerified === true) {
      throw new DriveArchiveError(
        'verification_rejected',
        'remoteBlobDigestsVerified may only be true when method is remote_checksum_receipt.',
      );
    }
    if (!existsSync(archiveRoot)) {
      throw new DriveArchiveError('not_found', `Archive "${archiveId}" is not in the archive index.`);
    }

    return withArchiveRootLock(
      archiveRoot,
      async () => {
        const index = await this.loadIndex(archiveRoot, true);
        const idx = index.archives.findIndex((r) => r.archiveId === archiveId);
        if (idx === -1) {
          throw new DriveArchiveError('not_found', `Archive "${archiveId}" is not in the archive index.`);
        }
        const record = index.archives[idx]!;
        const manifest = await this.readVerifiedManifest(archiveRoot, record.manifestRelPath);

        if (
          !digestsEqual(proof.manifestSha256, manifest.manifestSha256) ||
          !digestsEqual(proof.manifestSha256, record.manifestSha256)
        ) {
          throw new DriveArchiveError(
            'verification_rejected',
            'Cloud verification manifestSha256 does not match the archived manifest.',
          );
        }
        if (proof.fileCount !== manifest.totals.fileCount || proof.totalBytes !== manifest.totals.totalBytes) {
          throw new DriveArchiveError(
            'verification_rejected',
            'Cloud verification fileCount or totalBytes does not match the archived manifest.',
          );
        }
        if (Date.parse(proof.verifiedAt) < Date.parse(manifest.createdAt)) {
          throw new DriveArchiveError(
            'verification_rejected',
            'Cloud verification timestamp cannot be earlier than the archive creation time.',
          );
        }

        const nextCopyState: CloudCopyState =
          proof.method === 'remote_checksum_receipt' && proof.remoteBlobDigestsVerified === true
            ? 'cloud_verified'
            : 'cloud_attested';

        const updatedRecord: ArchiveRecord = {
          ...record,
          copyState: nextCopyState,
          cloudProof: proof,
          mayDeleteOriginal: false,
        };
        const nextArchives = [...index.archives];
        nextArchives[idx] = updatedRecord;

        const nextIndex: ArchiveIndex = archiveIndexSchema.parse({
          schemaVersion: INDEX_SCHEMA_VERSION,
          updatedAt: this.nowIso(),
          archives: nextArchives,
        });
        await writeJsonAtomic(path.join(archiveRoot, INDEX_FILE), nextIndex);
        return { ...updatedRecord };
      },
      { timeoutMs: this.lockTimeoutMs, now: this.now, onStageHook: this.onStageHook },
    );
  }

  /** Validates archive integrity, destination safety, conflicts, and local free space before restoring. */
  async planRestore(
    archiveId: string,
    destinationDir: string,
    conflictPolicy: RestoreConflictPolicy = 'fail_on_conflict',
  ): Promise<RestorePlan> {
    const { driveRoot, archiveRoot } = this.assertEnabledAndConfigured();
    if (!ARCHIVE_ID_RE.test(archiveId)) {
      throw new DriveArchiveError('invalid_config', 'Invalid archiveId.');
    }
    if (conflictPolicy !== 'fail_on_conflict' && conflictPolicy !== 'skip_identical') {
      throw new DriveArchiveError('invalid_config', 'conflictPolicy must be fail_on_conflict or skip_identical.');
    }

    const destRoot = validateSelectedDirectory(destinationDir, 'Restore destination folder', {
      allowMissing: true,
      protectedDirs: this.config.protectedLiveDirs,
    });
    if (pathsOverlap(destRoot, driveRoot)) {
      throw new DriveArchiveError(
        'unsafe_path',
        'Restore destination cannot overlap the selected Google Drive desktop folder.',
      );
    }

    const index = await this.loadIndex(archiveRoot, false);
    const record = index.archives.find((r) => r.archiveId === archiveId);
    if (!record) {
      throw new DriveArchiveError('not_found', `Archive "${archiveId}" is not in the archive index.`);
    }
    const manifest = await this.readVerifiedManifest(archiveRoot, record.manifestRelPath);
    if (!digestsEqual(manifest.manifestSha256, record.manifestSha256)) {
      throw new DriveArchiveError(
        'manifest_invalid',
        `Manifest digest for "${archiveId}" does not match archive index record.`,
      );
    }

    const localValidation = await this.verifyManifestBlobs(archiveRoot, manifest, record.copyState);
    const conflicts: RestoreConflict[] = [];
    let filesToRestore = 0;
    let identicalFilesToSkip = 0;
    let bytesToWrite = 0;

    for (const entry of manifest.entries) {
      const relSegments = entry.relPath.split('/');
      let ancestor = destRoot;
      for (const seg of relSegments.slice(0, -1)) {
        ancestor = path.join(ancestor, seg);
        if (existsSync(ancestor)) {
          const ast = await lstat(ancestor);
          if (ast.isSymbolicLink() || !ast.isDirectory()) {
            conflicts.push({ relPath: entry.relPath, kind: 'non_file_target', expectedBytes: entry.sizeBytes });
            ancestor = '';
            break;
          }
        } else {
          break;
        }
      }
      if (ancestor === '') continue;

      const targetAbs = path.join(destRoot, ...relSegments);
      if (!isStrictlyInside(destRoot, targetAbs)) {
        throw new DriveArchiveError('unsafe_path', `Restore target escapes destination folder: ${entry.relPath}`);
      }
      if (existsSync(targetAbs)) {
        const st = await lstat(targetAbs);
        if (st.isSymbolicLink() || !st.isFile()) {
          conflicts.push({ relPath: entry.relPath, kind: 'non_file_target', expectedBytes: entry.sizeBytes });
          continue;
        }
        if (conflictPolicy === 'skip_identical') {
          const existing = await sha256File(targetAbs);
          if (existing.bytes === entry.sizeBytes && digestsEqual(existing.sha256, entry.sha256)) {
            identicalFilesToSkip += 1;
            continue;
          }
          conflicts.push({
            relPath: entry.relPath,
            kind: 'different_content',
            existingBytes: existing.bytes,
            expectedBytes: entry.sizeBytes,
          });
          continue;
        }
        conflicts.push({
          relPath: entry.relPath,
          kind: 'already_exists',
          existingBytes: st.size,
          expectedBytes: entry.sizeBytes,
        });
        continue;
      }
      filesToRestore += 1;
      bytesToWrite += entry.sizeBytes;
    }

    const spaceProbeTarget = existsSync(destRoot) ? destRoot : path.dirname(destRoot);
    const destSample = await this.statFs(spaceProbeTarget);
    const destinationSpace = assessLocalDiskSpace(
      destSample,
      bytesToWrite,
      this.config.localDiskBufferBytes,
      'restore',
    );

    const blockingReasons: string[] = [];
    const warnings: string[] = [];

    if (!localValidation.valid) {
      blockingReasons.push(
        `Archive "${archiveId}" failed local checksum validation (${localValidation.issues.length} issue(s)).`,
      );
    }
    if (conflicts.length > 0) {
      blockingReasons.push(`Restore destination has ${conflicts.length} conflicting path(s).`);
    }
    if (destinationSpace.status === 'insufficient') {
      blockingReasons.push(
        `Restore destination lacks free disk space (needs ${destinationSpace.requiredBytes} bytes, free ${destinationSpace.freeBytes}).`,
      );
    } else if (destinationSpace.status === 'low') {
      warnings.push('Restore destination free disk space is close to the safety buffer.');
    } else if (destinationSpace.status === 'unknown') {
      warnings.push('Restore destination free disk space could not be measured.');
    }

    if (record.copyState === 'local_staged') {
      warnings.push('Archive is local_staged only; restoring from the local Drive desktop folder copy.');
    }

    return {
      archiveId: manifest.archiveId,
      manifestSha256: manifest.manifestSha256,
      copyState: record.copyState,
      cloudCopyVerified: record.copyState === 'cloud_verified',
      localArchiveValid: localValidation.valid,
      localValidation,
      destinationSpace,
      totalFiles: manifest.entries.length,
      filesToRestore,
      identicalFilesToSkip,
      bytesToWrite,
      conflicts,
      canRestore: blockingReasons.length === 0,
      blockingReasons,
      warnings,
    };
  }

  /**
   * Restores an archive into a user-selected local destination with pre-restore blob verification,
   * no-clobber writes, rollback of partial newly written files on error, and post-restore
   * streaming SHA-256 read-back verification. Never deletes pre-existing user files.
   */
  async restore(request: RestoreRequest): Promise<RestoreResult> {
    const { archiveRoot } = this.assertEnabledAndConfigured();
    const conflictPolicy: RestoreConflictPolicy = request.conflictPolicy ?? 'fail_on_conflict';
    const dryRun = request.dryRun === true;

    const plan = await this.planRestore(request.archiveId, request.destinationDir, conflictPolicy);
    if (!plan.canRestore) {
      if (!plan.localArchiveValid) {
        const hasMissing = plan.localValidation.issues.some((i) => i.kind === 'missing_blob');
        throw new DriveArchiveError(hasMissing ? 'missing_blob' : 'checksum_mismatch', plan.blockingReasons.join(' '), {
          plan,
        });
      }
      if (plan.conflicts.length > 0) {
        throw new DriveArchiveError('restore_conflict', plan.blockingReasons.join(' '), { plan });
      }
      throw new DriveArchiveError('insufficient_local_space', plan.blockingReasons.join(' '), { plan });
    }

    if (dryRun) {
      return {
        archiveId: plan.archiveId,
        manifestSha256: plan.manifestSha256,
        dryRun: true,
        copyStateAtRestore: plan.copyState,
        cloudCopyVerifiedAtRestore: plan.cloudCopyVerified,
        restoredCount: 0,
        skippedIdenticalCount: plan.identicalFilesToSkip,
        verifiedCount: 0,
        verifiedBytes: 0,
        destinationSpace: plan.destinationSpace,
        plan,
      };
    }

    const index = await this.loadIndex(archiveRoot, false);
    const record = index.archives.find((r) => r.archiveId === request.archiveId)!;
    const manifest = await this.readVerifiedManifest(archiveRoot, record.manifestRelPath);
    const destRoot = validateSelectedDirectory(request.destinationDir, 'Restore destination folder', {
      allowMissing: true,
      protectedDirs: this.config.protectedLiveDirs,
    });

    await mkdir(destRoot, { recursive: true });
    const realDestRoot = realpathSync(destRoot);

    const writtenFiles: string[] = [];
    let restoredCount = 0;
    let skippedIdenticalCount = 0;

    try {
      for (const entry of manifest.entries) {
        const targetAbs = path.join(realDestRoot, ...entry.relPath.split('/'));
        if (!isStrictlyInside(realDestRoot, targetAbs)) {
          throw new DriveArchiveError('unsafe_path', `Restore path escapes destination: ${entry.relPath}`);
        }

        if (existsSync(targetAbs)) {
          const st = await lstat(targetAbs);
          if (st.isSymbolicLink() || !st.isFile()) {
            throw new DriveArchiveError('restore_conflict', `Restore target is not a regular file: ${entry.relPath}`);
          }
          if (conflictPolicy === 'skip_identical') {
            const existing = await sha256File(targetAbs);
            if (existing.bytes === entry.sizeBytes && digestsEqual(existing.sha256, entry.sha256)) {
              skippedIdenticalCount += 1;
              continue;
            }
          }
          throw new DriveArchiveError('restore_conflict', `Restore target already exists: ${entry.relPath}`);
        }

        const relSegments = entry.relPath.split('/');
        const realParent =
          relSegments.length > 1 ? await ensureSafeSubdir(realDestRoot, relSegments.slice(0, -1)) : realDestRoot;
        const safeTargetAbs = path.join(realParent, relSegments[relSegments.length - 1]!);
        if (!isStrictlyInside(realDestRoot, safeTargetAbs)) {
          throw new DriveArchiveError('unsafe_path', `Restore file resolves outside destination: ${entry.relPath}`);
        }

        const blobAbs = path.join(archiveRoot, entry.blobRelPath);
        const tmpPart = path.join(realParent, `.np-restore-${randomBytes(6).toString('hex')}.part`);
        try {
          await streamCopyWithDigest(blobAbs, tmpPart, entry.sha256, entry.sizeBytes);
          await this.onStageHook?.('before_restore_commit', { relPath: entry.relPath });
          await commitExclusiveFile(tmpPart, safeTargetAbs);
          writtenFiles.push(safeTargetAbs);
          restoredCount += 1;
        } finally {
          await rm(tmpPart, { force: true }).catch(() => undefined);
        }
      }

      // Post-restore local validation pass: re-read every entry from destination and verify SHA-256
      let verifiedCount = 0;
      let verifiedBytes = 0;
      for (const entry of manifest.entries) {
        const targetAbs = path.join(realDestRoot, ...entry.relPath.split('/'));
        const st = await stat(targetAbs);
        if (!st.isFile()) {
          throw new DriveArchiveError('checksum_mismatch', `Restored file missing or non-file: ${entry.relPath}`);
        }
        const check = await sha256File(targetAbs);
        if (check.bytes !== entry.sizeBytes || !digestsEqual(check.sha256, entry.sha256)) {
          throw new DriveArchiveError('checksum_mismatch', `Post-restore verification failed for "${entry.relPath}".`);
        }
        verifiedCount += 1;
        verifiedBytes += check.bytes;
      }

      return {
        archiveId: manifest.archiveId,
        manifestSha256: manifest.manifestSha256,
        dryRun: false,
        copyStateAtRestore: record.copyState,
        cloudCopyVerifiedAtRestore: record.copyState === 'cloud_verified',
        restoredCount,
        skippedIdenticalCount,
        verifiedCount,
        verifiedBytes,
        destinationSpace: plan.destinationSpace,
        plan,
      };
    } catch (err) {
      // Roll back ONLY files newly created by this failed restore attempt; never delete pre-existing files.
      for (const created of writtenFiles.reverse()) {
        await rm(created, { force: true }).catch(() => undefined);
      }
      throw err;
    }
  }
}

export type { PlanTier };

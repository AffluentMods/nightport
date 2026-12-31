// Deterministic canonical JSON, streaming SHA-256 hashing, strict manifest verification,
// and safe archive index schema migration with rollback support.
import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { z } from 'zod';
import { blobRelPathFor, normalizeRelPath } from './paths';
import {
  ARCHIVE_ID_RE,
  ARCHIVE_SCHEMA_VERSION,
  type ArchiveEntry,
  type ArchiveIndex,
  type ArchiveManifest,
  type ArchiveManifestBody,
  type ArchiveRecord,
  DriveArchiveError,
  INDEX_SCHEMA_VERSION,
  SHA256_RE,
  archiveIndexSchema,
  archiveManifestBodySchema,
  archiveManifestSchema,
  archiveRecordSchema,
} from './types';

/** Deterministic JSON stringification with sorted object keys for reproducible digests. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

/** Computes lowercase hex SHA-256 of a UTF-8 string. */
export function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Streams a file from disk to compute its lowercase hex SHA-256 and exact byte length. */
export function sha256File(filePath: string): Promise<{ sha256: string; bytes: number }> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    let bytes = 0;
    const stream = createReadStream(filePath);
    stream.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      bytes += buf.byteLength;
      hash.update(buf);
    });
    stream.on('error', (err) => reject(err));
    stream.on('end', () => resolve({ sha256: hash.digest('hex'), bytes }));
  });
}

/** Constant-time comparison of two 64-char hex SHA-256 digests. */
export function digestsEqual(a: string, b: string): boolean {
  if (!SHA256_RE.test(a) || !SHA256_RE.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

/** Computes deterministic totals from a sorted list of archive entries. */
export function computeTotals(entries: readonly ArchiveEntry[]): {
  fileCount: number;
  totalBytes: number;
  uniqueBlobCount: number;
  uniqueBlobBytes: number;
} {
  let totalBytes = 0;
  const uniqueBlobs = new Map<string, number>();
  for (const entry of entries) {
    totalBytes += entry.sizeBytes;
    const existing = uniqueBlobs.get(entry.sha256);
    if (existing === undefined) {
      uniqueBlobs.set(entry.sha256, entry.sizeBytes);
    } else if (existing !== entry.sizeBytes) {
      throw new DriveArchiveError(
        'manifest_invalid',
        `Conflicting byte sizes for identical SHA-256 digest ${entry.sha256}.`,
      );
    }
  }
  let uniqueBlobBytes = 0;
  for (const size of uniqueBlobs.values()) uniqueBlobBytes += size;
  return {
    fileCount: entries.length,
    totalBytes,
    uniqueBlobCount: uniqueBlobs.size,
    uniqueBlobBytes,
  };
}

/** Builds and signs a canonical v1 archive manifest with manifestSha256. */
export function buildManifest(bodyInput: ArchiveManifestBody): ArchiveManifest {
  const sortedEntries = [...bodyInput.entries]
    .map((e) => ({ ...e, relPath: normalizeRelPath(e.relPath) }))
    .sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));

  const body = archiveManifestBodySchema.parse({
    ...bodyInput,
    entries: sortedEntries,
    totals: computeTotals(sortedEntries),
  });

  verifyEntryInvariants(body.entries, body.totals);
  const manifestSha256 = sha256Text(canonicalJson(body));
  return archiveManifestSchema.parse({ ...body, manifestSha256 });
}

function verifyEntryInvariants(entries: readonly ArchiveEntry[], totals: ArchiveManifestBody['totals']): void {
  const seenPaths = new Set<string>();
  const seenFoldedPaths = new Set<string>();
  let prevPath = '';
  for (const entry of entries) {
    const normalized = normalizeRelPath(entry.relPath);
    if (normalized !== entry.relPath) {
      throw new DriveArchiveError('manifest_invalid', `Entry path is not canonically normalized: ${entry.relPath}`);
    }
    if (seenPaths.has(entry.relPath)) {
      throw new DriveArchiveError('manifest_invalid', `Duplicate entry path in manifest: ${entry.relPath}`);
    }
    const folded = entry.relPath.toLowerCase();
    if (seenFoldedPaths.has(folded)) {
      throw new DriveArchiveError(
        'manifest_invalid',
        `Case-insensitive path collision in manifest (unsafe on Windows/macOS): ${entry.relPath}`,
      );
    }
    if (prevPath && entry.relPath < prevPath) {
      throw new DriveArchiveError('manifest_invalid', 'Manifest entries are not canonically sorted.');
    }
    seenPaths.add(entry.relPath);
    seenFoldedPaths.add(folded);
    prevPath = entry.relPath;
    const expectedBlobPath = blobRelPathFor(entry.sha256);
    if (entry.blobRelPath !== expectedBlobPath) {
      throw new DriveArchiveError(
        'manifest_invalid',
        `Blob path "${entry.blobRelPath}" does not match digest for "${entry.relPath}".`,
      );
    }
  }
  const computed = computeTotals(entries);
  if (
    computed.fileCount !== totals.fileCount ||
    computed.totalBytes !== totals.totalBytes ||
    computed.uniqueBlobCount !== totals.uniqueBlobCount ||
    computed.uniqueBlobBytes !== totals.uniqueBlobBytes
  ) {
    throw new DriveArchiveError('manifest_invalid', 'Manifest totals do not match entries.');
  }
}

/** Parses raw JSON text and strictly verifies schema, invariants, and manifestSha256. */
export function parseAndVerifyManifest(rawText: string): ArchiveManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch {
    throw new DriveArchiveError('manifest_invalid', 'Manifest is not valid JSON.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new DriveArchiveError('manifest_invalid', 'Manifest root must be a JSON object.');
  }
  const version = (raw as Record<string, unknown>).schemaVersion;
  if (version !== ARCHIVE_SCHEMA_VERSION) {
    throw new DriveArchiveError(
      'manifest_invalid',
      `Unsupported manifest schemaVersion: ${String(version)} (expected ${ARCHIVE_SCHEMA_VERSION}).`,
    );
  }
  const parsed = archiveManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new DriveArchiveError('manifest_invalid', `Manifest failed schema validation: ${parsed.error.message}`);
  }
  const manifest = parsed.data;
  verifyEntryInvariants(manifest.entries, manifest.totals);

  const { manifestSha256, ...body } = manifest;
  const recomputed = sha256Text(canonicalJson(body));
  if (!digestsEqual(manifestSha256, recomputed)) {
    throw new DriveArchiveError('manifest_invalid', 'Manifest integrity checksum (manifestSha256) mismatch.');
  }
  return manifest;
}

/** Legacy v0 archive index fixture shape supported by safe migration to v1. */
const legacyV0RecordSchema = z
  .object({
    id: z.string().regex(ARCHIVE_ID_RE),
    createdAt: z.string().min(1),
    sourceLabel: z.string().trim().min(1).max(160),
    manifestFile: z.string().regex(/^manifests\/[a-z0-9][a-z0-9._-]{0,79}\.manifest\.json$/),
    manifestSha256: z.string().regex(SHA256_RE),
    fileCount: z.number().int().min(0),
    totalBytes: z.number().int().min(0),
    uniqueBlobCount: z.number().int().min(0).optional(),
    uniqueBlobBytes: z.number().int().min(0).optional(),
    verifiedLocallyAt: z.string().min(1).optional(),
  })
  .strict();

const legacyV0IndexSchema = z
  .object({
    schemaVersion: z.literal(0),
    updatedAt: z.string().min(1),
    items: z.array(legacyV0RecordSchema),
  })
  .strict();

export interface IndexMigrationResult {
  index: ArchiveIndex;
  migratedFromVersion: number | null;
}

/**
 * Parses a v1 index or safely upgrades a legacy v0 index to v1.
 * Rejects unknown future versions without losing data.
 */
export function parseOrMigrateArchiveIndex(rawText: string, nowIso: string): IndexMigrationResult {
  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch {
    throw new DriveArchiveError('migration_failed', 'Archive index is not valid JSON.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new DriveArchiveError('migration_failed', 'Archive index root must be a JSON object.');
  }
  const version = (raw as Record<string, unknown>).schemaVersion;
  if (version === INDEX_SCHEMA_VERSION) {
    const parsed = archiveIndexSchema.safeParse(raw);
    if (!parsed.success) {
      throw new DriveArchiveError('migration_failed', `Archive index v1 failed validation: ${parsed.error.message}`);
    }
    return { index: parsed.data, migratedFromVersion: null };
  }
  if (version === 0) {
    const parsedV0 = legacyV0IndexSchema.safeParse(raw);
    if (!parsedV0.success) {
      throw new DriveArchiveError(
        'migration_failed',
        `Legacy archive index v0 is malformed: ${parsedV0.error.message}`,
      );
    }
    const migratedRecords: ArchiveRecord[] = parsedV0.data.items.map((item) =>
      archiveRecordSchema.parse({
        archiveId: item.id,
        idempotencyKey: null,
        requestFingerprint: item.manifestSha256,
        createdAt: item.createdAt,
        sourceLabel: item.sourceLabel,
        manifestRelPath: item.manifestFile,
        manifestSha256: item.manifestSha256,
        totals: {
          fileCount: item.fileCount,
          totalBytes: item.totalBytes,
          uniqueBlobCount: item.uniqueBlobCount ?? item.fileCount,
          uniqueBlobBytes: item.uniqueBlobBytes ?? item.totalBytes,
        },
        // Conservative upgrade: never promote legacy records to cloud_verified.
        copyState: 'local_staged',
        localStageVerifiedAt: item.verifiedLocallyAt ?? item.createdAt,
        cloudProof: null,
        mayDeleteOriginal: false,
      }),
    );
    const index = archiveIndexSchema.parse({
      schemaVersion: INDEX_SCHEMA_VERSION,
      updatedAt: nowIso,
      archives: migratedRecords,
    });
    return { index, migratedFromVersion: 0 };
  }
  throw new DriveArchiveError(
    'migration_failed',
    `Unsupported archive index schemaVersion: ${String(version)}. Refusing to overwrite.`,
  );
}

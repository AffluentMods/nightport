// Types, constants, error taxonomy, and strict Zod schemas for the opt-in Google Drive
// cold asset archive and restore adapter. No Electron imports, no network, no account access.
import { z } from 'zod';

/** Current manifest format version. */
export const ARCHIVE_SCHEMA_VERSION = 1 as const;
/** Current archive index format version. */
export const INDEX_SCHEMA_VERSION = 1 as const;
/** Default subfolder created inside the user-selected Google Drive desktop folder. */
export const DEFAULT_ARCHIVE_SUBDIR = 'Nightport-Cold-Archive';

/** Decimal terabyte in bytes (10^12), matching Google One cloud storage plan tiers. */
export const TB_BYTES = 1_000_000_000_000;
export const TIER_20TB_BYTES = 20 * TB_BYTES;
export const TIER_5TB_BYTES = 5 * TB_BYTES;

/** Default warning headroom ratio (10% reserve before a cloud tier ceiling). */
export const DEFAULT_CLOUD_HEADROOM_RATIO = 0.1;
/** Default local filesystem safety buffer (512 MiB) for staging and restore operations. */
export const DEFAULT_LOCAL_DISK_BUFFER_BYTES = 512 * 1024 * 1024;

export const SHA256_RE = /^[a-f0-9]{64}$/;
export const ARCHIVE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/;
export const IDEMPOTENCY_KEY_RE = /^[a-zA-Z0-9._:-]{1,120}$/;
export const SAFE_SUBDIR_RE = /^[a-zA-Z0-9][a-zA-Z0-9._ -]{0,79}$/;

export const ASSET_KINDS = ['3d', 'image', 'audio', 'video', 'provenance', 'metadata', 'other'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export const PLAN_TIERS = ['20tb', '5tb', 'unknown'] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];

/**
 * Honest distinction between files written locally to a Drive desktop folder
 * and an independently verified cloud copy.
 * - local_staged: Written and verified on local disk only. Cloud upload is NOT verified.
 * - cloud_attested: User or local sync log attested upload, without remote digest proof.
 * - cloud_verified: External remote checksum receipt matched manifest digest, count, and bytes.
 */
export const CLOUD_COPY_STATES = ['local_staged', 'cloud_attested', 'cloud_verified'] as const;
export type CloudCopyState = (typeof CLOUD_COPY_STATES)[number];

export const CLOUD_VERIFICATION_METHODS = [
  'manual_drive_check',
  'drive_desktop_sync_log',
  'remote_checksum_receipt',
] as const;
export type CloudVerificationMethod = (typeof CLOUD_VERIFICATION_METHODS)[number];

export const RESTORE_CONFLICT_POLICIES = ['fail_on_conflict', 'skip_identical'] as const;
export type RestoreConflictPolicy = (typeof RESTORE_CONFLICT_POLICIES)[number];

export type DriveArchiveErrorCode =
  | 'disabled'
  | 'invalid_config'
  | 'unsafe_path'
  | 'secret_refused'
  | 'quota_exceeded'
  | 'downgrade_exceeded'
  | 'insufficient_local_space'
  | 'archive_exists'
  | 'idempotency_conflict'
  | 'busy'
  | 'manifest_invalid'
  | 'checksum_mismatch'
  | 'missing_blob'
  | 'restore_conflict'
  | 'verification_rejected'
  | 'not_found'
  | 'migration_failed'
  | 'io_error';

export class DriveArchiveError extends Error {
  readonly code: DriveArchiveErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: DriveArchiveErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'DriveArchiveError';
    this.code = code;
    this.details = details;
  }
}

const nonNegativeSafeInt = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const isoTimestampSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((value) => Number.isFinite(Date.parse(value)), 'must be a valid ISO timestamp');

export const driveArchiveConfigSchema = z
  .object({
    /** Must be explicitly opted in (literal true). Defaults to false. */
    enabled: z.boolean().default(false),
    /** User-selected Google Drive desktop folder. Never guessed automatically. */
    driveFolder: z.string().trim().min(1).nullable().default(null),
    /** Single-segment subfolder inside driveFolder owned by this adapter. */
    archiveSubdir: z
      .string()
      .trim()
      .regex(SAFE_SUBDIR_RE, 'archiveSubdir must be a single safe folder name')
      .default(DEFAULT_ARCHIVE_SUBDIR),
    /** Declared plan ceiling, or unknown when not supplied. */
    targetPlanTier: z.enum(PLAN_TIERS).default('unknown'),
    /** When true, staging blocks if projected footprint exceeds the 5 TB downgrade ceiling. */
    enforceDowngrade5TB: z.boolean().default(false),
    /** Optional user-reported cloud quota in bytes (null means actual quota is unknown). */
    userReportedCloudQuotaBytes: nonNegativeSafeInt.nullable().default(null),
    /** Optional user-reported non-Nightport cloud usage in bytes (null means unknown). */
    userReportedOtherCloudUsedBytes: nonNegativeSafeInt.nullable().default(null),
    /** Fraction of a cloud tier reserved as warning headroom (0 to 0.5). */
    cloudHeadroomRatio: z.number().finite().min(0).max(0.5).default(DEFAULT_CLOUD_HEADROOM_RATIO),
    /** Local filesystem safety buffer in bytes for staging and restore checks. */
    localDiskBufferBytes: nonNegativeSafeInt.default(DEFAULT_LOCAL_DISK_BUFFER_BYTES),
    /** Live data, vault, or backup folders that this adapter must never overlap. */
    protectedLiveDirs: z.array(z.string().trim().min(1)).default([]),
  })
  .strict();

export type DriveArchiveConfigInput = z.input<typeof driveArchiveConfigSchema>;
export type DriveArchiveConfig = z.output<typeof driveArchiveConfigSchema>;

export const cloudVerificationProofSchema = z
  .object({
    method: z.enum(CLOUD_VERIFICATION_METHODS),
    verifiedAt: isoTimestampSchema,
    manifestSha256: z.string().regex(SHA256_RE, 'manifestSha256 must be 64 lowercase hex characters'),
    fileCount: nonNegativeSafeInt,
    totalBytes: nonNegativeSafeInt,
    remoteBlobDigestsVerified: z.boolean().default(false),
    note: z.string().trim().max(300).optional(),
  })
  .strict();

export type CloudVerificationProof = z.output<typeof cloudVerificationProofSchema>;
export type CloudVerificationProofInput = z.input<typeof cloudVerificationProofSchema>;

export const localDiskSpaceSchema = z
  .object({
    freeBytes: nonNegativeSafeInt.nullable(),
    totalBytes: nonNegativeSafeInt.nullable(),
    requiredBytes: nonNegativeSafeInt,
    bufferBytes: nonNegativeSafeInt,
    status: z.enum(['ok', 'low', 'insufficient', 'unknown']),
    isLocalFilesystemOnly: z.literal(true),
    note: z.string().min(1).max(300),
  })
  .strict();

export type LocalDiskSpaceReport = z.output<typeof localDiskSpaceSchema>;

export const tier20TBReportSchema = z
  .object({
    limitBytes: z.literal(TIER_20TB_BYTES),
    warningBytes: nonNegativeSafeInt,
    archiveBytes: nonNegativeSafeInt,
    totalCloudBytes: nonNegativeSafeInt.nullable(),
    remainingArchiveOnlyBytes: z.number().int(),
    remainingTotalCloudBytes: z.number().int().nullable(),
    overByBytes: nonNegativeSafeInt,
    status: z.enum(['fits_archive_only_quota_unknown', 'fits_user_reported', 'warning_near_limit', 'exceeds_limit']),
  })
  .strict();

export type Tier20TBReport = z.output<typeof tier20TBReportSchema>;

export const downgrade5TBReportSchema = z
  .object({
    limitBytes: z.literal(TIER_5TB_BYTES),
    warningBytes: nonNegativeSafeInt,
    archiveBytes: nonNegativeSafeInt,
    totalCloudBytes: nonNegativeSafeInt.nullable(),
    remainingArchiveOnlyBytes: z.number().int(),
    remainingTotalCloudBytes: z.number().int().nullable(),
    overByBytes: nonNegativeSafeInt,
    status: z.enum([
      'archive_fits_actual_quota_unknown',
      'fits_user_reported',
      'warning_near_downgrade_limit',
      'exceeds_downgrade_limit',
    ]),
    downgradeReady: z.enum(['blocked', 'warning', 'unknown_actual_quota', 'user_reported_ok']),
  })
  .strict();

export type Downgrade5TBReport = z.output<typeof downgrade5TBReportSchema>;

export const userReportedQuotaReportSchema = z
  .object({
    limitBytes: nonNegativeSafeInt,
    warningBytes: nonNegativeSafeInt,
    archiveBytes: nonNegativeSafeInt,
    totalCloudBytes: nonNegativeSafeInt.nullable(),
    overByBytes: nonNegativeSafeInt,
    status: z.enum(['fits_archive_only_usage_unknown', 'fits_user_reported', 'warning_near_limit', 'exceeds_limit']),
  })
  .strict();

export type UserReportedQuotaReport = z.output<typeof userReportedQuotaReportSchema>;

export const spaceAssessmentSchema = z
  .object({
    checkedAt: isoTimestampSchema,
    targetPlanTier: z.enum(PLAN_TIERS),
    enforceDowngrade5TB: z.boolean(),
    cloudQuotaSource: z.enum(['unknown', 'user_reported']),
    /** Always false: this adapter never connects to a Google account or Drive API. */
    actualCloudQuotaVerified: z.literal(false),
    actualOtherCloudUsageKnown: z.boolean(),
    existingArchiveBytes: nonNegativeSafeInt,
    incomingNewBlobBytes: nonNegativeSafeInt,
    incomingLogicalBytes: nonNegativeSafeInt,
    projectedArchiveBytes: nonNegativeSafeInt,
    projectedTotalCloudBytes: nonNegativeSafeInt.nullable(),
    localStagingDisk: localDiskSpaceSchema,
    tier20TB: tier20TBReportSchema,
    downgrade5TB: downgrade5TBReportSchema,
    userReportedQuota: userReportedQuotaReportSchema.nullable(),
    canStageLocally: z.boolean(),
    blockingReasons: z.array(z.string().min(1)),
    warnings: z.array(z.string().min(1)),
  })
  .strict();

export type SpaceAssessment = z.output<typeof spaceAssessmentSchema>;

export const archiveEntrySchema = z
  .object({
    relPath: z.string().min(1).max(400),
    sizeBytes: nonNegativeSafeInt,
    sha256: z.string().regex(SHA256_RE),
    mtimeMs: nonNegativeSafeInt,
    assetKind: z.enum(ASSET_KINDS),
    blobRelPath: z.string().regex(/^blobs\/[a-f0-9]{2}\/[a-f0-9]{64}$/),
  })
  .strict();

export type ArchiveEntry = z.output<typeof archiveEntrySchema>;

export const archiveTotalsSchema = z
  .object({
    fileCount: nonNegativeSafeInt,
    totalBytes: nonNegativeSafeInt,
    uniqueBlobCount: nonNegativeSafeInt,
    uniqueBlobBytes: nonNegativeSafeInt,
  })
  .strict();

export type ArchiveTotals = z.output<typeof archiveTotalsSchema>;

export const archiveManifestBodySchema = z
  .object({
    schemaVersion: z.literal(ARCHIVE_SCHEMA_VERSION),
    archiveId: z.string().regex(ARCHIVE_ID_RE),
    idempotencyKey: z.string().regex(IDEMPOTENCY_KEY_RE).nullable(),
    createdAt: isoTimestampSchema,
    /** Safe human label only; never raw OS absolute paths or user credentials. */
    sourceLabel: z.string().trim().min(1).max(160),
    /** SHA-256 fingerprint of the archived entry set, avoiding raw host paths. */
    sourceFingerprint: z.string().regex(SHA256_RE),
    totals: archiveTotalsSchema,
    entries: z.array(archiveEntrySchema),
    spaceCheckAtStage: spaceAssessmentSchema,
  })
  .strict();

export type ArchiveManifestBody = z.output<typeof archiveManifestBodySchema>;

export const archiveManifestSchema = archiveManifestBodySchema
  .extend({
    manifestSha256: z.string().regex(SHA256_RE),
  })
  .strict();

export type ArchiveManifest = z.output<typeof archiveManifestSchema>;

export const archiveRecordSchema = z
  .object({
    archiveId: z.string().regex(ARCHIVE_ID_RE),
    idempotencyKey: z.string().regex(IDEMPOTENCY_KEY_RE).nullable(),
    requestFingerprint: z.string().regex(SHA256_RE),
    createdAt: isoTimestampSchema,
    sourceLabel: z.string().trim().min(1).max(160),
    manifestRelPath: z.string().regex(/^manifests\/[a-z0-9][a-z0-9._-]{0,79}\.manifest\.json$/),
    manifestSha256: z.string().regex(SHA256_RE),
    totals: archiveTotalsSchema,
    copyState: z.enum(CLOUD_COPY_STATES),
    localStageVerifiedAt: isoTimestampSchema,
    cloudProof: cloudVerificationProofSchema.nullable(),
    /** Hard invariant: this adapter never authorizes or performs source deletion. */
    mayDeleteOriginal: z.literal(false),
  })
  .strict();

export type ArchiveRecord = z.output<typeof archiveRecordSchema>;

export const archiveIndexSchema = z
  .object({
    schemaVersion: z.literal(INDEX_SCHEMA_VERSION),
    updatedAt: isoTimestampSchema,
    archives: z.array(archiveRecordSchema),
  })
  .strict();

export type ArchiveIndex = z.output<typeof archiveIndexSchema>;

export const archiveRootMarkerSchema = z
  .object({
    format: z.literal('nightport-drive-cold-archive'),
    schemaVersion: z.literal(ARCHIVE_SCHEMA_VERSION),
    createdAt: isoTimestampSchema,
    accountAccess: z.literal(false),
    deletionSupported: z.literal(false),
  })
  .strict();

export type ArchiveRootMarker = z.output<typeof archiveRootMarkerSchema>;

export interface StatFsSample {
  freeBytes: number;
  totalBytes?: number | null;
}

export type StatFsProbe = (dir: string) => Promise<StatFsSample | null>;

export type ArchiveStageHookPhase =
  | 'after_lock_temp_before_link'
  | 'before_blob_commit'
  | 'after_blobs_before_manifest'
  | 'after_manifest_before_index'
  | 'after_index_before_return'
  | 'before_restore_commit';

export type ArchiveStageHook = (phase: ArchiveStageHookPhase, detail: Record<string, unknown>) => Promise<void> | void;

export interface DriveArchiveDeps {
  now?: () => number;
  statFs?: StatFsProbe;
  onStageHook?: ArchiveStageHook;
  /** Maximum milliseconds to wait for an exclusive per-archive-root write lock before throwing 'busy'. */
  lockTimeoutMs?: number;
}

export interface ArchiveRequest {
  archiveId: string;
  sourceDir: string;
  sourceLabel: string;
  idempotencyKey?: string | null;
  /** Override plan/quota assessment values for this specific run if needed. */
  quotaOverride?: {
    targetPlanTier?: PlanTier;
    enforceDowngrade5TB?: boolean;
    userReportedCloudQuotaBytes?: number | null;
    userReportedOtherCloudUsedBytes?: number | null;
  };
}

export interface ArchiveResult {
  archiveId: string;
  idempotencyKey: string | null;
  repeated: boolean;
  copyState: CloudCopyState;
  /** Always false immediately after local staging; true only after remote checksum receipt. */
  cloudCopyVerified: boolean;
  /** Always false: no deletion is ever performed or authorized by this adapter. */
  mayDeleteOriginal: false;
  manifestRelPath: string;
  manifestSha256: string;
  totals: ArchiveTotals;
  newlyStagedBlobCount: number;
  reusedBlobCount: number;
  spaceAssessment: SpaceAssessment;
  localValidation: LocalValidationReport;
  manifest: ArchiveManifest;
}

export interface LocalValidationIssue {
  kind: 'missing_blob' | 'not_regular_file' | 'size_mismatch' | 'checksum_mismatch';
  relPath: string;
  blobRelPath: string;
  expectedSha256: string;
  actualSha256?: string;
  expectedBytes: number;
  actualBytes?: number;
}

export interface LocalValidationReport {
  archiveId: string;
  valid: boolean;
  checkedAt: string;
  manifestSha256: string;
  checkedFiles: number;
  checkedBytes: number;
  copyState: CloudCopyState;
  cloudCopyVerified: boolean;
  issues: LocalValidationIssue[];
  /** Explicit reminder that local disk validation does not confirm cloud upload. */
  note: string;
}

export interface RestoreConflict {
  relPath: string;
  kind: 'already_exists' | 'different_content' | 'non_file_target';
  existingBytes?: number;
  expectedBytes: number;
}

export interface RestorePlan {
  archiveId: string;
  manifestSha256: string;
  copyState: CloudCopyState;
  cloudCopyVerified: boolean;
  localArchiveValid: boolean;
  localValidation: LocalValidationReport;
  destinationSpace: LocalDiskSpaceReport;
  totalFiles: number;
  filesToRestore: number;
  identicalFilesToSkip: number;
  bytesToWrite: number;
  conflicts: RestoreConflict[];
  canRestore: boolean;
  blockingReasons: string[];
  warnings: string[];
}

export interface RestoreRequest {
  archiveId: string;
  destinationDir: string;
  conflictPolicy?: RestoreConflictPolicy;
  dryRun?: boolean;
}

export interface RestoreResult {
  archiveId: string;
  manifestSha256: string;
  dryRun: boolean;
  copyStateAtRestore: CloudCopyState;
  cloudCopyVerifiedAtRestore: boolean;
  restoredCount: number;
  skippedIdenticalCount: number;
  verifiedCount: number;
  verifiedBytes: number;
  destinationSpace: LocalDiskSpaceReport;
  plan: RestorePlan;
}

export interface AdapterStatus {
  enabled: boolean;
  configured: boolean;
  driveFolderConfigured: boolean;
  archiveSubdir: string;
  accountAccess: false;
  deletionSupported: false;
  actualCloudQuotaKnown: false;
  targetPlanTier: PlanTier;
  enforceDowngrade5TB: boolean;
  archiveCount: number;
  existingBlobBytes: number;
  stateCounts: Record<CloudCopyState, number>;
}

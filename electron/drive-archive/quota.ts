// Space and downgrade policy checks for 20 TB and 5 TB Google One tiers, with local
// filesystem free space and unknown actual cloud quota explicitly distinguished.
import { statfs } from 'node:fs/promises';
import {
  DEFAULT_CLOUD_HEADROOM_RATIO,
  DEFAULT_LOCAL_DISK_BUFFER_BYTES,
  DriveArchiveError,
  type Downgrade5TBReport,
  type LocalDiskSpaceReport,
  type PlanTier,
  type SpaceAssessment,
  type StatFsProbe,
  type StatFsSample,
  TIER_20TB_BYTES,
  TIER_5TB_BYTES,
  type Tier20TBReport,
  type UserReportedQuotaReport,
} from './types';

function assertNonNegativeSafeInt(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
    throw new DriveArchiveError('invalid_config', `${name} must be a non-negative safe integer.`);
  }
  return value;
}

function assertNullableNonNegativeSafeInt(value: unknown, name: string): number | null {
  if (value === null || value === undefined) return null;
  return assertNonNegativeSafeInt(value, name);
}

function assertHeadroomRatio(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 0.5) {
    throw new DriveArchiveError('invalid_config', 'cloudHeadroomRatio must be a finite number between 0 and 0.5.');
  }
  return value;
}

function assertSafeSum(a: number, b: number, name: string): number {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) {
    throw new DriveArchiveError('invalid_config', `${name} exceeds safe integer byte precision.`);
  }
  return sum;
}

/** Default local disk free-space probe using Node fs.statfs (local filesystem only, never cloud quota). */
export const defaultStatFsProbe: StatFsProbe = async (dir: string): Promise<StatFsSample | null> => {
  try {
    const info = await statfs(dir);
    const bsize = Number(info.bsize);
    const bavail = Number(info.bavail);
    const blocks = Number(info.blocks);
    if (!Number.isFinite(bsize) || bsize <= 0 || !Number.isFinite(bavail) || bavail < 0) {
      return null;
    }
    const freeBytes = Math.min(Number.MAX_SAFE_INTEGER, Math.floor(bavail * bsize));
    const totalBytes =
      Number.isFinite(blocks) && blocks >= 0 ? Math.min(Number.MAX_SAFE_INTEGER, Math.floor(blocks * bsize)) : null;
    return { freeBytes, totalBytes };
  } catch {
    return null;
  }
};

export interface ArchiveSpaceInput {
  checkedAt: string;
  existingArchiveBytes: number;
  incomingNewBlobBytes: number;
  incomingLogicalBytes: number;
  localDriveSample: StatFsSample | null;
  localDiskBufferBytes?: number;
  targetPlanTier?: PlanTier;
  enforceDowngrade5TB?: boolean;
  userReportedCloudQuotaBytes?: number | null;
  userReportedOtherCloudUsedBytes?: number | null;
  cloudHeadroomRatio?: number;
}

/** Evaluates local filesystem free space for staging or restoring. */
export function assessLocalDiskSpace(
  sample: StatFsSample | null,
  bytesToWrite: number,
  bufferBytes: number,
  context: 'staging' | 'restore',
): LocalDiskSpaceReport {
  const writeBytes = assertNonNegativeSafeInt(bytesToWrite, 'bytesToWrite');
  const bufBytes = assertNonNegativeSafeInt(bufferBytes, 'bufferBytes');
  const requiredBytes = assertSafeSum(writeBytes, bufBytes, 'requiredBytes');

  if (sample === null) {
    return {
      freeBytes: null,
      totalBytes: null,
      requiredBytes,
      bufferBytes: bufBytes,
      status: 'unknown',
      isLocalFilesystemOnly: true,
      note:
        context === 'staging'
          ? 'Local staging disk free space could not be measured; actual Google Drive cloud quota is also unknown.'
          : 'Local restore destination free space could not be measured.',
    };
  }

  const freeBytes = assertNonNegativeSafeInt(sample.freeBytes, 'localFreeBytes');
  const totalBytes = assertNullableNonNegativeSafeInt(sample.totalBytes ?? null, 'localTotalBytes');

  let status: LocalDiskSpaceReport['status'];
  if (freeBytes < requiredBytes) {
    status = 'insufficient';
  } else if (freeBytes < requiredBytes + bufBytes) {
    status = 'low';
  } else {
    status = 'ok';
  }

  const note =
    context === 'staging'
      ? 'Local volume free space covers staging only; it does not prove Google Drive cloud quota.'
      : 'Local restore destination free space measured on the target volume.';

  return {
    freeBytes,
    totalBytes,
    requiredBytes,
    bufferBytes: bufBytes,
    status,
    isLocalFilesystemOnly: true,
    note,
  };
}

/**
 * Assesses local staging space, 20 TB tier fit, 5 TB downgrade readiness, and any
 * user-reported quota while always distinguishing unknown actual cloud quota from verified usage.
 */
export function assessArchiveSpace(input: ArchiveSpaceInput): SpaceAssessment {
  const existingArchiveBytes = assertNonNegativeSafeInt(input.existingArchiveBytes, 'existingArchiveBytes');
  const incomingNewBlobBytes = assertNonNegativeSafeInt(input.incomingNewBlobBytes, 'incomingNewBlobBytes');
  const incomingLogicalBytes = assertNonNegativeSafeInt(input.incomingLogicalBytes, 'incomingLogicalBytes');
  const localDiskBufferBytes = assertNonNegativeSafeInt(
    input.localDiskBufferBytes ?? DEFAULT_LOCAL_DISK_BUFFER_BYTES,
    'localDiskBufferBytes',
  );
  const headroomRatio = assertHeadroomRatio(input.cloudHeadroomRatio ?? DEFAULT_CLOUD_HEADROOM_RATIO);
  const targetPlanTier: PlanTier = input.targetPlanTier ?? 'unknown';
  if (targetPlanTier !== '20tb' && targetPlanTier !== '5tb' && targetPlanTier !== 'unknown') {
    throw new DriveArchiveError('invalid_config', 'targetPlanTier must be 20tb, 5tb, or unknown.');
  }
  const enforceDowngrade5TB = input.enforceDowngrade5TB ?? false;
  if (typeof enforceDowngrade5TB !== 'boolean') {
    throw new DriveArchiveError('invalid_config', 'enforceDowngrade5TB must be a boolean.');
  }

  const userReportedCloudQuotaBytes = assertNullableNonNegativeSafeInt(
    input.userReportedCloudQuotaBytes ?? null,
    'userReportedCloudQuotaBytes',
  );
  const userReportedOtherCloudUsedBytes = assertNullableNonNegativeSafeInt(
    input.userReportedOtherCloudUsedBytes ?? null,
    'userReportedOtherCloudUsedBytes',
  );

  const projectedArchiveBytes = assertSafeSum(existingArchiveBytes, incomingNewBlobBytes, 'projectedArchiveBytes');
  const actualOtherCloudUsageKnown = userReportedOtherCloudUsedBytes !== null;
  const projectedTotalCloudBytes =
    userReportedOtherCloudUsedBytes !== null
      ? assertSafeSum(userReportedOtherCloudUsedBytes, projectedArchiveBytes, 'projectedTotalCloudBytes')
      : null;

  const cloudQuotaSource: 'unknown' | 'user_reported' =
    userReportedCloudQuotaBytes !== null || userReportedOtherCloudUsedBytes !== null ? 'user_reported' : 'unknown';

  const localStagingDisk = assessLocalDiskSpace(
    input.localDriveSample,
    incomingNewBlobBytes,
    localDiskBufferBytes,
    'staging',
  );

  // 20 TB tier evaluation
  const warning20TB = Math.floor(TIER_20TB_BYTES * (1 - headroomRatio));
  const measuredFor20TB = projectedTotalCloudBytes ?? projectedArchiveBytes;
  const over20TB = Math.max(0, measuredFor20TB - TIER_20TB_BYTES);
  let status20TB: Tier20TBReport['status'];
  if (measuredFor20TB > TIER_20TB_BYTES) {
    status20TB = 'exceeds_limit';
  } else if (measuredFor20TB > warning20TB) {
    status20TB = 'warning_near_limit';
  } else if (actualOtherCloudUsageKnown) {
    status20TB = 'fits_user_reported';
  } else {
    status20TB = 'fits_archive_only_quota_unknown';
  }
  const tier20TB: Tier20TBReport = {
    limitBytes: TIER_20TB_BYTES,
    warningBytes: warning20TB,
    archiveBytes: projectedArchiveBytes,
    totalCloudBytes: projectedTotalCloudBytes,
    remainingArchiveOnlyBytes: TIER_20TB_BYTES - projectedArchiveBytes,
    remainingTotalCloudBytes: projectedTotalCloudBytes !== null ? TIER_20TB_BYTES - projectedTotalCloudBytes : null,
    overByBytes: over20TB,
    status: status20TB,
  };

  // 5 TB downgrade readiness evaluation
  const warning5TB = Math.floor(TIER_5TB_BYTES * (1 - headroomRatio));
  const measuredFor5TB = projectedTotalCloudBytes ?? projectedArchiveBytes;
  const over5TB = Math.max(0, measuredFor5TB - TIER_5TB_BYTES);
  let status5TB: Downgrade5TBReport['status'];
  let downgradeReady: Downgrade5TBReport['downgradeReady'];
  if (measuredFor5TB > TIER_5TB_BYTES) {
    status5TB = 'exceeds_downgrade_limit';
    downgradeReady = 'blocked';
  } else if (measuredFor5TB > warning5TB) {
    status5TB = 'warning_near_downgrade_limit';
    downgradeReady = 'warning';
  } else if (actualOtherCloudUsageKnown) {
    status5TB = 'fits_user_reported';
    downgradeReady = 'user_reported_ok';
  } else {
    status5TB = 'archive_fits_actual_quota_unknown';
    downgradeReady = 'unknown_actual_quota';
  }
  const downgrade5TB: Downgrade5TBReport = {
    limitBytes: TIER_5TB_BYTES,
    warningBytes: warning5TB,
    archiveBytes: projectedArchiveBytes,
    totalCloudBytes: projectedTotalCloudBytes,
    remainingArchiveOnlyBytes: TIER_5TB_BYTES - projectedArchiveBytes,
    remainingTotalCloudBytes: projectedTotalCloudBytes !== null ? TIER_5TB_BYTES - projectedTotalCloudBytes : null,
    overByBytes: over5TB,
    status: status5TB,
    downgradeReady,
  };

  // Optional custom user-reported quota cap
  let userReportedQuota: UserReportedQuotaReport | null = null;
  if (userReportedCloudQuotaBytes !== null) {
    const warningCustom = Math.floor(userReportedCloudQuotaBytes * (1 - headroomRatio));
    const measuredCustom = projectedTotalCloudBytes ?? projectedArchiveBytes;
    const overCustom = Math.max(0, measuredCustom - userReportedCloudQuotaBytes);
    let customStatus: UserReportedQuotaReport['status'];
    if (measuredCustom > userReportedCloudQuotaBytes) {
      customStatus = 'exceeds_limit';
    } else if (measuredCustom > warningCustom) {
      customStatus = 'warning_near_limit';
    } else if (actualOtherCloudUsageKnown) {
      customStatus = 'fits_user_reported';
    } else {
      customStatus = 'fits_archive_only_usage_unknown';
    }
    userReportedQuota = {
      limitBytes: userReportedCloudQuotaBytes,
      warningBytes: warningCustom,
      archiveBytes: projectedArchiveBytes,
      totalCloudBytes: projectedTotalCloudBytes,
      overByBytes: overCustom,
      status: customStatus,
    };
  }

  const blockingReasons: string[] = [];
  const warnings: string[] = [];

  if (localStagingDisk.status === 'insufficient') {
    blockingReasons.push(
      `Local Drive folder volume lacks space to stage ${incomingNewBlobBytes} new bytes plus ${localDiskBufferBytes} buffer bytes (free: ${localStagingDisk.freeBytes}).`,
    );
  } else if (localStagingDisk.status === 'low') {
    warnings.push('Local Drive folder volume is close to its safety buffer.');
  } else if (localStagingDisk.status === 'unknown') {
    warnings.push('Local Drive folder volume free space could not be read; staging space is unverified.');
  }

  if (tier20TB.status === 'exceeds_limit') {
    blockingReasons.push(`Projected footprint exceeds the 20 TB ceiling by ${tier20TB.overByBytes} bytes.`);
  } else if (tier20TB.status === 'warning_near_limit') {
    warnings.push('Projected footprint is within the 20 TB warning headroom threshold.');
  }

  if (downgrade5TB.status === 'exceeds_downgrade_limit') {
    const msg = `Projected footprint exceeds the 5 TB downgrade ceiling by ${downgrade5TB.overByBytes} bytes.`;
    if (enforceDowngrade5TB || targetPlanTier === '5tb') {
      blockingReasons.push(msg);
    } else {
      warnings.push(`${msg} Downgrading from 20 TB to 5 TB would exceed quota.`);
    }
  } else if (downgrade5TB.status === 'warning_near_downgrade_limit') {
    warnings.push('Projected footprint is near the 5 TB downgrade ceiling.');
  }

  if (userReportedQuota && userReportedQuota.status === 'exceeds_limit') {
    blockingReasons.push(
      `Projected footprint exceeds user-reported cloud quota (${userReportedQuota.limitBytes} bytes) by ${userReportedQuota.overByBytes} bytes.`,
    );
  } else if (userReportedQuota && userReportedQuota.status === 'warning_near_limit') {
    warnings.push('Projected footprint is near the user-reported cloud quota ceiling.');
  }

  // Always disclose that actual cloud quota is not verified by API because account access is disabled.
  if (cloudQuotaSource === 'unknown') {
    warnings.push(
      'Actual Google Drive cloud quota and non-Nightport cloud usage are unknown (account access is disabled).',
    );
  } else if (!actualOtherCloudUsageKnown) {
    warnings.push(
      'Non-Nightport Google Drive usage is unknown; tier checks reflect Nightport archive bytes only and are not verified against a Google account.',
    );
  } else {
    warnings.push(
      'Cloud usage numbers are user-reported only and have not been verified against Google Drive servers.',
    );
  }

  return {
    checkedAt: input.checkedAt,
    targetPlanTier,
    enforceDowngrade5TB,
    cloudQuotaSource,
    actualCloudQuotaVerified: false,
    actualOtherCloudUsageKnown,
    existingArchiveBytes,
    incomingNewBlobBytes,
    incomingLogicalBytes,
    projectedArchiveBytes,
    projectedTotalCloudBytes,
    localStagingDisk,
    tier20TB,
    downgrade5TB,
    userReportedQuota,
    canStageLocally: blockingReasons.length === 0,
    blockingReasons,
    warnings,
  };
}

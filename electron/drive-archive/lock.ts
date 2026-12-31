// Per-archive-root serialization with crash-safe dead-lock recovery.
//
// Design:
// 1. Process-wide FIFO async queue keyed by canonical archive root path serializes
//    concurrent calls across one or multiple adapter instances in the same process.
// 2. Exclusive on-disk lockfile (.archive.lock) serializes across separate OS processes.
//    Lock creation writes the full JSON payload to a temp file and commits via atomic
//    hard link (O_CREAT|O_EXCL semantics), preventing partial/empty .archive.lock files
//    on NTFS, APFS, and ext4.
// 3. Safe abandoned-lock recovery: ONLY a lock carrying our exact format marker, matching
//    this machine's privacy-safe hostHash, and a local PID provably dead (ESRCH) is
//    reclaimed, coordinated through an atomic reclaim gate (.archive.lock.reclaim-gate)
//    so racing peers never unlink a newly acquired live lock.
// 4. Live locks, foreign-host locks, and unverifiable/corrupt/empty locks are NEVER
//    deleted automatically (not even based on age); they fail explicitly with 'busy'.
import { createHash, randomBytes } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { copyFile, link, mkdir, open, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { foldPath, resolveRealOrAncestor } from './paths';
import { type ArchiveStageHook, DriveArchiveError } from './types';

export const ARCHIVE_LOCK_FILE = '.archive.lock';
export const ARCHIVE_LOCK_RECLAIM_GATE = '.archive.lock.reclaim-gate';
export const DEFAULT_LOCK_TIMEOUT_MS = 15_000;

const LOCK_FORMAT = 'nightport-drive-archive-lock';
const RECLAIM_GATE_FORMAT = 'nightport-drive-archive-lock-reclaim';
const LOCK_VERSION = 1;
const INIT_TMP_RE = /^\.archive\.lock\.init-[a-f0-9]+\.tmp$/;
const GATE_TMP_RE = /^\.archive\.lock\.gate-[a-f0-9]+\.tmp$/;

export type LockContentionReason =
  | 'active_owner'
  | 'foreign_host'
  | 'unverifiable_lock'
  | 'reclaim_in_progress'
  | 'abandoned_reclaim_gate';

interface LockRecord {
  format: typeof LOCK_FORMAT;
  version: typeof LOCK_VERSION;
  hostHash: string;
  pid: number;
  token: string;
  acquiredAt: string;
}

interface ReclaimGateRecord {
  format: typeof RECLAIM_GATE_FORMAT;
  version: typeof LOCK_VERSION;
  hostHash: string;
  pid: number;
  token: string;
  targetToken: string;
  acquiredAt: string;
}

/** Process-wide FIFO tail promise keyed by canonical archive root path. */
const inProcessTails = new Map<string, Promise<void>>();

/** Privacy-safe hash identifying this local OS host without writing a raw hostname to Drive. */
export function localHostHash(): string {
  return createHash('sha256').update(`${os.hostname()}\0${os.platform()}\0${os.arch()}`, 'utf8').digest('hex');
}

function canonicalLockKey(archiveRoot: string): string {
  return foldPath(resolveRealOrAncestor(archiveRoot)).replace(/[\\/]+$/, '');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Checks whether a local PID is provably dead on this host.
 * Only ESRCH proves the process is gone; EPERM or success means alive.
 */
export function checkLocalPidState(pid: number): 'alive' | 'dead' | 'invalid' {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) {
    return 'invalid';
  }
  try {
    process.kill(pid, 0);
    return 'alive';
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') return 'dead';
    if (code === 'EPERM') return 'alive';
    return 'invalid';
  }
}

function parseLockRecord(raw: string): LockRecord | null {
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    if (v.format !== LOCK_FORMAT || v.version !== LOCK_VERSION) return null;
    if (typeof v.hostHash !== 'string' || !/^[a-f0-9]{64}$/.test(v.hostHash)) return null;
    if (typeof v.pid !== 'number' || !Number.isInteger(v.pid) || v.pid <= 0) return null;
    if (typeof v.token !== 'string' || !/^[a-f0-9]{16,64}$/.test(v.token)) return null;
    if (typeof v.acquiredAt !== 'string' || !Number.isFinite(Date.parse(v.acquiredAt))) return null;
    return {
      format: LOCK_FORMAT,
      version: LOCK_VERSION,
      hostHash: v.hostHash,
      pid: v.pid,
      token: v.token,
      acquiredAt: v.acquiredAt,
    };
  } catch {
    return null;
  }
}

function parseReclaimGateRecord(raw: string): ReclaimGateRecord | null {
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    if (v.format !== RECLAIM_GATE_FORMAT || v.version !== LOCK_VERSION) return null;
    if (typeof v.hostHash !== 'string' || !/^[a-f0-9]{64}$/.test(v.hostHash)) return null;
    if (typeof v.pid !== 'number' || !Number.isInteger(v.pid) || v.pid <= 0) return null;
    if (typeof v.token !== 'string' || !/^[a-f0-9]{16,64}$/.test(v.token)) return null;
    if (typeof v.targetToken !== 'string' || !/^[a-f0-9]{16,64}$/.test(v.targetToken)) return null;
    if (typeof v.acquiredAt !== 'string' || !Number.isFinite(Date.parse(v.acquiredAt))) return null;
    return {
      format: RECLAIM_GATE_FORMAT,
      version: LOCK_VERSION,
      hostHash: v.hostHash,
      pid: v.pid,
      token: v.token,
      targetToken: v.targetToken,
      acquiredAt: v.acquiredAt,
    };
  } catch {
    return null;
  }
}

/**
 * Atomically publishes a complete lock file: writes full payload to tmp, syncs/closes,
 * then links into targetPath (EEXIST if already present). Falls back to COPYFILE_EXCL
 * only on filesystems where hard links are unsupported.
 */
async function createExclusiveCompleteFile(
  tmpPath: string,
  targetPath: string,
  payload: string,
  beforeLinkHook?: () => Promise<void> | void,
): Promise<'created' | 'exists'> {
  const handle = await open(tmpPath, 'wx');
  try {
    await handle.writeFile(payload, 'utf8');
    await handle.sync().catch(() => undefined);
  } finally {
    await handle.close();
  }

  try {
    if (beforeLinkHook) {
      await beforeLinkHook();
    }
    try {
      await link(tmpPath, targetPath);
      return 'created';
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EEXIST') return 'exists';
      if (code === 'EPERM' || code === 'EXDEV' || code === 'ENOTSUP' || code === 'EOPNOTSUPP') {
        try {
          await copyFile(tmpPath, targetPath, constants.COPYFILE_EXCL);
          return 'created';
        } catch (copyErr) {
          if ((copyErr as NodeJS.ErrnoException).code === 'EEXIST') return 'exists';
          throw copyErr;
        }
      }
      throw err;
    }
  } finally {
    await rm(tmpPath, { force: true }).catch(() => undefined);
  }
}

type InspectResult =
  | { kind: 'gone' }
  | { kind: 'dead_local'; record: LockRecord }
  | { kind: 'busy'; reason: LockContentionReason; detail: string; pid?: number };

async function inspectExistingLock(lockPath: string, hostHash: string): Promise<InspectResult> {
  let raw: string;
  try {
    raw = await readFile(lockPath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'gone' };
    return {
      kind: 'busy',
      reason: 'unverifiable_lock',
      detail: 'Existing .archive.lock could not be read and will not be deleted automatically.',
    };
  }

  const parsed = parseLockRecord(raw);
  if (!parsed) {
    return {
      kind: 'busy',
      reason: 'unverifiable_lock',
      detail:
        'Existing .archive.lock has an unrecognized, empty, or corrupt owner record and will not be removed automatically. Verify no other process is writing before clearing it manually.',
    };
  }

  if (parsed.hostHash !== hostHash) {
    return {
      kind: 'busy',
      reason: 'foreign_host',
      detail:
        'Existing .archive.lock was created by another computer and will not be removed automatically. Verify the other computer has finished syncing before clearing it manually.',
    };
  }

  if (parsed.pid === process.pid) {
    return {
      kind: 'busy',
      reason: 'active_owner',
      pid: parsed.pid,
      detail: `Archive lock is currently held by this process (PID ${parsed.pid}).`,
    };
  }

  const pidState = checkLocalPidState(parsed.pid);
  if (pidState === 'dead') {
    return { kind: 'dead_local', record: parsed };
  }

  return {
    kind: 'busy',
    reason: 'active_owner',
    pid: parsed.pid,
    detail: `Archive folder is busy with an active local process (PID ${parsed.pid}).`,
  };
}

type ReclaimResult =
  | { status: 'acquired' }
  | { status: 'reclaimed' }
  | { status: 'retry'; reason: LockContentionReason; detail: string; pid?: number }
  | { status: 'fail_closed'; reason: LockContentionReason; detail: string; pid?: number };

/**
 * Coordinates safe dead-lock reclamation via an atomic reclaim gate so concurrent restarting
 * processes cannot race and unlink a newly acquired live lock.
 * Never unlinks an existing .archive.lock.reclaim-gate created by another process; an
 * abandoned reclaim gate fails closed to eliminate second-level check-then-unlink races.
 */
async function tryReclaimDeadLocalLock(
  archiveRoot: string,
  lockPath: string,
  deadRecord: LockRecord,
  hostHash: string,
  now: () => number,
  myToken: string,
  myPayload: string,
  beforeLinkHook?: () => Promise<void> | void,
): Promise<ReclaimResult> {
  const gatePath = path.join(archiveRoot, ARCHIVE_LOCK_RECLAIM_GATE);
  const gateToken = randomBytes(12).toString('hex');
  const gateTmp = path.join(archiveRoot, `.archive.lock.gate-${gateToken}.tmp`);
  const gateRecord: ReclaimGateRecord = {
    format: RECLAIM_GATE_FORMAT,
    version: LOCK_VERSION,
    hostHash,
    pid: process.pid,
    token: gateToken,
    targetToken: deadRecord.token,
    acquiredAt: new Date(now()).toISOString(),
  };

  const created = await createExclusiveCompleteFile(gateTmp, gatePath, `${JSON.stringify(gateRecord)}\n`);
  if (created !== 'created') {
    let existingRaw: string;
    try {
      existingRaw = await readFile(gatePath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return {
          status: 'retry',
          reason: 'reclaim_in_progress',
          detail: 'Another process just finished recovering an abandoned archive lock.',
        };
      }
      return {
        status: 'fail_closed',
        reason: 'unverifiable_lock',
        detail:
          'Existing .archive.lock.reclaim-gate could not be read and will not be removed automatically. Confirm all writers are stopped before clearing it manually.',
      };
    }

    const existingGate = parseReclaimGateRecord(existingRaw);
    if (!existingGate) {
      return {
        status: 'fail_closed',
        reason: 'unverifiable_lock',
        detail:
          'Existing .archive.lock.reclaim-gate has an unrecognized or corrupt owner record and will not be removed automatically. Confirm all writers are stopped before clearing it manually.',
      };
    }
    if (existingGate.hostHash !== hostHash) {
      return {
        status: 'fail_closed',
        reason: 'foreign_host',
        detail:
          'Existing .archive.lock.reclaim-gate was created by another computer and will not be removed automatically. Confirm the other computer has finished syncing before clearing it manually.',
      };
    }
    if (existingGate.pid !== process.pid && checkLocalPidState(existingGate.pid) === 'dead') {
      return {
        status: 'fail_closed',
        reason: 'abandoned_reclaim_gate',
        pid: existingGate.pid,
        detail: `An earlier lock recovery process (PID ${existingGate.pid}) exited while holding .archive.lock.reclaim-gate. Failing closed to prevent concurrent writers. Confirm all archive writers are stopped, then remove .archive.lock.reclaim-gate manually before retrying.`,
      };
    }
    return {
      status: 'retry',
      reason: 'reclaim_in_progress',
      pid: existingGate.pid,
      detail: `Another local process (PID ${existingGate.pid}) is currently recovering an abandoned archive lock.`,
    };
  }

  try {
    // Re-read .archive.lock WHILE holding the exclusive reclaim gate to prevent TOCTOU unlink.
    const rechecked = await inspectExistingLock(lockPath, hostHash);
    if (rechecked.kind === 'dead_local' && rechecked.record.token === deadRecord.token) {
      await rm(lockPath, { force: true });
      const initTmp = path.join(archiveRoot, `.archive.lock.init-${myToken}.tmp`);
      const outcome = await createExclusiveCompleteFile(initTmp, lockPath, myPayload, beforeLinkHook);
      return outcome === 'created' ? { status: 'acquired' } : { status: 'reclaimed' };
    }
    return {
      status: 'retry',
      reason: 'reclaim_in_progress',
      detail: 'Archive lock changed while preparing recovery; retrying.',
    };
  } finally {
    await releaseOwnedFile(gatePath, gateToken, RECLAIM_GATE_FORMAT);
  }
}

/** Sweeps only dead same-host init/gate temp files left by a crash before hard-link commit. */
async function sweepDeadInitTempFiles(archiveRoot: string, hostHash: string): Promise<void> {
  const entries = await readdir(archiveRoot).catch(() => []);
  for (const name of entries) {
    if (!INIT_TMP_RE.test(name) && !GATE_TMP_RE.test(name)) continue;
    const full = path.join(archiveRoot, name);
    try {
      const raw = await readFile(full, 'utf8');
      const lockRec = parseLockRecord(raw);
      const gateRec = lockRec ? null : parseReclaimGateRecord(raw);
      const owner = lockRec ?? gateRec;
      if (
        owner &&
        owner.hostHash === hostHash &&
        owner.pid !== process.pid &&
        checkLocalPidState(owner.pid) === 'dead'
      ) {
        await rm(full, { force: true }).catch(() => undefined);
      }
    } catch {
      // Unreadable or gone: leave untouched.
    }
  }
}

async function releaseOwnedFile(
  filePath: string,
  token: string,
  expectedFormat: typeof LOCK_FORMAT | typeof RECLAIM_GATE_FORMAT,
): Promise<void> {
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as { format?: unknown; token?: unknown };
    if (parsed.format !== expectedFormat || parsed.token !== token) return;
    await rm(filePath, { force: true });
  } catch {
    // Already gone or unreadable: never remove an unverified external lock.
  }
}

async function acquireDiskLock(
  archiveRoot: string,
  lockPath: string,
  token: string,
  hostHash: string,
  timeoutMs: number,
  now: () => number,
  onStageHook?: ArchiveStageHook,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const record: LockRecord = {
    format: LOCK_FORMAT,
    version: LOCK_VERSION,
    hostHash,
    pid: process.pid,
    token,
    acquiredAt: new Date(now()).toISOString(),
  };
  const payload = `${JSON.stringify(record)}\n`;
  let lastBusy: { reason: LockContentionReason; detail: string; pid?: number } = {
    reason: 'active_owner',
    detail: 'Archive folder is busy with another write operation. Retry after the other operation finishes.',
  };

  while (true) {
    const initTmp = path.join(archiveRoot, `.archive.lock.init-${token}.tmp`);
    const outcome = await createExclusiveCompleteFile(initTmp, lockPath, payload, async () => {
      await onStageHook?.('after_lock_temp_before_link', { lockFile: ARCHIVE_LOCK_FILE, token });
    });
    if (outcome === 'created') {
      return;
    }

    const inspected = await inspectExistingLock(lockPath, hostHash);
    if (inspected.kind === 'gone') {
      continue;
    }
    if (inspected.kind === 'dead_local') {
      const reclaimed = await tryReclaimDeadLocalLock(
        archiveRoot,
        lockPath,
        inspected.record,
        hostHash,
        now,
        token,
        payload,
        async () => {
          await onStageHook?.('after_lock_temp_before_link', { lockFile: ARCHIVE_LOCK_FILE, token });
        },
      );
      if (reclaimed.status === 'acquired') {
        return;
      }
      if (reclaimed.status === 'reclaimed') {
        continue;
      }
      if (reclaimed.status === 'fail_closed') {
        throw new DriveArchiveError('busy', reclaimed.detail, {
          lockFile: ARCHIVE_LOCK_RECLAIM_GATE,
          reason: reclaimed.reason,
          ...(reclaimed.pid !== undefined ? { pid: reclaimed.pid } : {}),
          timeoutMs,
        });
      }
      lastBusy = { reason: reclaimed.reason, detail: reclaimed.detail, pid: reclaimed.pid };
    } else {
      lastBusy = { reason: inspected.reason, detail: inspected.detail, pid: inspected.pid };
    }

    if (Date.now() >= deadline) {
      throw new DriveArchiveError('busy', lastBusy.detail, {
        lockFile: ARCHIVE_LOCK_FILE,
        reason: lastBusy.reason,
        ...(lastBusy.pid !== undefined ? { pid: lastBusy.pid } : {}),
        timeoutMs,
      });
    }
    const waitMs = Math.min(25, Math.max(8, deadline - Date.now()));
    await sleep(waitMs);
  }
}

/**
 * Serializes all mutating read-modify-write operations on an archive root across single adapters,
 * separate adapter instances, and separate processes, safely recovering abandoned same-host locks.
 */
export async function withArchiveRootLock<T>(
  archiveRoot: string,
  fn: () => Promise<T>,
  options: { timeoutMs?: number; now?: () => number; onStageHook?: ArchiveStageHook } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
  if (typeof timeoutMs !== 'number' || !Number.isInteger(timeoutMs) || timeoutMs < 0) {
    throw new DriveArchiveError('invalid_config', 'lockTimeoutMs must be a non-negative integer.');
  }
  const now = options.now ?? (() => Date.now());
  const key = canonicalLockKey(archiveRoot);
  const hostHash = localHostHash();

  const prev = inProcessTails.get(key) ?? Promise.resolve();
  let releaseTurn!: () => void;
  const turn = new Promise<void>((resolve) => {
    releaseTurn = resolve;
  });
  const nextTail = prev.then(() => turn);
  inProcessTails.set(key, nextTail);

  await prev;
  try {
    await mkdir(archiveRoot, { recursive: true });
    const lockPath = path.join(archiveRoot, ARCHIVE_LOCK_FILE);
    const token = randomBytes(12).toString('hex');
    await acquireDiskLock(archiveRoot, lockPath, token, hostHash, timeoutMs, now, options.onStageHook);
    try {
      await sweepDeadInitTempFiles(archiveRoot, hostHash);
      return await fn();
    } finally {
      if (existsSync(lockPath)) {
        await releaseOwnedFile(lockPath, token, LOCK_FORMAT);
      }
    }
  } finally {
    releaseTurn();
    if (inProcessTails.get(key) === nextTail) {
      inProcessTails.delete(key);
    }
  }
}

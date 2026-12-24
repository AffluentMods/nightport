// Main-process Broadcast dispatcher: schedules multi-chat prompts with explicit recipient IDs,
// canonical writable-resource leases, turn-identity binding, atomic Stop All, and CAS retry.
// Zero Electron imports and zero product names so other apps sharing the core can reuse it directly.

import { realpathSync } from 'node:fs';
import path from 'node:path';
import {
  isBroadcastActive,
  type BroadcastPhase,
  type BroadcastRetryInput,
  type BroadcastRow,
  type BroadcastSnapshot,
  type BroadcastStartInput,
} from '../shared/broadcast';
import type { ProviderId } from '../shared/types';
import { redactText } from '../store/redact';
import { UserError } from '../store/repo';
import { ResourceLockManager } from './resource-lock';

export type OwnedTurnOutcome = 'done' | 'stopped' | { kind: 'error'; reason: string };

export interface OwnedTurnHandle {
  turnId: string;
  done: Promise<OwnedTurnOutcome>;
}

export interface BroadcastRecipientInfo {
  chatId: number;
  projectId: number;
  title: string;
  folderName?: string | null;
  provider: ProviderId;
  /** Canonical or raw working directory of this chat (used for writable-resource lease locking). */
  cwd: string | null;
  paused: boolean;
}

export interface BroadcastDeps {
  /** Resolve an authorized, non-archived chat afresh, or null if deleted/archived/missing. */
  lookupChat(chatId: number): BroadcastRecipientInfo | null;
  /** Whether a chat is currently running any turn (ordinary or broadcast). */
  isChatBusy(chatId: number): boolean;
  /** Start an owned turn using existing chat send policy; must not interrupt an ordinary turn. */
  startOwnedTurn(chatId: number, text: string): Promise<OwnedTurnHandle>;
  /** Interrupt ONLY if the chat's active turn still matches turnId; never interrupt another owner. */
  interruptOwnedTurn(chatId: number, turnId: string): Promise<void>;
  /** Notify renderer / subscribers whenever a snapshot revision advances. */
  emit(snapshot: BroadcastSnapshot): void;
  /** Shared main-process resource lock manager (if omitted, uses a local instance). */
  locks?: ResourceLockManager;
  /** Optional persistence for explicit restart reporting (never auto-replays). */
  savePersisted?(snapshots: BroadcastSnapshot[]): void;
  loadPersisted?(): BroadcastSnapshot[];
  /** Optional clock override for deterministic tests. */
  now?: () => number;
  /** Optional path canonicalizer override for unit tests. */
  canonicalizePath?: (dir: string) => string;
}

interface HeldLease {
  key: string;
  generation: number;
}

interface RowRuntime {
  chatId: number;
  /** Active attempt currently executing or waiting for turn completion. */
  activeAttempt: number | null;
  /** Manager turn identity bound to activeAttempt. */
  activeTurnId: string | null;
  /** True if Stop All was called while this attempt was launching or running. */
  stopRequested: boolean;
  /** Held shared-manager leases for this active attempt (released only after termination is acknowledged). */
  heldLeases: HeldLease[];
}

interface DispatchRecord {
  dispatchId: string;
  text: string;
  /** Normalized unique recipient IDs in order, used for idempotency checks. */
  normalizedChatIds: number[];
  createdAt: number;
  updatedAt: number;
  rows: BroadcastRow[];
  runtime: Map<number, RowRuntime>;
}

const MAX_DISPATCHES_KEPT = 20;

export function defaultCanonicalizePath(dir: string): string {
  const trimmed = dir.trim();
  if (!trimmed) return '';
  let resolved: string;
  try {
    resolved = realpathSync.native(trimmed);
  } catch {
    resolved = path.resolve(trimmed);
  }
  const normalized = path.normalize(resolved).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function displaySafeReason(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const oneLine = raw.replace(/\s+/g, ' ').trim();
  if (!oneLine) return 'Could not send to this chat.';
  return oneLine.length > 220 ? `${oneLine.slice(0, 217).trimEnd()}...` : oneLine;
}

function sameNumberList(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function cloneSnapshot(rec: DispatchRecord, revision: number): BroadcastSnapshot {
  return {
    dispatchId: rec.dispatchId,
    text: rec.text,
    revision,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    rows: rec.rows.map((r) => ({ ...r })),
  };
}

export class BroadcastDispatcher {
  private readonly records = new Map<string, DispatchRecord>();
  private readonly locks: ResourceLockManager;
  private readonly offLocks: () => void;
  private revision = 0;
  private pumpScheduled = false;
  private readonly now: () => number;
  /** Real paths found in this pump: its chats mostly share a few folders, and each question waits for the disk. */
  private readonly realPaths = new Map<string, string>();

  constructor(private readonly deps: BroadcastDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.locks = deps.locks ?? new ResourceLockManager({ now: this.now });
    this.offLocks = this.locks.subscribe(() => this.schedulePump());
    this.hydratePersisted();
  }

  dispose(): void {
    this.offLocks();
  }

  private hydratePersisted(): void {
    const loaded = this.deps.loadPersisted?.() ?? [];
    if (!loaded.length) return;
    const t = this.now();
    for (const snap of loaded) {
      if (!snap.dispatchId || !Array.isArray(snap.rows)) continue;
      let hadActive = false;
      const rows: BroadcastRow[] = snap.rows.map((r) => {
        if (r.phase === 'queued' || r.phase === 'streaming') {
          hadActive = true;
          return {
            ...r,
            phase: 'failed',
            reason: 'Nightport closed before this broadcast finished.',
            updatedAt: t,
          };
        }
        return { ...r };
      });
      const rec: DispatchRecord = {
        dispatchId: snap.dispatchId,
        text: snap.text,
        normalizedChatIds: rows.map((r) => r.chatId),
        createdAt: snap.createdAt,
        updatedAt: hadActive ? t : snap.updatedAt,
        rows,
        runtime: new Map(
          rows.map((r) => [
            r.chatId,
            { chatId: r.chatId, activeAttempt: null, activeTurnId: null, stopRequested: false, heldLeases: [] },
          ]),
        ),
      };
      this.records.set(rec.dispatchId, rec);
    }
    this.pruneTerminalHistory('');
    this.persistActive();
  }

  private nextRevision(): number {
    this.revision += 1;
    return this.revision;
  }

  private emitRecord(rec: DispatchRecord): BroadcastSnapshot {
    rec.updatedAt = this.now();
    const snap = cloneSnapshot(rec, this.nextRevision());
    this.persistActive();
    this.deps.emit(snap);
    return snap;
  }

  private persistActive(): void {
    if (!this.deps.savePersisted) return;
    const active: BroadcastSnapshot[] = [];
    const terminal: BroadcastSnapshot[] = [];
    for (const rec of this.records.values()) {
      const snap = cloneSnapshot(rec, this.revision);
      if (isBroadcastActive(snap)) active.push(snap);
      else terminal.push(snap);
    }
    // Retain terminal records by when they finished or were interrupted so a newly interrupted
    // dispatch is never evicted on restart. Redact secrets before writing to settings.
    terminal.sort((a, b) => a.updatedAt - b.updatedAt);
    const snaps = [...active, ...terminal.slice(-MAX_DISPATCHES_KEPT)].map((snap) => ({
      ...snap,
      text: redactText(snap.text).value,
      rows: snap.rows.map((r) => (r.reason ? { ...r, reason: redactText(r.reason).value } : r)),
    }));
    try {
      this.deps.savePersisted(snaps);
    } catch {
      // Persistence failure never blocks scheduling.
    }
  }

  /** Call whenever an ordinary chat finishes a turn so queued Broadcast rows waiting on it wake up. */
  notifyChatIdle(): void {
    this.schedulePump();
  }

  get(dispatchId: string): BroadcastSnapshot | null {
    const rec = this.records.get(dispatchId);
    return rec ? cloneSnapshot(rec, this.revision) : null;
  }

  list(): BroadcastSnapshot[] {
    return [...this.records.values()].map((rec) => cloneSnapshot(rec, this.revision));
  }

  start(input: BroadcastStartInput): BroadcastSnapshot {
    const dispatchId = input.dispatchId.trim();
    const text = input.text.trim();
    if (!dispatchId) throw new UserError('Broadcast requires a dispatch ID.');
    if (!text) throw new UserError('Write a message before broadcasting.');

    // Collapse duplicate recipient IDs while preserving first-seen selection order.
    const uniqueIds: number[] = [];
    const seen = new Set<number>();
    for (const id of input.chatIds) {
      if (!Number.isInteger(id) || id <= 0) throw new UserError('Invalid recipient chat ID.');
      if (!seen.has(id)) {
        seen.add(id);
        uniqueIds.push(id);
      }
    }
    if (uniqueIds.length === 0) throw new UserError('Pick at least one chat to broadcast to.');

    // Idempotency: same dispatchId + identical payload returns existing snapshot; conflict throws.
    const existing = this.records.get(dispatchId);
    if (existing) {
      if (existing.text === text && sameNumberList(existing.normalizedChatIds, uniqueIds)) {
        return cloneSnapshot(existing, this.revision);
      }
      throw new UserError('That dispatch ID was already used with a different message or recipient list.');
    }

    const t = this.now();
    const rows: BroadcastRow[] = [];
    const runtime = new Map<number, RowRuntime>();

    for (const chatId of uniqueIds) {
      const info = this.deps.lookupChat(chatId);
      runtime.set(chatId, { chatId, activeAttempt: null, activeTurnId: null, stopRequested: false, heldLeases: [] });
      if (!info) {
        rows.push({
          chatId,
          projectId: 0,
          title: `Chat ${chatId}`,
          provider: 'claude',
          attempt: 1,
          phase: 'failed',
          reason: 'Chat is gone or archived.',
          updatedAt: t,
        });
        continue;
      }
      if (info.paused) {
        rows.push({
          chatId: info.chatId,
          projectId: info.projectId,
          title: info.title,
          folderName: info.folderName ?? null,
          provider: info.provider,
          attempt: 1,
          phase: 'failed',
          reason: 'Chat is paused. Resume it to retry.',
          updatedAt: t,
        });
        continue;
      }
      rows.push({
        chatId: info.chatId,
        projectId: info.projectId,
        title: info.title,
        folderName: info.folderName ?? null,
        provider: info.provider,
        attempt: 1,
        phase: 'queued',
        updatedAt: t,
      });
    }

    const rec: DispatchRecord = {
      dispatchId,
      text,
      normalizedChatIds: uniqueIds,
      createdAt: t,
      updatedAt: t,
      rows,
      runtime,
    };
    this.records.set(dispatchId, rec);
    this.pruneTerminalHistory(dispatchId);

    const snap = this.emitRecord(rec);
    this.schedulePump();
    return snap;
  }

  /** Retain all active dispatches unconditionally; cap only finished (terminal) history by recency. */
  private pruneTerminalHistory(keepId: string): void {
    const terminal: DispatchRecord[] = [];
    for (const [id, rec] of this.records) {
      if (id === keepId) continue;
      if (!isBroadcastActive(cloneSnapshot(rec, this.revision))) {
        terminal.push(rec);
      }
    }
    terminal.sort((a, b) => a.updatedAt - b.updatedAt);
    while (terminal.length > MAX_DISPATCHES_KEPT) {
      const oldest = terminal.shift();
      if (oldest) this.records.delete(oldest.dispatchId);
    }
  }

  /**
   * Atomically invalidates all queued attempts BEFORE interrupting active owned turns,
   * so releasing a held writer lease can never launch a cancelled recipient.
   */
  stop(dispatchId: string): BroadcastSnapshot {
    const rec = this.records.get(dispatchId);
    if (!rec) throw new UserError('That broadcast was not found.');

    const t = this.now();
    const activeToInterrupt: { chatId: number; turnId: string }[] = [];
    let changed = false;

    // Phase 1 (atomic): invalidate every queued row first so scheduler can never pick them up.
    for (const row of rec.rows) {
      if (row.phase === 'queued') {
        row.phase = 'cancelled';
        row.reason = 'Stopped.';
        row.updatedAt = t;
        changed = true;
      }
    }

    // Phase 2: collect active owned turns for this dispatch only (never another owner's turn).
    for (const row of rec.rows) {
      if (row.phase === 'streaming') {
        const rt = rec.runtime.get(row.chatId);
        if (rt) {
          rt.stopRequested = true;
          if (rt.activeTurnId) {
            activeToInterrupt.push({ chatId: row.chatId, turnId: rt.activeTurnId });
          }
        }
      }
    }

    const snap = changed ? this.emitRecord(rec) : cloneSnapshot(rec, this.revision);

    // Phase 3: interrupt active owned turns asynchronously; leases stay held until termination resolves.
    for (const target of activeToInterrupt) {
      void this.deps.interruptOwnedTurn(target.chatId, target.turnId).catch(() => undefined);
    }

    return snap;
  }

  /** Compare-and-set retry for one failed or cancelled recipient without touching completed recipients. */
  retry(input: BroadcastRetryInput): BroadcastSnapshot {
    const rec = this.records.get(input.dispatchId);
    if (!rec) throw new UserError('That broadcast was not found.');
    const row = rec.rows.find((r) => r.chatId === input.chatId);
    if (!row) throw new UserError('That chat is not part of this broadcast.');
    if (row.attempt !== input.attempt) {
      throw new UserError('That retry is out of date. Refresh and try again.');
    }
    if (row.phase !== 'failed' && row.phase !== 'cancelled') {
      throw new UserError('Only a failed or stopped recipient can be retried.');
    }

    const info = this.deps.lookupChat(row.chatId);
    const t = this.now();
    row.attempt += 1;
    row.updatedAt = t;

    if (!info) {
      row.phase = 'failed';
      row.reason = 'Chat is gone or archived.';
      return this.emitRecord(rec);
    }
    row.title = info.title;
    row.projectId = info.projectId;
    row.provider = info.provider;
    if (info.paused) {
      row.phase = 'failed';
      row.reason = 'Chat is paused. Resume it to retry.';
      return this.emitRecord(rec);
    }

    // Reset runtime binding so any delayed callback from the previous attempt cannot affect this attempt.
    const rt = rec.runtime.get(row.chatId)!;
    rt.activeAttempt = null;
    rt.activeTurnId = null;
    rt.stopRequested = false;

    row.phase = 'queued';
    delete row.reason;
    const snap = this.emitRecord(rec);
    this.schedulePump();
    return snap;
  }

  private schedulePump(): void {
    if (this.pumpScheduled) return;
    this.pumpScheduled = true;
    queueMicrotask(() => {
      this.pumpScheduled = false;
      this.pump();
    });
  }

  private canonicalize(dir: string): string {
    let real = this.realPaths.get(dir);
    if (real === undefined) {
      real = (this.deps.canonicalizePath ?? defaultCanonicalizePath)(dir);
      this.realPaths.set(dir, real);
    }
    return real;
  }

  private leaseKeysFor(info: BroadcastRecipientInfo): { keys: string[]; canonDir: string | null } {
    const keys = [`broadcast-chat:${info.chatId}`];
    let canonDir: string | null = null;
    if (info.cwd) {
      const canon = this.canonicalize(info.cwd);
      if (canon) {
        canonDir = canon;
        keys.push(`dir:${canon}`);
      }
    }
    // Stable lexicographical acquisition order prevents lock-ordering deadlocks.
    keys.sort();
    return { keys, canonDir };
  }

  private isDirectoryBusyInLocks(canonDir: string | null): boolean {
    if (!canonDir) return false;
    for (const lock of this.locks.list()) {
      if (lock.state === 'free') continue;
      if (lock.resource === `dir:${canonDir}`) return true;
      if (lock.worktreePath && this.canonicalize(lock.worktreePath) === canonDir) return true;
    }
    return false;
  }

  private tryAcquireLeases(info: BroadcastRecipientInfo): HeldLease[] | null {
    const { keys, canonDir } = this.leaseKeysFor(info);
    // Check shared ResourceLockManager state first (never hijack a held/reconciling lock, even from same chatId in cleanup).
    if (this.isDirectoryBusyInLocks(canonDir)) return null;
    for (const key of keys) {
      if (this.locks.get(key).state !== 'free') return null;
    }

    const acquired: HeldLease[] = [];
    for (const key of keys) {
      const res = this.locks.acquire(key, {
        chatId: info.chatId,
        holderLabel: info.title,
        worktreePath: canonDir,
        note: 'Broadcast',
      });
      if (!res.ok) {
        for (const held of acquired) {
          this.locks.release(held.key, info.chatId, held.generation);
        }
        return null;
      }
      this.locks.setCleanupHold(key, info.chatId, true, res.generation);
      acquired.push({ key, generation: res.generation });
    }
    return acquired;
  }

  private releaseLeases(chatId: number, leases: readonly HeldLease[]): void {
    for (const held of leases) {
      this.locks.setCleanupHold(held.key, chatId, false, held.generation);
      this.locks.release(held.key, chatId, held.generation);
    }
  }

  private pump(): void {
    this.realPaths.clear();
    for (const rec of this.records.values()) {
      for (const row of rec.rows) {
        if (row.phase !== 'queued') continue;

        const info = this.deps.lookupChat(row.chatId);
        if (!info) {
          this.setRowPhase(rec, row, 'failed', 'Chat is gone or archived.');
          continue;
        }
        if (info.paused) {
          this.setRowPhase(rec, row, 'failed', 'Chat is paused. Resume it to retry.');
          continue;
        }

        // Busy ordinary chat retains its existing turn: wait without interrupting it.
        if (this.deps.isChatBusy(row.chatId)) continue;

        const attempt = row.attempt;
        const leases = this.tryAcquireLeases(info);
        if (!leases) continue;

        // Re-verify row is still queued right before launch.
        if (row.phase !== 'queued' || row.attempt !== attempt) {
          this.releaseLeases(row.chatId, leases);
          continue;
        }

        const rt = rec.runtime.get(row.chatId)!;
        rt.activeAttempt = attempt;
        rt.activeTurnId = null;
        rt.stopRequested = false;
        rt.heldLeases = leases;

        row.title = info.title;
        row.phase = 'streaming';
        delete row.reason;
        this.emitRecord(rec);

        void this.runOwnedAttempt(rec, row, attempt, leases);
      }
    }
  }

  private async runOwnedAttempt(
    rec: DispatchRecord,
    row: BroadcastRow,
    attempt: number,
    leases: HeldLease[],
  ): Promise<void> {
    const rt = rec.runtime.get(row.chatId)!;
    try {
      const handle = await this.deps.startOwnedTurn(row.chatId, rec.text);
      // If a stop or retry superseded this attempt while startOwnedTurn was awaiting, interrupt our own turn only.
      if (rt.stopRequested || rt.activeAttempt !== attempt || row.attempt !== attempt || row.phase !== 'streaming') {
        await this.deps.interruptOwnedTurn(row.chatId, handle.turnId).catch(() => undefined);
        await handle.done.catch(() => undefined);
        if (rt.stopRequested && rt.activeAttempt === attempt && row.attempt === attempt && row.phase === 'streaming') {
          this.setRowPhase(rec, row, 'cancelled', 'Stopped.');
        }
        return;
      }
      rt.activeTurnId = handle.turnId;

      const outcome = await handle.done;
      // Ignore delayed callbacks from superseded attempts!
      if (rt.activeAttempt !== attempt || rt.activeTurnId !== handle.turnId || row.attempt !== attempt) {
        return;
      }
      if (outcome === 'done') {
        this.setRowPhase(rec, row, 'done');
      } else if (outcome === 'stopped' || rt.stopRequested) {
        this.setRowPhase(rec, row, 'cancelled', 'Stopped.');
      } else {
        this.setRowPhase(rec, row, 'failed', displaySafeReason(outcome.reason));
      }
    } catch (err) {
      if (rt.activeAttempt === attempt && row.attempt === attempt && row.phase === 'streaming') {
        if (rt.stopRequested) {
          this.setRowPhase(rec, row, 'cancelled', 'Stopped.');
        } else {
          this.setRowPhase(rec, row, 'failed', displaySafeReason(err));
        }
      }
    } finally {
      if (rt.activeAttempt === attempt) {
        rt.activeAttempt = null;
        rt.activeTurnId = null;
        rt.stopRequested = false;
        rt.heldLeases = [];
      }
      // Release leases ONLY after termination has settled, then wake queued work.
      this.releaseLeases(row.chatId, leases);
      this.pruneTerminalHistory(rec.dispatchId);
      this.schedulePump();
    }
  }

  private setRowPhase(rec: DispatchRecord, row: BroadcastRow, phase: BroadcastPhase, reason?: string): void {
    row.phase = phase;
    if (reason) row.reason = reason;
    else delete row.reason;
    row.updatedAt = this.now();
    this.emitRecord(rec);
  }
}

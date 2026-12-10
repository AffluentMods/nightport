// Named singleton resource locks (e.g. "studio"), kept strictly in the main process.
// The renderer can observe lock status and ask for owner takeover/force-release, never grant a lock.
// One chat holds a named resource at a time; a second chat asking for it is refused immediately
// with the holder's name and marked as waiting (nothing is queued to auto-run later). No Electron imports.

export type ResourceLockState = 'free' | 'held' | 'reconciling';

export interface ResourceLeaseRequest {
  chatId: number;
  /** Human-readable holder label, such as the chat's role ("Playtester") or title. */
  holderLabel: string;
  /** Optional game/project identifier bound to this lease. */
  gameId?: string | null;
  /** Optional game/project display name for status badges. */
  gameName?: string | null;
  /** Canonical worktree path bound to this lease. */
  worktreePath?: string | null;
  /** External instance identifier (e.g. Studio instance id). */
  instanceId?: string | null;
  /** Short activity note, e.g. "Codex playtesting". */
  note?: string | null;
}

export interface ResourceLockSnapshot {
  resource: string;
  state: ResourceLockState;
  holderChatId: number | null;
  holderLabel: string | null;
  gameId: string | null;
  gameName: string | null;
  worktreePath: string | null;
  instanceId: string | null;
  note: string | null;
  generation: number;
  acquiredAt: number | null;
  updatedAt: number | null;
  /** True while the holder is in cleanup (e.g. stopping a playtest); turn-end will not drop it early. */
  holdingThroughCleanup: boolean;
  /** Present while state === 'reconciling' (after timeout/disconnect before state is verified). */
  reconcileReason: string | null;
  /** Chats that asked while busy and are showing "waiting for <resource>" until they retry or clear. */
  waitingChatIds: number[];
}

export type AcquireLockResult =
  | { ok: true; lease: ResourceLockSnapshot; generation: number }
  | { ok: false; reason: string; holderChatId: number | null; holderLabel: string | null; state: ResourceLockState };

interface InternalEntry {
  resource: string;
  state: ResourceLockState;
  holderChatId: number | null;
  holderLabel: string | null;
  gameId: string | null;
  gameName: string | null;
  worktreePath: string | null;
  instanceId: string | null;
  note: string | null;
  generation: number;
  acquiredAt: number | null;
  updatedAt: number | null;
  holdingThroughCleanup: boolean;
  reconcileReason: string | null;
  waitingChatIds: Set<number>;
}

const displayName = (resource: string): string =>
  resource.length ? resource[0]!.toUpperCase() + resource.slice(1) : resource;

export class ResourceLockManager {
  private readonly entries = new Map<string, InternalEntry>();
  private readonly listeners = new Set<(snapshot: ResourceLockSnapshot[]) => void>();
  private readonly now: () => number;

  constructor(opts: { now?: () => number } = {}) {
    this.now = opts.now ?? Date.now;
  }

  private ensure(resource: string): InternalEntry {
    const key = resource.trim().toLowerCase();
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        resource: key,
        state: 'free',
        holderChatId: null,
        holderLabel: null,
        gameId: null,
        gameName: null,
        worktreePath: null,
        instanceId: null,
        note: null,
        generation: 0,
        acquiredAt: null,
        updatedAt: null,
        holdingThroughCleanup: false,
        reconcileReason: null,
        waitingChatIds: new Set<number>(),
      };
      this.entries.set(key, entry);
    }
    return entry;
  }

  private toSnapshot(e: InternalEntry): ResourceLockSnapshot {
    return {
      resource: e.resource,
      state: e.state,
      holderChatId: e.holderChatId,
      holderLabel: e.holderLabel,
      gameId: e.gameId,
      gameName: e.gameName,
      worktreePath: e.worktreePath,
      instanceId: e.instanceId,
      note: e.note,
      generation: e.generation,
      acquiredAt: e.acquiredAt,
      updatedAt: e.updatedAt,
      holdingThroughCleanup: e.holdingThroughCleanup,
      reconcileReason: e.reconcileReason,
      waitingChatIds: [...e.waitingChatIds],
    };
  }

  private notify(): void {
    const snap = this.list();
    for (const fn of this.listeners) {
      try {
        fn(snap);
      } catch {
        // Listener errors never corrupt lock state.
      }
    }
  }

  subscribe(listener: (snapshot: ResourceLockSnapshot[]) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Returns snapshots of all known locks (always includes requested resources once touched). */
  list(): ResourceLockSnapshot[] {
    return [...this.entries.values()].map((e) => this.toSnapshot(e));
  }

  /** Snapshot for one named resource (returns a free snapshot if never acquired yet). */
  get(resource: string): ResourceLockSnapshot {
    const key = resource.trim().toLowerCase();
    const existing = this.entries.get(key);
    if (existing) return this.toSnapshot(existing);
    return {
      resource: key,
      state: 'free',
      holderChatId: null,
      holderLabel: null,
      gameId: null,
      gameName: null,
      worktreePath: null,
      instanceId: null,
      note: null,
      generation: 0,
      acquiredAt: null,
      updatedAt: null,
      holdingThroughCleanup: false,
      reconcileReason: null,
      waitingChatIds: [],
    };
  }

  /**
   * Acquires a named lock for `req.chatId`.
   * - If free: grants with generation + 1.
   * - If already held by the same chatId: re-entrant update of metadata (same generation).
   * - If reconciling: refuses every chat until reconciled or owner force-releases.
   * - If held by another chat: refuses immediately with the holder's label, marks the caller waiting,
   *   and never queues it to run automatically later.
   */
  acquire(resource: string, req: ResourceLeaseRequest): AcquireLockResult {
    const e = this.ensure(resource);
    const t = this.now();
    const label = req.holderLabel.trim() || `Chat ${req.chatId}`;
    const nice = displayName(e.resource);

    if (e.state === 'reconciling') {
      e.waitingChatIds.add(req.chatId);
      this.notify();
      return {
        ok: false,
        state: 'reconciling',
        holderChatId: e.holderChatId,
        holderLabel: e.holderLabel,
        reason: `${nice} needs a state check before another chat can use it${e.reconcileReason ? ` (${e.reconcileReason})` : ''}.`,
      };
    }

    if (e.state === 'held' && e.holderChatId !== req.chatId) {
      e.waitingChatIds.add(req.chatId);
      this.notify();
      const who = e.holderLabel || `Chat ${e.holderChatId}`;
      return {
        ok: false,
        state: 'held',
        holderChatId: e.holderChatId,
        holderLabel: e.holderLabel,
        reason: `${nice} is busy: ${who} is using it`,
      };
    }

    if (e.state === 'held' && e.holderChatId === req.chatId) {
      e.holderLabel = label;
      if (req.gameId !== undefined) e.gameId = req.gameId;
      if (req.gameName !== undefined) e.gameName = req.gameName;
      if (req.worktreePath !== undefined) e.worktreePath = req.worktreePath;
      if (req.instanceId !== undefined) e.instanceId = req.instanceId;
      if (req.note !== undefined) e.note = req.note;
      e.updatedAt = t;
      e.waitingChatIds.delete(req.chatId);
      this.notify();
      return { ok: true, lease: this.toSnapshot(e), generation: e.generation };
    }

    // Free -> held
    e.state = 'held';
    e.holderChatId = req.chatId;
    e.holderLabel = label;
    e.gameId = req.gameId ?? null;
    e.gameName = req.gameName ?? null;
    e.worktreePath = req.worktreePath ?? null;
    e.instanceId = req.instanceId ?? null;
    e.note = req.note ?? null;
    e.generation += 1;
    e.acquiredAt = t;
    e.updatedAt = t;
    e.holdingThroughCleanup = false;
    e.reconcileReason = null;
    e.waitingChatIds.delete(req.chatId);
    this.notify();
    return { ok: true, lease: this.toSnapshot(e), generation: e.generation };
  }

  /** Marks that the current holder is in cleanup (e.g. stopping a playtest) so turn-end keeps the lock. */
  setCleanupHold(resource: string, chatId: number, holding: boolean, generation?: number): boolean {
    const e = this.entries.get(resource.trim().toLowerCase());
    if (!e || e.state !== 'held' || e.holderChatId !== chatId) return false;
    if (generation !== undefined && e.generation !== generation) return false;
    if (e.holdingThroughCleanup === holding) return true;
    e.holdingThroughCleanup = holding;
    e.updatedAt = this.now();
    this.notify();
    return true;
  }

  /** Releases the lock if held by `chatId` (and matching `generation`, if given). */
  release(resource: string, chatId: number, generation?: number): boolean {
    const e = this.entries.get(resource.trim().toLowerCase());
    if (!e || e.state !== 'held' || e.holderChatId !== chatId) return false;
    if (generation !== undefined && e.generation !== generation) return false;
    this.clearToFree(e);
    return true;
  }

  /**
   * Called when a chat's turn ends, is stopped/interrupted, or is archived/closed.
   * Frees any lock held by that chat unless `force` is false and `holdingThroughCleanup` is true.
   * Also clears any stale "waiting for <resource>" indicator for that chat.
   */
  releaseForChat(chatId: number, opts: { force?: boolean } = {}): number {
    let released = 0;
    let changed = false;
    for (const e of this.entries.values()) {
      if (e.waitingChatIds.delete(chatId)) changed = true;
      if (e.state === 'held' && e.holderChatId === chatId) {
        if (!opts.force && e.holdingThroughCleanup) continue;
        this.resetFields(e);
        released += 1;
        changed = true;
      }
    }
    if (changed) this.notify();
    return released;
  }

  /** Clears a chat's "waiting for <resource>" indicator (e.g. when it stops waiting). */
  clearWaiting(chatId: number, resource?: string): void {
    let changed = false;
    if (resource) {
      const e = this.entries.get(resource.trim().toLowerCase());
      if (e && e.waitingChatIds.delete(chatId)) changed = true;
    } else {
      for (const e of this.entries.values()) {
        if (e.waitingChatIds.delete(chatId)) changed = true;
      }
    }
    if (changed) this.notify();
  }

  /**
   * Timeout or disconnect: puts the resource into 'reconciling' so no other chat can take it
   * until Studio/resource state is verified (or the user explicitly forces release).
   */
  markReconciling(resource: string, reason: string): ResourceLockSnapshot {
    const e = this.ensure(resource);
    e.state = 'reconciling';
    e.holdingThroughCleanup = false;
    e.reconcileReason = reason.trim() || 'Connection interrupted';
    e.updatedAt = this.now();
    this.notify();
    return this.toSnapshot(e);
  }

  /**
   * Finishes state reconciliation after a timeout or disconnect.
   * If `ok` is true, the lock becomes free; if false, it stays in 'reconciling' with the updated reason.
   */
  completeReconcile(resource: string, result: { ok: boolean; reason?: string }): ResourceLockSnapshot {
    const e = this.ensure(resource);
    if (e.state !== 'reconciling') return this.toSnapshot(e);
    if (result.ok) {
      this.clearToFree(e);
    } else {
      e.reconcileReason = result.reason?.trim() || e.reconcileReason || 'Resource state unverified';
      e.updatedAt = this.now();
      this.notify();
    }
    return this.toSnapshot(e);
  }

  /**
   * Owner-triggered takeover/release (the user's explicit action from the UI).
   * Frees either a held or reconciling lock and bumps generation so any in-flight call's stale token fails.
   */
  forceRelease(resource: string, _reason?: string): ResourceLockSnapshot {
    const e = this.ensure(resource);
    e.generation += 1;
    this.resetFields(e);
    this.notify();
    return this.toSnapshot(e);
  }

  /** Verifies that `chatId` still holds the lock at the exact `generation` (used before tool dispatch). */
  isLeaseValid(resource: string, chatId: number, generation: number): boolean {
    const e = this.entries.get(resource.trim().toLowerCase());
    return Boolean(e && e.state === 'held' && e.holderChatId === chatId && e.generation === generation);
  }

  private resetFields(e: InternalEntry): void {
    e.state = 'free';
    e.holderChatId = null;
    e.holderLabel = null;
    e.gameId = null;
    e.gameName = null;
    e.worktreePath = null;
    e.instanceId = null;
    e.note = null;
    e.acquiredAt = null;
    e.updatedAt = this.now();
    e.holdingThroughCleanup = false;
    e.reconcileReason = null;
  }

  private clearToFree(e: InternalEntry): void {
    this.resetFields(e);
    this.notify();
  }
}

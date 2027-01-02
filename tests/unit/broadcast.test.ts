import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  BroadcastDispatcher,
  type BroadcastRecipientInfo,
  type OwnedTurnHandle,
  type OwnedTurnOutcome,
} from '../../electron/chat/broadcast';
import { ChatManager } from '../../electron/chat/manager';
import { ResourceLockManager } from '../../electron/chat/resource-lock';
import type { Logger } from '../../electron/log';
import type { Provider } from '../../electron/providers/types';
import type { BroadcastSnapshot } from '../../electron/shared/broadcast';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { applyBroadcastRevision } from '../../src/pages/team/told';
import { startOrder } from '../../src/start-order';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(v: T): void;
  reject(err: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = async (ticks = 6) => {
  for (let i = 0; i < ticks; i++) await Promise.resolve();
};

describe('BroadcastDispatcher', () => {
  it('enforces Stop All shared-lease race safety without starting cancelled queued rows or interrupting unrelated work', async () => {
    const chats = new Map<number, BroadcastRecipientInfo>([
      [
        1,
        { chatId: 1, projectId: 1, title: 'Builder A', provider: 'claude', cwd: 'C:\\Work\\SharedRepo', paused: false },
      ],
      // Path alias / different casing for the exact same shared directory.
      [
        2,
        { chatId: 2, projectId: 1, title: 'Builder B', provider: 'codex', cwd: 'c:/work/sharedrepo/', paused: false },
      ],
      [3, { chatId: 3, projectId: 2, title: 'Docs', provider: 'gemini', cwd: 'C:\\Work\\OtherRepo', paused: false }],
    ]);

    const sendCounts = new Map<number, number>();
    const activeTurns = new Map<number, { turnId: string; gate: Deferred<OwnedTurnOutcome> }>();
    const interrupted: { chatId: number; turnId: string }[] = [];
    const emitted: BroadcastSnapshot[] = [];
    let turnSeq = 0;

    const dispatcher = new BroadcastDispatcher({
      lookupChat: (id) => chats.get(id) ?? null,
      isChatBusy: (id) => activeTurns.has(id),
      canonicalizePath: (d) => d.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase(),
      startOwnedTurn: async (chatId) => {
        sendCounts.set(chatId, (sendCounts.get(chatId) ?? 0) + 1);
        const turnId = `turn-${++turnSeq}`;
        const gate = deferred<OwnedTurnOutcome>();
        activeTurns.set(chatId, { turnId, gate });
        return { turnId, done: gate.promise };
      },
      interruptOwnedTurn: async (chatId, turnId) => {
        interrupted.push({ chatId, turnId });
      },
      emit: (snap) => emitted.push(snap),
    });

    const d1 = '11111111-1111-4111-8111-111111111111';
    const d2 = '22222222-2222-4222-8222-222222222222';

    // Dispatch 1 targets chat 1 and chat 2 (shared writer directory). Chat 1 acquires the lease; chat 2 stays queued.
    dispatcher.start({ dispatchId: d1, chatIds: [1, 2], text: 'Update layout' });
    await flush();
    expect(sendCounts.get(1)).toBe(1);
    expect(sendCounts.get(2) ?? 0).toBe(0);
    expect(dispatcher.get(d1)!.rows.map((r) => [r.chatId, r.phase])).toEqual([
      [1, 'streaming'],
      [2, 'queued'],
    ]);

    // Start unrelated Dispatch 2 on chat 3 (different directory).
    dispatcher.start({ dispatchId: d2, chatIds: [3], text: 'Update changelog' });
    await flush();
    expect(sendCounts.get(3)).toBe(1);
    expect(dispatcher.get(d2)!.rows[0]!.phase).toBe('streaming');

    // Stop Dispatch 1: chat 2 must immediately become cancelled BEFORE chat 1 releases its shared lease.
    dispatcher.stop(d1);
    expect(dispatcher.get(d1)!.rows.find((r) => r.chatId === 2)!.phase).toBe('cancelled');
    expect(interrupted).toEqual([{ chatId: 1, turnId: activeTurns.get(1)!.turnId }]);

    // Release chat 1's held lease (acknowledging stop) and finish chat 3.
    const t1 = activeTurns.get(1)!;
    activeTurns.delete(1);
    t1.gate.resolve('stopped');
    const t3 = activeTurns.get(3)!;
    activeTurns.delete(3);
    t3.gate.resolve('done');
    await flush();

    // Critical assertions: queued chat 2 was NEVER sent, unrelated chat 3 completed cleanly.
    expect(sendCounts.get(2) ?? 0).toBe(0);
    expect(dispatcher.get(d1)!.rows.map((r) => [r.chatId, r.phase])).toEqual([
      [1, 'cancelled'],
      [2, 'cancelled'],
    ]);
    expect(dispatcher.get(d2)!.rows.map((r) => [r.chatId, r.phase])).toEqual([[3, 'done']]);

    // Revisions strictly monotonic across all emissions.
    for (let i = 1; i < emitted.length; i++) {
      expect(emitted[i]!.revision).toBeGreaterThan(emitted[i - 1]!.revision);
    }
  });

  it('retries one failed recipient via CAS without touching completed recipients and ignores delayed prior-attempt callbacks', async () => {
    const chats = new Map<number, BroadcastRecipientInfo>([
      [1, { chatId: 1, projectId: 1, title: 'Alpha', provider: 'claude', cwd: 'C:\\A', paused: false }],
      [2, { chatId: 2, projectId: 2, title: 'Beta', provider: 'codex', cwd: 'C:\\B', paused: false }],
    ]);

    const sendCounts = new Map<number, number>();
    const attemptGates: Deferred<OwnedTurnOutcome>[] = [];
    let seq = 0;

    const dispatcher = new BroadcastDispatcher({
      lookupChat: (id) => chats.get(id) ?? null,
      isChatBusy: () => false,
      canonicalizePath: (d) => d.toLowerCase(),
      startOwnedTurn: async (chatId): Promise<OwnedTurnHandle> => {
        sendCounts.set(chatId, (sendCounts.get(chatId) ?? 0) + 1);
        const gate = deferred<OwnedTurnOutcome>();
        attemptGates.push(gate);
        const turnId = `t-${++seq}`;
        if (chatId === 1) {
          gate.resolve('done');
        } else if (sendCounts.get(chatId) === 1) {
          // Simulate attempt 1 failing cleanly.
          gate.resolve({ kind: 'error', reason: 'rate limit' });
        }
        return { turnId, done: gate.promise };
      },
      interruptOwnedTurn: async () => undefined,
      emit: () => undefined,
    });

    const d = '33333333-3333-4333-8333-333333333333';
    dispatcher.start({ dispatchId: d, chatIds: [1, 2, 1], text: 'Check build' });
    await flush();

    // Duplicate recipient 1 collapsed; chat 1 done, chat 2 failed.
    expect(dispatcher.get(d)!.rows.map((r) => [r.chatId, r.phase, r.attempt])).toEqual([
      [1, 'done', 1],
      [2, 'failed', 1],
    ]);
    expect(sendCounts.get(1)).toBe(1);
    expect(sendCounts.get(2)).toBe(1);

    // Retry ONLY chat 2 (attempt 1 -> 2).
    dispatcher.retry({ dispatchId: d, chatId: 2, attempt: 1 });
    await flush();
    expect(sendCounts.get(1)).toBe(1); // Completed recipient untouched!
    expect(sendCounts.get(2)).toBe(2);
    expect(dispatcher.get(d)!.rows.find((r) => r.chatId === 2)).toMatchObject({ phase: 'streaming', attempt: 2 });

    // Stale CAS retry with old attempt 1 must throw.
    expect(() => dispatcher.retry({ dispatchId: d, chatId: 2, attempt: 1 })).toThrow(/out of date/i);

    // Resolving attempt 2 succeeds.
    attemptGates[attemptGates.length - 1]!.resolve('done');
    await flush();
    expect(dispatcher.get(d)!.rows.find((r) => r.chatId === 2)).toMatchObject({ phase: 'done', attempt: 2 });
    expect(sendCounts.get(1)).toBe(1);
  });

  it('handles idempotency, conflicting dispatchId, missing/paused recipients, busy ordinary chats, and restart reporting', async () => {
    let chat1OrdinaryBusy = true;
    const chats = new Map<number, BroadcastRecipientInfo>([
      [1, { chatId: 1, projectId: 1, title: 'BusyOne', provider: 'claude', cwd: 'C:\\One', paused: false }],
      [2, { chatId: 2, projectId: 1, title: 'PausedOne', provider: 'codex', cwd: 'C:\\Two', paused: true }],
    ]);

    const startSpy = vi.fn(async () => ({ turnId: 't-1', done: Promise.resolve('done' as const) }));
    const interruptSpy = vi.fn(async () => undefined);
    const saved: BroadcastSnapshot[][] = [];

    const dispatcher = new BroadcastDispatcher({
      lookupChat: (id) => chats.get(id) ?? null,
      isChatBusy: (id) => (id === 1 ? chat1OrdinaryBusy : false),
      canonicalizePath: (d) => d.toLowerCase(),
      startOwnedTurn: startSpy,
      interruptOwnedTurn: interruptSpy,
      emit: () => undefined,
      savePersisted: (snaps) => saved.push(snaps),
    });

    const d = '44444444-4444-4444-8444-444444444444';
    const s1 = dispatcher.start({ dispatchId: d, chatIds: [1, 2, 999], text: 'Ping' });
    // Idempotent duplicate start returns existing state.
    const s2 = dispatcher.start({ dispatchId: d, chatIds: [1, 2, 999], text: 'Ping' });
    expect(s2.dispatchId).toBe(s1.dispatchId);
    // Conflicting payload with same dispatchId throws.
    expect(() => dispatcher.start({ dispatchId: d, chatIds: [1], text: 'Different' })).toThrow(/different/i);

    await flush();
    // Chat 1 waits cleanly while ordinary turn is busy (never interrupted); chat 2 paused; chat 999 missing.
    expect(startSpy).not.toHaveBeenCalled();
    expect(interruptSpy).not.toHaveBeenCalled();
    expect(dispatcher.get(d)!.rows.map((r) => [r.chatId, r.phase])).toEqual([
      [1, 'queued'],
      [2, 'failed'],
      [999, 'failed'],
    ]);

    // Simulate process restart while chat 1 is still queued: rehydrated explicitly as failed, NO auto-replay.
    const restartStartSpy = vi.fn(async () => ({ turnId: 'never', done: Promise.resolve('done' as const) }));
    const restarted = new BroadcastDispatcher({
      lookupChat: (id) => chats.get(id) ?? null,
      isChatBusy: () => false,
      startOwnedTurn: restartStartSpy,
      interruptOwnedTurn: async () => undefined,
      emit: () => undefined,
      loadPersisted: () => saved[saved.length - 1] ?? [],
    });
    await flush();
    expect(restartStartSpy).not.toHaveBeenCalled();
    expect(restarted.get(d)!.rows[0]).toMatchObject({
      chatId: 1,
      phase: 'failed',
      reason: 'Nightport closed before this broadcast finished.',
    });

    // Meanwhile on the live instance, once the ordinary turn finishes, notifyChatIdle() dispatches chat 1.
    chat1OrdinaryBusy = false;
    dispatcher.notifyChatIdle();
    await flush();
    expect(startSpy).toHaveBeenCalledTimes(1);
    expect(dispatcher.get(d)!.rows[0]!.phase).toBe('done');
  });

  it('ignores stale revisions in renderer helper and the Team up pages use valid CSS tokens', () => {
    const rev5: BroadcastSnapshot = {
      dispatchId: '55555555-5555-4555-8555-555555555555',
      text: 'Hello',
      revision: 5,
      createdAt: 1,
      updatedAt: 5,
      rows: [],
    };
    const rev3: BroadcastSnapshot = { ...rev5, revision: 3 };
    const rev6: BroadcastSnapshot = { ...rev5, revision: 6 };
    expect(applyBroadcastRevision(rev5, rev3)).toBe(rev5);
    expect(applyBroadcastRevision(rev5, rev5)).toBe(rev5);
    expect(applyBroadcastRevision(rev5, rev6)).toBe(rev6);

    // The stylesheets of every Team up page.
    const dir = path.join(process.cwd(), 'src/pages/team');
    const css = readdirSync(dir)
      .filter((f) => f.endsWith('.css'))
      .map((f) => readFileSync(path.join(dir, f), 'utf8'))
      .join('\n');
    const styles = readFileSync(path.join(process.cwd(), 'src/styles.css'), 'utf8');
    const defined = new Set([...styles.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((m) => m[1]));
    const used = [...css.matchAll(/var\((--[a-z0-9-]+)\)/gi)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(0);
    for (const token of used) {
      expect(defined.has(token), `Undefined CSS token ${token}`).toBe(true);
    }
    expect(css).not.toMatch(/transition:\s*all\b/i);
  });

  it('never evicts an active dispatch after 20+ subsequent dispatches so Stop All keeps control', async () => {
    const chats = new Map<number, BroadcastRecipientInfo>([
      [1, { chatId: 1, projectId: 1, title: 'LongRunning', provider: 'claude', cwd: 'C:\\Long', paused: false }],
      [2, { chatId: 2, projectId: 2, title: 'Quick', provider: 'codex', cwd: 'C:\\Quick', paused: false }],
    ]);
    const longGate = deferred<OwnedTurnOutcome>();
    const interrupted: { chatId: number; turnId: string }[] = [];

    const dispatcher = new BroadcastDispatcher({
      lookupChat: (id) => chats.get(id) ?? null,
      isChatBusy: () => false,
      canonicalizePath: (d) => d.toLowerCase(),
      startOwnedTurn: async (chatId) => {
        if (chatId === 1) return { turnId: 'long-turn', done: longGate.promise };
        return { turnId: `q-${Math.random()}`, done: Promise.resolve('done') };
      },
      interruptOwnedTurn: async (chatId, turnId) => {
        interrupted.push({ chatId, turnId });
      },
      emit: () => undefined,
    });

    const firstId = '00000000-0000-4000-8000-000000000001';
    let clock = 1000;
    let persistedStore: BroadcastSnapshot[] = [];
    const dispatcherWithSave = new BroadcastDispatcher({
      lookupChat: (id) => chats.get(id) ?? null,
      isChatBusy: () => false,
      now: () => ++clock,
      canonicalizePath: (d) => d.toLowerCase(),
      startOwnedTurn: async (chatId) => {
        if (chatId === 1) return { turnId: 'long-turn', done: longGate.promise };
        return { turnId: `q-${Math.random()}`, done: Promise.resolve('done') };
      },
      interruptOwnedTurn: async (chatId, turnId) => {
        interrupted.push({ chatId, turnId });
      },
      emit: () => undefined,
      savePersisted: (snaps) => {
        persistedStore = snaps;
      },
    });

    dispatcherWithSave.start({ dispatchId: firstId, chatIds: [1], text: 'Hold lease' });
    await flush();
    expect(dispatcherWithSave.get(firstId)!.rows[0]!.phase).toBe('streaming');

    // Run 25 subsequent completed dispatches while firstId is still streaming.
    for (let i = 2; i <= 26; i++) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      dispatcherWithSave.start({ dispatchId: id, chatIds: [2], text: `Quick #${i}` });
      await flush();
    }

    // Restart TWICE against the same read/write store with no intervening dispatch:
    // firstId MUST still report interruption after both restarts, with 0 provider sends!
    const restartStartSpy = vi.fn(async () => ({ turnId: 'never', done: Promise.resolve('done' as const) }));
    const restarted1 = new BroadcastDispatcher({
      lookupChat: (id) => chats.get(id) ?? null,
      isChatBusy: () => false,
      now: () => ++clock,
      startOwnedTurn: restartStartSpy,
      interruptOwnedTurn: async () => undefined,
      emit: () => undefined,
      loadPersisted: () => persistedStore,
      savePersisted: (snaps) => {
        persistedStore = snaps;
      },
    });
    await flush();
    expect(restartStartSpy).not.toHaveBeenCalled();
    expect(restarted1.get(firstId)?.rows[0]).toMatchObject({
      chatId: 1,
      phase: 'failed',
      reason: 'Nightport closed before this broadcast finished.',
    });
    restarted1.dispose();

    const restarted2 = new BroadcastDispatcher({
      lookupChat: (id) => chats.get(id) ?? null,
      isChatBusy: () => false,
      now: () => ++clock,
      startOwnedTurn: restartStartSpy,
      interruptOwnedTurn: async () => undefined,
      emit: () => undefined,
      loadPersisted: () => persistedStore,
      savePersisted: (snaps) => {
        persistedStore = snaps;
      },
    });
    await flush();
    expect(restartStartSpy).not.toHaveBeenCalled();
    expect(restarted2.get(firstId)?.rows[0]).toMatchObject({
      chatId: 1,
      phase: 'failed',
      reason: 'Nightport closed before this broadcast finished.',
    });
    restarted2.dispose();

    // And on the live instance, firstId is still tracked and stoppable by ID!
    expect(dispatcherWithSave.get(firstId)).not.toBeNull();
    dispatcherWithSave.stop(firstId);
    expect(interrupted).toEqual([{ chatId: 1, turnId: 'long-turn' }]);
    longGate.resolve('stopped');
    await flush();
    expect(dispatcherWithSave.get(firstId)!.rows[0]!.phase).toBe('cancelled');
    dispatcherWithSave.dispose();
    dispatcher.dispose();
  });

  it('respects pre-existing ResourceLockManager leases (including cleanup holds) and never launches a row cancelled before release', async () => {
    const sharedLocks = new ResourceLockManager();
    const chats = new Map<number, BroadcastRecipientInfo>([
      [
        1,
        { chatId: 1, projectId: 1, title: 'Builder', provider: 'claude', cwd: 'C:\\Work\\SharedRepo', paused: false },
      ],
    ]);

    // External holder (e.g. Studio/Android playtest cleanup) holds a lock on the same worktree path.
    const ext = sharedLocks.acquire('android', {
      chatId: 99,
      holderLabel: 'Playtester',
      worktreePath: 'c:/work/sharedrepo/',
    });
    expect(ext.ok).toBe(true);
    if (!ext.ok) throw new Error('expected lock');
    sharedLocks.setCleanupHold('android', 99, true, ext.generation);

    const startSpy = vi.fn(async () => ({ turnId: 'never', done: Promise.resolve('done' as const) }));
    const noteTypedSpy = vi.fn();

    const dispatcher = new BroadcastDispatcher({
      lookupChat: (id) => chats.get(id) ?? null,
      isChatBusy: () => false,
      locks: sharedLocks,
      canonicalizePath: (d) => d.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase(),
      startOwnedTurn: async (chatId, text) => {
        noteTypedSpy(chatId, text);
        return startSpy();
      },
      interruptOwnedTurn: async () => undefined,
      emit: () => undefined,
    });

    const d = '66666666-6666-4666-8666-666666666666';
    dispatcher.start({ dispatchId: d, chatIds: [1], text: 'Do not run while locked' });
    await flush();
    expect(startSpy).not.toHaveBeenCalled();
    expect(noteTypedSpy).not.toHaveBeenCalled();
    expect(dispatcher.get(d)!.rows[0]!.phase).toBe('queued');

    // Stop All before external lock releases, then release external lock -> cancelled row NEVER starts or gets attribution.
    dispatcher.stop(d);
    expect(dispatcher.get(d)!.rows[0]!.phase).toBe('cancelled');
    sharedLocks.setCleanupHold('android', 99, false, ext.generation);
    sharedLocks.release('android', 99, ext.generation);
    await flush();

    expect(startSpy).not.toHaveBeenCalled();
    expect(noteTypedSpy).not.toHaveBeenCalled();
    expect(dispatcher.get(d)!.rows[0]!.phase).toBe('cancelled');
    dispatcher.dispose();
  });

  it("asks for a folder's real path once a round, however many chats share it, and again in the next", async () => {
    const cwd = 'C:\\Work\\SharedRepo';
    const lookup = (chatId: number) => ({ chatId, projectId: 1, title: 'B', provider: 'claude', cwd, paused: false });
    const asked: string[] = [];
    const first = deferred<OwnedTurnOutcome>();
    const dispatcher = new BroadcastDispatcher({
      lookupChat: (id) => lookup(id) as BroadcastRecipientInfo,
      isChatBusy: () => false,
      canonicalizePath: (d) => (asked.push(d), d.toLowerCase()),
      startOwnedTurn: async () => ({ turnId: 't', done: first.promise }),
      interruptOwnedTurn: async () => undefined,
      emit: () => undefined,
    });
    dispatcher.start({ dispatchId: '77777777-7777-4777-8777-777777777777', chatIds: [1, 2, 3, 4], text: 'Go' });
    await flush();
    // Its locks change as the first one starts, which is a round more. The locks name the real path as well.
    const rounds = asked.filter((d) => d === cwd).length;
    expect(rounds).toBeLessThanOrEqual(2);
    first.resolve('done');
    await flush(40);
    expect(asked.filter((d) => d === cwd).length).toBeGreaterThan(rounds);
    dispatcher.dispose();
  });

  it('marks synchronous provider errors as failed (never done) through real ChatManager.startOwnedTurn', async () => {
    const db = openDatabase(':memory:');
    const store = new Store(db);
    const history = new History(db);
    const project = store.addProject('C:\\code\\demo', 'demo');
    const chat = store.createChat(project.id, 'SyncFail', 'claude');

    const syncFailProvider: Provider = {
      id: 'claude',
      models: async () => [],
      start: (opts) => ({
        alive: true,
        send: () => {
          opts.onEvent({ kind: 'error', message: 'Immediate 401 auth failure' });
          opts.onEvent({ kind: 'done', reason: 'error', isError: true });
        },
        interrupt: async () => undefined,
        answerPermission: () => false,
        setModel: async () => undefined,
        setEffort: async () => undefined,
        setPermissionMode: async () => undefined,
        rewind: async () => ({ canRewind: false, error: null, filesChanged: [], insertions: 0, deletions: 0 }),
        close: () => undefined,
      }),
    };

    const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
    const manager = new ChatManager({
      store,
      history,
      providers: { claude: syncFailProvider },
      emit: () => undefined,
      notify: () => undefined,
      log,
      preamble: () => '',
      denyRules: () => [],
      reviewDiff: async () => '',
    });

    const dispatcher = new BroadcastDispatcher({
      lookupChat: (id) => {
        const c = store.getChat(id);
        return {
          chatId: c.id,
          projectId: c.projectId,
          title: c.title,
          provider: c.provider,
          cwd: manager.cwdFor(c.id),
          paused: false,
        };
      },
      isChatBusy: (id) => manager.isBusy(id),
      startOwnedTurn: (id, text) => manager.startOwnedTurn(id, text),
      interruptOwnedTurn: (id, turnId) => manager.interruptOwnedTurn(id, turnId),
      emit: () => undefined,
    });

    const d = '77777777-7777-4777-8777-777777777777';
    dispatcher.start({ dispatchId: d, chatIds: [chat.id], text: 'Trigger sync fail' });
    await flush(12);

    expect(dispatcher.get(d)!.rows[0]).toMatchObject({
      chatId: chat.id,
      phase: 'failed',
      reason: 'Immediate 401 auth failure',
    });

    dispatcher.dispose();
    manager.closeAll();
    db.close();
  });

  it('records user-typed attribution only when all eligibility checks pass (0 on budget rejection, 1 on launch)', async () => {
    const db = openDatabase(':memory:');
    const store = new Store(db);
    const history = new History(db);
    const project = store.addProject('C:\\code\\demo', 'demo');
    const blockedChat = store.createChat(project.id, 'Blocked', 'claude');
    const okChat = store.createChat(project.id, 'Allowed', 'claude');

    const okProvider: Provider = {
      id: 'claude',
      models: async () => [],
      start: (opts) => ({
        alive: true,
        send: () => {
          opts.onEvent({ kind: 'done', reason: 'done', isError: false });
        },
        interrupt: async () => undefined,
        answerPermission: () => false,
        setModel: async () => undefined,
        setEffort: async () => undefined,
        setPermissionMode: async () => undefined,
        rewind: async () => ({ canRewind: false, error: null, filesChanged: [], insertions: 0, deletions: 0 }),
        close: () => undefined,
      }),
    };

    const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
    const manager = new ChatManager({
      store,
      history,
      providers: { claude: okProvider },
      emit: () => undefined,
      notify: () => undefined,
      log,
      preamble: () => '',
      denyRules: () => [],
      budgetGuard: (id) => (id === blockedChat.id ? 'Project is over its budget cap.' : null),
      reviewDiff: async () => '',
    });

    const attributed: { chatId: number; text: string }[] = [];
    const dispatcher = new BroadcastDispatcher({
      lookupChat: (id) => {
        const c = store.getChat(id);
        return {
          chatId: c.id,
          projectId: c.projectId,
          title: c.title,
          provider: c.provider,
          cwd: id === blockedChat.id ? 'C:\\code\\a' : 'C:\\code\\b',
          paused: false,
        };
      },
      isChatBusy: (id) => manager.isBusy(id),
      startOwnedTurn: (id, text) =>
        manager.startOwnedTurn(id, text, {
          onAccepted: () => attributed.push({ chatId: id, text }),
        }),
      interruptOwnedTurn: (id, turnId) => manager.interruptOwnedTurn(id, turnId),
      emit: () => undefined,
    });

    const d = '88888888-8888-4888-8888-888888888888';
    dispatcher.start({ dispatchId: d, chatIds: [blockedChat.id, okChat.id], text: 'Ship notes' });
    await flush(12);

    expect(dispatcher.get(d)!.rows.find((r) => r.chatId === blockedChat.id)).toMatchObject({
      phase: 'failed',
      reason: 'Project is over its budget cap.',
    });
    expect(dispatcher.get(d)!.rows.find((r) => r.chatId === okChat.id)).toMatchObject({
      phase: 'done',
    });
    expect(attributed).toEqual([{ chatId: okChat.id, text: 'Ship notes' }]);

    dispatcher.dispose();
    manager.closeAll();
    db.close();
  });

  it('redacts secrets before persisting dispatch snapshots and preserves folder names on rows', async () => {
    const persisted: BroadcastSnapshot[][] = [];
    const secret = ['sk', 'ant', 'api03', '9876543210abcdefghijkl'].join('-');
    const dispatcher = new BroadcastDispatcher({
      lookupChat: (id) =>
        id === 1
          ? {
              chatId: 1,
              projectId: 1,
              title: 'Design',
              folderName: 'Core',
              provider: 'claude',
              cwd: '/a',
              paused: false,
            }
          : null,
      isChatBusy: () => false,
      startOwnedTurn: async () => ({ turnId: 't1', done: Promise.resolve('done') }),
      interruptOwnedTurn: async () => undefined,
      emit: () => undefined,
      savePersisted: (snaps) => persisted.push(snaps),
    });

    const id = '99999999-9999-4999-9999-999999999999';
    dispatcher.start({ dispatchId: id, chatIds: [1], text: `Rotate key ${secret} cleanly` });
    await flush();

    const saved = persisted.at(-1)?.find((s) => s.dispatchId === id);
    expect(saved).toBeDefined();
    expect(saved!.text).not.toContain('9876543210abcdefghijkl');
    expect(saved!.text).toContain('[REDACTED]');
    expect(saved!.rows[0]?.folderName).toBe('Core');
    dispatcher.dispose();
  });
});

describe('when each picked chat starts', () => {
  const chat = (
    chatId: number,
    projectId: number,
    more: { branch?: string; busy?: boolean; paused?: boolean } = {},
  ) => ({
    chatId,
    projectId,
    branch: more.branch ?? null,
    busy: more.busy ?? false,
    paused: more.paused ?? false,
  });

  it('one after the other in the same folder, together everywhere else', () => {
    const all = [
      chat(1, 1),
      chat(2, 1),
      chat(3, 2),
      chat(4, 1, { branch: 'try' }),
      chat(5, 1),
      chat(6, 2, { paused: true }),
    ];
    expect([...startOrder([1, 2, 3, 4, 5, 6], all)]).toEqual([
      [1, { when: 'now' }],
      [2, { when: 'after', chatId: 1 }],
      [3, { when: 'now' }],
      [4, { when: 'now' }],
      [5, { when: 'after', chatId: 2 }],
      [6, { when: 'paused' }],
    ]);
    expect(startOrder([2, 1], all).get(1)).toEqual({ when: 'after', chatId: 2 });
    expect(startOrder([1], [chat(1, 1, { busy: true })]).get(1)).toEqual({ when: 'busy' });
  });
});

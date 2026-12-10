import { describe, expect, it } from 'vitest';
import { ResourceLockManager } from '../../electron/chat/resource-lock';
import { contract } from '../../electron/ipc/contract';

describe('ResourceLockManager', () => {
  it('allows one holder at a time, refuses a second chat with the holder name, and never queues auto-runs', () => {
    let clock = 1000;
    const mgr = new ResourceLockManager({ now: () => (clock += 10) });
    const events: string[] = [];
    mgr.subscribe((list) => {
      const s = list.find((x) => x.resource === 'studio');
      events.push(`${s?.state ?? 'none'}:${s?.holderChatId ?? 'null'}:w=${s?.waitingChatIds.join(',') ?? ''}`);
    });

    const first = mgr.acquire('studio', {
      chatId: 10,
      holderLabel: 'Playtester',
      gameId: 'stack-market',
      gameName: 'Stack Market',
      note: 'Codex playtesting',
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.generation).toBe(1);
    expect(first.lease.state).toBe('held');
    expect(first.lease.holderChatId).toBe(10);

    // Second chat is refused immediately with the first chat's label and marked waiting
    const second = mgr.acquire('studio', {
      chatId: 20,
      holderLabel: 'Builder',
      gameId: 'stack-market',
    });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.reason).toBe('Studio is busy: Playtester is using it');
    expect(second.holderChatId).toBe(10);
    expect(second.holderLabel).toBe('Playtester');
    expect(mgr.get('studio').waitingChatIds).toEqual([20]);

    // When the first chat releases, the lock becomes free (second chat is NOT auto-granted)
    expect(mgr.release('studio', 10, 1)).toBe(true);
    const afterRelease = mgr.get('studio');
    expect(afterRelease.state).toBe('free');
    expect(afterRelease.holderChatId).toBeNull();
    // Second chat must explicitly ask again
    const retry = mgr.acquire('studio', { chatId: 20, holderLabel: 'Builder' });
    expect(retry.ok).toBe(true);
    if (retry.ok) {
      expect(retry.generation).toBe(2);
      expect(retry.lease.holderChatId).toBe(20);
      expect(retry.lease.waitingChatIds).toEqual([]);
    }
    expect(events.length).toBeGreaterThanOrEqual(4);
  });

  it('releases on turn end or stop, but holds through cleanup until cleanup completes', () => {
    const mgr = new ResourceLockManager();
    const got = mgr.acquire('studio', { chatId: 5, holderLabel: 'Playtester' });
    expect(got.ok).toBe(true);
    if (!got.ok) return;

    // Hold through playtest cleanup
    expect(mgr.setCleanupHold('studio', 5, true, got.generation)).toBe(true);
    // Normal turn end does NOT release while cleanup hold is active
    expect(mgr.releaseForChat(5)).toBe(0);
    expect(mgr.get('studio').state).toBe('held');

    // Finishing cleanup + turn end releases it
    expect(mgr.setCleanupHold('studio', 5, false, got.generation)).toBe(true);
    expect(mgr.releaseForChat(5)).toBe(1);
    expect(mgr.get('studio').state).toBe('free');

    // Forced stop (the user stops the chat) frees even during cleanup
    const got2 = mgr.acquire('studio', { chatId: 5, holderLabel: 'Playtester' });
    expect(got2.ok).toBe(true);
    mgr.setCleanupHold('studio', 5, true);
    expect(mgr.releaseForChat(5, { force: true })).toBe(1);
    expect(mgr.get('studio').state).toBe('free');
  });

  it('blocks acquisition while reconciling after timeout/disconnect until verified or owner forces release', () => {
    const mgr = new ResourceLockManager();
    const got = mgr.acquire('studio', { chatId: 1, holderLabel: 'Playtester' });
    expect(got.ok).toBe(true);

    mgr.markReconciling('studio', 'Studio MCP disconnected mid-playtest');
    expect(mgr.get('studio').state).toBe('reconciling');

    // Neither the original holder nor another chat can acquire while reconciling
    const blocked = mgr.acquire('studio', { chatId: 2, holderLabel: 'Builder' });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.state).toBe('reconciling');
      expect(blocked.reason).toContain('Studio MCP disconnected mid-playtest');
    }

    // Failed reconcile keeps it blocked
    mgr.completeReconcile('studio', { ok: false, reason: 'Studio still running Play' });
    expect(mgr.get('studio').state).toBe('reconciling');
    expect(mgr.acquire('studio', { chatId: 2, holderLabel: 'Builder' }).ok).toBe(false);

    // Owner forceRelease frees it and bumps generation so stale lease tokens fail
    const forced = mgr.forceRelease('studio', 'Owner takeover');
    expect(forced.state).toBe('free');
    if (got.ok) expect(mgr.isLeaseValid('studio', 1, got.generation)).toBe(false);

    // Successful reconcile path also frees it
    mgr.acquire('studio', { chatId: 2, holderLabel: 'Builder' });
    mgr.markReconciling('studio', 'Timed out');
    mgr.completeReconcile('studio', { ok: true });
    expect(mgr.get('studio').state).toBe('free');
  });

  it('ignores stale generation releases and exposes no renderer IPC to acquire a lock', () => {
    const mgr = new ResourceLockManager();
    const a = mgr.acquire('studio', { chatId: 1, holderLabel: 'Playtester' });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(mgr.release('studio', 1, a.generation + 99)).toBe(false);
    expect(mgr.get('studio').state).toBe('held');
    expect(mgr.release('studio', 2, a.generation)).toBe(false);
    expect(mgr.release('studio', 1, a.generation)).toBe(true);

    // IPC contract security check: renderer can observe or owner forceRelease, NEVER acquire/grant
    const lockChannels = Object.keys(contract).filter((k) => k.startsWith('locks:'));
    expect(lockChannels.sort()).toEqual(['locks:forceRelease', 'locks:get', 'locks:list']);
  });
});

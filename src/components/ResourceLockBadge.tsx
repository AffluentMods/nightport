import { useEffect, useState } from 'react';
import type { ResourceLockSnapshot } from '../../electron/shared/types';
import { api, unwrap } from '../api';

export function ResourceLockBadge({
  resource = 'studio',
  onOpenChat,
  allowTakeover = false,
}: {
  resource?: string;
  onOpenChat?(chatId: number): void;
  allowTakeover?: boolean;
}) {
  const [lock, setLock] = useState<ResourceLockSnapshot | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const key = resource.trim().toLowerCase();
    void unwrap(api.locks.get({ resource: key }))
      .then((snap) => alive && setLock(snap))
      .catch(() => undefined);
    const off = api.locks.onChanged((list) => {
      const found = list.find((l) => l.resource === key);
      if (found) setLock(found);
      else
        setLock({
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
        });
    });
    return () => {
      alive = false;
      off();
    };
  }, [resource]);

  const title = resource.length ? resource[0]!.toUpperCase() + resource.slice(1) : resource;
  const state = lock?.state ?? 'free';

  const forceRelease = async () => {
    setBusy(true);
    try {
      const next = await unwrap(api.locks.forceRelease({ resource, reason: 'Released by owner' }));
      setLock(next);
    } finally {
      setBusy(false);
    }
  };

  if (state === 'free') {
    return (
      <span className="resource-lock free" data-testid={`lock-badge-${resource}`}>
        <i className="resource-lock-dot" aria-hidden="true" />
        <span>{title}: free</span>
      </span>
    );
  }

  if (state === 'reconciling') {
    return (
      <span className="resource-lock reconciling" data-testid={`lock-badge-${resource}`}>
        <i className="resource-lock-dot" aria-hidden="true" />
        <span>
          {title}: checking state{lock?.reconcileReason ? ` (${lock.reconcileReason})` : ''}
        </span>
        {allowTakeover && (
          <button
            type="button"
            className="ghost small"
            disabled={busy}
            onClick={() => void forceRelease()}
            data-testid={`lock-release-${resource}`}
          >
            Take over
          </button>
        )}
      </span>
    );
  }

  const label = [lock?.gameName, lock?.note || lock?.holderLabel].filter(Boolean).join(' · ');
  return (
    <span className="resource-lock busy" data-testid={`lock-badge-${resource}`}>
      <i className="resource-lock-dot" aria-hidden="true" />
      {lock?.holderChatId !== null && lock?.holderChatId !== undefined && onOpenChat ? (
        <button
          type="button"
          className="resource-lock-open"
          onClick={() => onOpenChat(lock.holderChatId!)}
          title="Open the chat currently holding this resource"
        >
          {title}: {label || `Chat ${lock.holderChatId}`}
        </button>
      ) : (
        <span>
          {title}: {label || 'busy'}
        </span>
      )}
      {allowTakeover && (
        <button
          type="button"
          className="ghost small"
          disabled={busy}
          onClick={() => void forceRelease()}
          data-testid={`lock-release-${resource}`}
        >
          Release
        </button>
      )}
    </span>
  );
}

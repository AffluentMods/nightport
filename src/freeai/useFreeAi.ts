// The free AI's status, one for the whole window, and what can be done with it.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { FreeAiSize, FreeAiStatus } from '../../electron/shared/free-ai';
import type { Result } from '../../electron/shared/types';
import { api, unwrap } from '../api';

let now: FreeAiStatus | null = null;
let off: (() => void) | null = null;
const listeners = new Set<() => void>();

function put(next: FreeAiStatus): void {
  now = next;
  for (const l of listeners) l();
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  off ??= api.freeAi.onChanged(put);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    off?.();
    off = null;
  };
}

export interface FreeAiActions {
  get(size: FreeAiSize): void;
  pause(): void;
  resume(): void;
  cancel(): void;
  remove(size: FreeAiSize): void;
  checkNewer(): void;
  update(): void;
  openPage(): void;
  look(): void;
}

export function useFreeAi(): {
  /** Null until the computer was looked at. */
  status: FreeAiStatus | null;
  /** A press waits for its answer. */
  busy: boolean;
  /** Why the last press did nothing, in plain words. */
  error: string | null;
  act: FreeAiActions;
} {
  const status = useSyncExternalStore(subscribe, () => now);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback((call: () => Promise<Result<FreeAiStatus | null>>) => {
    setBusy(true);
    setError(null);
    unwrap(call())
      .then((s) => s && put(s))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  }, []);
  const [act] = useState<FreeAiActions>(() => ({
    get: (size) => run(() => api.freeAi.get({ size })),
    pause: () => run(() => api.freeAi.pause()),
    resume: () => run(() => api.freeAi.resume()),
    cancel: () => run(() => api.freeAi.cancel()),
    remove: (size) => run(() => api.freeAi.remove({ size })),
    checkNewer: () => run(() => api.freeAi.checkNewer()),
    update: () => run(() => api.freeAi.update()),
    openPage: () => run(() => api.freeAi.openPage()),
    look: () => run(() => api.freeAi.look()),
  }));

  useEffect(() => act.look(), [act]);
  return { status, busy, error, act };
}

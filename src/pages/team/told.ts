// How a message told to several chats stands, in words, and the newest state of it.
import type { BroadcastPhase, BroadcastSnapshot } from '../../../electron/shared/broadcast';
import type { WorkState } from '../../ui';

export const PHASE: Record<BroadcastPhase, { state: WorkState; words: string }> = {
  queued: { state: 'waiting', words: 'Waits its turn' },
  streaming: { state: 'working', words: 'Working' },
  done: { state: 'finished', words: 'Finished' },
  failed: { state: 'failed', words: 'Failed' },
  cancelled: { state: 'failed', words: 'Stopped' },
};

/** "2 of 3 chats have finished." */
export function toldWords(snap: BroadcastSnapshot): string {
  const done = snap.rows.filter((r) => r.phase === 'done').length;
  const all = snap.rows.length;
  const bad = snap.rows.filter((r) => r.phase === 'failed' || r.phase === 'cancelled').length;
  const head =
    done === all
      ? all === 1
        ? 'It has finished.'
        : all === 2
          ? 'Both have finished.'
          : `All ${all} have finished.`
      : `${done} of ${all} ${all === 1 ? 'chat has' : 'chats have'} finished.`;
  return bad ? `${head} ${bad} didn't get through.` : head;
}

/** Never an older state over a newer one: each has a number that only goes up. */
export function applyBroadcastRevision(
  current: BroadcastSnapshot | null,
  incoming: BroadcastSnapshot,
): BroadcastSnapshot {
  if (!current || current.dispatchId !== incoming.dispatchId)
    return current && incoming.revision < current.revision ? current : incoming;
  return incoming.revision > current.revision ? incoming : current;
}

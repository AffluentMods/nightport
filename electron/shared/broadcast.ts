// Shared types for Broadcast Mode (multi-chat dispatch with live delivery strip and Stop All).
// Product-neutral so another app on the same core can reuse them directly.
import type { ProviderId } from './types';

export type BroadcastPhase = 'queued' | 'streaming' | 'done' | 'failed' | 'cancelled';

export interface BroadcastRow {
  chatId: number;
  projectId: number;
  title: string;
  /** Sidebar folder or project name so same-named recipients stay distinguishable on the strip. */
  folderName?: string | null;
  provider: ProviderId;
  /** Starts at 1; increments on each manual retry. */
  attempt: number;
  phase: BroadcastPhase;
  /** Optional display-safe reason for failed or cancelled rows (never raw secrets or stack traces). */
  reason?: string;
  updatedAt: number;
}

export interface BroadcastSnapshot {
  dispatchId: string;
  text: string;
  /** Strictly monotonic per dispatcher instance; renderer ignores snapshots with revision <= current. */
  revision: number;
  createdAt: number;
  updatedAt: number;
  rows: BroadcastRow[];
}

export interface BroadcastStartInput {
  dispatchId: string;
  chatIds: number[];
  text: string;
}

export interface BroadcastRetryInput {
  dispatchId: string;
  chatId: number;
  attempt: number;
}

export function isBroadcastActive(snap: BroadcastSnapshot): boolean {
  return snap.rows.some((r) => r.phase === 'queued' || r.phase === 'streaming');
}

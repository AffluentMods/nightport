// Coalesces high-frequency streaming `draft` events in the main process before crossing IPC,
// and suppresses `draft` / `draft-clear` traffic to the main renderer window for chats not on screen.
// Pure TypeScript (no Electron imports) so it can be unit-tested directly in Node.
import type { UiEvent } from '../shared/types';

export const MAIN_DRAFT_BATCH_MS = 48;

/** `seq`: the event's number, one higher than the last one's, whatever chat it is of. */
export type CoalescedDispatch = (chatId: number, event: UiEvent, forMainWindow: boolean, seq: number) => void;

export class DraftCoalescer {
  /** null = forward coalesced drafts for all chats; Set = only forward to mainWindow for listed chats. */
  private watched: Set<number> | null = null;
  private readonly buffered = new Map<number, string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;

  constructor(
    private readonly send: CoalescedDispatch,
    private readonly intervalMs = MAIN_DRAFT_BATCH_MS,
  ) {}

  private dispatch(chatId: number, event: UiEvent, forMainWindow: boolean): void {
    this.send(chatId, event, forMainWindow, ++this.seq);
  }

  /**
   * Called when a chat's state is read: sends the live text that is still kept back (the state has it),
   * and returns the number of the last event the state holds.
   */
  mark(chatId: number): number {
    this.flushOne(chatId);
    return this.seq;
  }

  /** Updates which chats the main renderer window is currently displaying live drafts for. */
  setWatched(chatIds: readonly number[] | null): void {
    this.watched = chatIds === null ? null : new Set(chatIds);
  }

  isWatched(chatId: number): boolean {
    return this.watched === null || this.watched.has(chatId);
  }

  push(chatId: number, event: UiEvent): void {
    if (event.kind === 'draft') {
      if (!event.text) return;
      this.buffered.set(chatId, (this.buffered.get(chatId) ?? '') + event.text);
      if (!this.timer) {
        this.timer = setTimeout(() => this.flushAll(), this.intervalMs);
        this.timer.unref?.();
      }
      return;
    }
    if (event.kind === 'draft-clear') {
      // Drop any unsent draft text for this chat; no need to send stale text right before clearing it.
      this.buffered.delete(chatId);
      this.dispatch(chatId, event, this.isWatched(chatId));
      return;
    }
    // Preserve strict ordering: flush any buffered draft for this chat before a structural event.
    this.flushOne(chatId);
    this.dispatch(chatId, event, true);
  }

  flushOne(chatId: number): void {
    const text = this.buffered.get(chatId);
    if (!text) return;
    this.buffered.delete(chatId);
    if (this.buffered.size === 0 && this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.dispatch(chatId, { kind: 'draft', text }, this.isWatched(chatId));
  }

  flushAll(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.buffered.size === 0) return;
    const entries = [...this.buffered.entries()];
    this.buffered.clear();
    for (const [chatId, text] of entries) {
      this.dispatch(chatId, { kind: 'draft', text }, this.isWatched(chatId));
    }
  }

  dispose(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.buffered.clear();
  }
}

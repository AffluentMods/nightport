export interface NeedsYouCounts {
  /** Questions of chats, each of them. */
  goAheads: number;
  deliverablesWaiting: number;
  handoffsWaiting: number;
  setupProposals: number;
  /** Huddles whose rounds are over: they wait for me to end them or keep talking. */
  huddlesWaiting: number;
  /** Notes an AI wants to remember. */
  notesWaiting: number;
  /** Chats whose AI gives no sign of life any more. */
  silentChats?: number;
}

/**
 * How many things wait for me. The one place it is added up: the sidebar's count, Home's sentence and its "See all",
 * and the Needs you page all use it, and the lists show every one of these.
 */
export function needsYouTotal(counts: NeedsYouCounts): number {
  return (
    counts.goAheads +
    counts.deliverablesWaiting +
    counts.handoffsWaiting +
    counts.setupProposals +
    counts.huddlesWaiting +
    counts.notesWaiting +
    (counts.silentChats ?? 0)
  );
}

/** Trailing-edge debouncer for frequent busy events so Needs you doesn't refetch on every chat tick. */
export function createBusyDebouncer(fn: () => void, delayMs = 250): { trigger(): void; cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    trigger() {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fn();
      }, delayMs);
    },
    cancel() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}

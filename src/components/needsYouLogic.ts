/** Total waiting items across all the Needs you sources, including pending setup proposals. */
export function needsYouTotal(counts: {
  goAheads: number;
  deliverablesWaiting: number;
  handoffsWaiting: number;
  setupProposals: number;
  /** Huddles whose rounds are over: they wait for me to end them or keep talking. */
  huddlesWaiting: number;
}): number {
  return (
    counts.goAheads +
    counts.deliverablesWaiting +
    counts.handoffsWaiting +
    counts.setupProposals +
    counts.huddlesWaiting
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

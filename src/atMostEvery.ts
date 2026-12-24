/**
 * Does something at once when asked, but at most once in `ms`; what was asked for meanwhile is done once more
 * at the end. Ten working chats report something several times a second.
 */
export function atMostEvery(ms: number, work: () => void): { ask(): void; stop(): void } {
  let last = -Infinity;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const run = () => {
    timer = null;
    last = performance.now();
    work();
  };
  return {
    ask() {
      if (timer) return;
      const wait = last + ms - performance.now();
      if (wait <= 0) run();
      else timer = setTimeout(run, wait);
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

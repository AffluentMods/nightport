// Lightweight renderer long-task monitor using Chromium's PerformanceObserver (zero polling).
// Records main-thread stalls >= 250 ms into a bounded ring buffer on window.__nightportPerfStalls
// so intermittent UI freezes can be diagnosed without guessing.

export interface RendererStall {
  durationMs: number;
  at: number;
  name: string;
}

const THRESHOLD_MS = 250;
const MAX_STALLS = 50;

let installed = false;

export function installRendererPerfMonitor(): void {
  if (installed || typeof PerformanceObserver === 'undefined') return;
  installed = true;
  const stalls: RendererStall[] = [];
  (window as unknown as { __nightportPerfStalls?: RendererStall[] }).__nightportPerfStalls = stalls;

  try {
    const obs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.duration < THRESHOLD_MS) continue;
        const stall: RendererStall = {
          durationMs: Math.round(entry.duration),
          at: Date.now(),
          name: entry.name || 'longtask',
        };
        stalls.push(stall);
        if (stalls.length > MAX_STALLS) stalls.shift();
        console.warn(`[nightport-perf] renderer stall ${stall.durationMs}ms (${stall.name})`);
      }
    });
    obs.observe({ entryTypes: ['longtask'] });
  } catch {
    // Environment does not support longtask entries.
  }
}

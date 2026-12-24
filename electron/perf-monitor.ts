// Lightweight main-process event-loop stall monitor.
// Samples event-loop drift every 100 ms (unref'd so it never keeps Node alive) and reports any
// freeze >= thresholdMs along with the active/recent operation and app context.
// Pure TypeScript (no Electron imports) so it can be unit-tested in Node.

export interface StallEvent {
  lagMs: number;
  at: number;
  activeOp: string | null;
  lastOp: string | null;
  lastOpMs: number | null;
  /** The longest operation since the last sample: what held things up, when it's near lagMs. */
  slowOp: string | null;
  slowOpMs: number | null;
  extra?: Record<string, unknown>;
}

export interface EventLoopMonitorOptions {
  /** Sampling interval in ms (default 100). */
  intervalMs?: number;
  /** Minimum drift in ms counted as a stall (default 250). */
  thresholdMs?: number;
  /** Max recent stalls retained in memory (default 50). */
  maxHistory?: number;
  /** Optional snapshot of live app state (e.g. busy chat count) attached when a stall fires. */
  context?(): Record<string, unknown>;
  /** Called whenever drift exceeds thresholdMs. */
  onStall?(event: StallEvent): void;
  /** Clock override for unit tests. */
  now?(): number;
}

export class EventLoopMonitor {
  private readonly intervalMs: number;
  private readonly thresholdMs: number;
  private readonly maxHistory: number;
  private readonly now: () => number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private expected = 0;
  private activeOp: string | null = null;
  private activeSince = 0;
  private lastOp: string | null = null;
  private lastOpMs: number | null = null;
  private slowOp: string | null = null;
  private slowOpMs: number | null = null;
  private readonly history: StallEvent[] = [];

  constructor(private readonly opts: EventLoopMonitorOptions = {}) {
    this.intervalMs = opts.intervalMs ?? 100;
    this.thresholdMs = opts.thresholdMs ?? 250;
    this.maxHistory = opts.maxHistory ?? 50;
    this.now = opts.now ?? (() => Date.now());
  }

  start(): void {
    if (this.timer) return;
    this.expected = this.now() + this.intervalMs;
    this.timer = setInterval(() => this.sample(), this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  /** Marks an operation as running so any stall that happens during or right after it names the culprit. */
  beginOp(name: string): () => void {
    const start = this.now();
    this.activeOp = name;
    this.activeSince = start;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const elapsed = Math.max(0, this.now() - start);
      if (this.activeOp === name) {
        this.activeOp = null;
        this.activeSince = 0;
      }
      this.lastOp = name;
      this.lastOpMs = elapsed;
      if (elapsed > (this.slowOpMs ?? -1)) {
        this.slowOp = name;
        this.slowOpMs = elapsed;
      }
    };
  }

  /** Runs a synchronous callback under an op label. */
  traceSync<T>(name: string, fn: () => T): T {
    const end = this.beginOp(name);
    try {
      return fn();
    } finally {
      end();
    }
  }

  /** Evaluates one heartbeat tick; exported as a method so tests can drive synthetic stalls deterministically. */
  sample(): StallEvent | null {
    const t = this.now();
    const lagMs = Math.round(t - this.expected);
    this.expected = t + this.intervalMs;
    const { slowOp, slowOpMs } = this;
    this.slowOp = null;
    this.slowOpMs = null;
    if (lagMs < this.thresholdMs) return null;
    const event: StallEvent = {
      lagMs,
      at: t,
      activeOp: this.activeOp,
      lastOp: this.lastOp,
      lastOpMs: this.activeOp ? Math.max(0, t - this.activeSince) : this.lastOpMs,
      slowOp,
      slowOpMs,
      ...(this.opts.context ? { extra: this.opts.context() } : {}),
    };
    this.history.push(event);
    if (this.history.length > this.maxHistory) this.history.shift();
    this.opts.onStall?.(event);
    return event;
  }

  recent(): readonly StallEvent[] {
    return this.history;
  }
}

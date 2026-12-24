// When to show a loading line or spinner, so it never flashes: nothing for the first 300 ms
// (most loads here are local and finish well before that), and once it is shown, at least 500 ms,
// so it can't blink on and straight off. While a load is under way and the line isn't up yet,
// the phase is 'pending': show nothing (the area keeps its place and says aria-busy). No Electron imports.
import { useEffect, useRef, useState } from 'react';

export type LoadingPhase = 'pending' | 'loader' | 'ready';

/** Before the loader shows. */
export const LOADER_DELAY_MS = 300;
/** How long the loader stays once it has shown. */
export const LOADER_MIN_MS = 500;

export interface LoaderClock {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

const DEFAULT_CLOCK: LoaderClock = {
  now: () => Date.now(),
  setTimer: (fn, ms) => window.setTimeout(fn, ms),
  clearTimer: (handle) => window.clearTimeout(handle as number),
};

/** The rule itself: told when loading starts and stops, says the phase and when it next changes. */
export class LoaderGate {
  private phase: LoadingPhase;
  private shownAt: number | null = null;
  private timer: unknown = null;

  constructor(
    loading: boolean,
    private readonly onChange: (phase: LoadingPhase) => void,
    private readonly clock: LoaderClock = DEFAULT_CLOCK,
    private readonly delayMs = LOADER_DELAY_MS,
    private readonly minMs = LOADER_MIN_MS,
  ) {
    this.phase = loading ? 'pending' : 'ready';
    if (loading) this.wait(this.delayMs, () => this.show());
  }

  get current(): LoadingPhase {
    return this.phase;
  }

  set(loading: boolean): void {
    if (loading) {
      if (this.phase === 'ready') {
        this.set_('pending');
        this.wait(this.delayMs, () => this.show());
      } else if (this.phase === 'loader') {
        // Started again while still holding: keep showing, no new hold to wait out.
        this.clear();
      }
      return;
    }
    if (this.phase === 'pending') {
      this.clear();
      this.set_('ready');
    } else if (this.phase === 'loader' && this.timer === null) {
      const left = this.minMs - (this.clock.now() - (this.shownAt ?? this.clock.now()));
      if (left <= 0) this.set_('ready');
      else this.wait(left, () => this.set_('ready'));
    }
  }

  dispose(): void {
    this.clear();
  }

  private show(): void {
    this.shownAt = this.clock.now();
    this.set_('loader');
  }

  private wait(ms: number, fn: () => void): void {
    this.clear();
    this.timer = this.clock.setTimer(() => {
      this.timer = null;
      fn();
    }, ms);
  }

  private clear(): void {
    if (this.timer !== null) this.clock.clearTimer(this.timer);
    this.timer = null;
  }

  private set_(phase: LoadingPhase): void {
    if (phase === this.phase) return;
    this.phase = phase;
    if (phase !== 'loader') this.shownAt = null;
    this.onChange(phase);
  }
}

/** The phase for a `loading` flag: 'pending' (show nothing yet), 'loader' (show the line) or 'ready'. */
export function useLoadingPhase(loading: boolean): LoadingPhase {
  const [phase, setPhase] = useState<LoadingPhase>(loading ? 'pending' : 'ready');
  const gate = useRef<LoaderGate | null>(null);
  useEffect(() => {
    const g = new LoaderGate(loading, setPhase);
    gate.current = g;
    setPhase(g.current);
    return () => {
      g.dispose();
      gate.current = null;
    };
    // The gate is made once; changes to `loading` go through set() below.
  }, []);
  useEffect(() => {
    gate.current?.set(loading);
  }, [loading]);
  return phase;
}

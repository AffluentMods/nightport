import { describe, expect, it } from 'vitest';
import { LoaderGate, type LoaderClock, type LoadingPhase } from '../../src/components/loadingPhase';

// A loading line never flashes: nothing for 300 ms, and once up, at least 500 ms.
function fakeClock() {
  let t = 0;
  let timers: { at: number; fn: () => void; id: number }[] = [];
  let next = 1;
  const clock: LoaderClock = {
    now: () => t,
    setTimer: (fn, ms) => {
      const id = next++;
      timers.push({ at: t + ms, fn, id });
      return id;
    },
    clearTimer: (id) => {
      timers = timers.filter((x) => x.id !== id);
    },
  };
  const advance = (ms: number) => {
    const end = t + ms;
    for (;;) {
      const due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers = timers.filter((x) => x !== due);
      t = due.at;
      due.fn();
    }
    t = end;
  };
  return { clock, advance };
}

function gate(loading: boolean) {
  const { clock, advance } = fakeClock();
  const seen: LoadingPhase[] = [];
  const g = new LoaderGate(loading, (p) => seen.push(p), clock);
  return { g, advance, seen };
}

describe('loading line timing', () => {
  it('a fast load shows nothing at all', () => {
    const { g, advance, seen } = gate(true);
    expect(g.current).toBe('pending');
    advance(80);
    g.set(false);
    expect(g.current).toBe('ready');
    advance(1000);
    expect(seen).toEqual(['ready']);
  });

  it('a slow load shows the line after 300 ms and keeps it at least 500 ms', () => {
    const { g, advance, seen } = gate(true);
    advance(299);
    expect(g.current).toBe('pending');
    advance(1);
    expect(g.current).toBe('loader');
    // Done 50 ms after the line showed: it stays until 500 ms have passed.
    advance(50);
    g.set(false);
    expect(g.current).toBe('loader');
    advance(449);
    expect(g.current).toBe('loader');
    advance(1);
    expect(g.current).toBe('ready');
    expect(seen).toEqual(['loader', 'ready']);
  });

  it('a load that outlasts the hold is ready the moment it finishes', () => {
    const { g, advance } = gate(true);
    advance(2000);
    g.set(false);
    expect(g.current).toBe('ready');
  });

  it('loading again while holding keeps the line up without a blink', () => {
    const { g, advance, seen } = gate(true);
    advance(350);
    g.set(false);
    advance(100);
    g.set(true);
    advance(1000);
    expect(g.current).toBe('loader');
    g.set(false);
    expect(g.current).toBe('ready');
    expect(seen).toEqual(['loader', 'ready']);
  });

  it('starting ready, a new load goes through the same rule', () => {
    const { g, advance, seen } = gate(false);
    expect(g.current).toBe('ready');
    g.set(true);
    expect(g.current).toBe('pending');
    advance(300);
    expect(g.current).toBe('loader');
    g.dispose();
    advance(1000);
    expect(seen).toEqual(['pending', 'loader']);
  });
});

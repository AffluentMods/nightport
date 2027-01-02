// Time in the demo: what the scripts wait for, how fast an answer appears, and the way to skip ahead.

/** Words an answer shows at a time, and how often: about fifteen a second, quick but readable. */
const WORDS = 3;
const EVERY_MS = 200;

/** Thrown inside a script that was taken over by another one, or by Start over. */
export class Left extends Error {}

let skipping = false;
let waiting: { done(): void; fail(e: Error): void; timer: ReturnType<typeof setTimeout> } | null = null;

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** One script runs at a time; a new one ends the one before at its next wait. */
export class Run {
  over = false;

  wait(ms: number): Promise<void> {
    if (this.over) return Promise.reject(new Left());
    if (skipping) return Promise.resolve();
    return new Promise((done, fail) => {
      const end = () => {
        waiting = null;
        if (this.over) fail(new Left());
        else done();
      };
      waiting = { done: end, fail, timer: setTimeout(end, ms) };
    });
  }

  /** Shows a text a few words at a time; whole at once for someone who asked for less motion. */
  async type(text: string, show: (part: string) => void): Promise<void> {
    if (calm()) {
      await this.wait(700);
      show(text);
      return;
    }
    const words = text.match(/\S+\s*/g) ?? [];
    for (let i = 0; i < words.length; i += WORDS) {
      show(words.slice(i, i + WORDS).join(''));
      await this.wait(EVERY_MS);
    }
  }

  /** From here the visitor decides, so skipping ends. */
  mine(): void {
    skipping = false;
  }

  end(): void {
    this.over = true;
    if (waiting) {
      clearTimeout(waiting.timer);
      const { fail } = waiting;
      waiting = null;
      fail(new Left());
    }
  }
}

/** Everything up to the visitor's next decision, or the end, at once. */
export function skipAhead(): void {
  skipping = true;
  if (waiting) {
    clearTimeout(waiting.timer);
    waiting.done();
  }
}

export const startRun = (): Run => {
  skipping = false;
  return new Run();
};

/** After a look, at least this many times as long as it took: on a full PC it gets a share, not all of it. */
const TIMES = 2;
/** But never longer than this (a PC that slept through a look counts hours for it). */
const MOST_MS = 30_000;

/**
 * Something slow that is looked at again and again while chats work: one look at a time, with a rest after each
 * that grows with how long it took.
 */
export class Rested {
  private going: Promise<void> | null = null;
  /** The look that follows the one under way at once. */
  private next: Promise<void> | null = null;
  /** Asked for while one was under way: it comes after the rest. */
  private wanted = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private restedAt = 0;

  /** `least`: the shortest rest. What goes wrong in `look` is the look's own to tell. */
  constructor(
    private readonly look: () => Promise<unknown>,
    private readonly least: number,
  ) {}

  /** Right away, or right after the one under way: that one may have looked before the change this is about. */
  now(): Promise<void> {
    if (!this.going) return this.start();
    this.next ??= this.going.then(() => {
      this.next = null;
      return this.start();
    });
    return this.next;
  }

  /** As soon as the last look has had its rest. */
  soon(): void {
    if (this.going) this.wanted = true;
    else if (!this.timer) {
      const rest = this.restedAt - performance.now();
      if (rest <= 0) void this.start();
      else
        this.timer = setTimeout(() => {
          this.timer = null;
          void this.start();
        }, rest);
    }
  }

  /** Forgets what was asked for with soon(). */
  stop(): void {
    this.wanted = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private start(): Promise<void> {
    this.stop();
    const from = performance.now();
    const over = () => {
      const now = performance.now();
      this.restedAt = now + Math.min(Math.max(this.least, (now - from) * TIMES), MOST_MS);
      this.going = null;
      if (this.wanted && !this.next) this.soon();
    };
    return (this.going = this.look().then(over, over));
  }
}

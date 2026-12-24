/**
 * One look at something slow (a folder's changes) shared by everyone who asks at once. Whoever asks while a
 * look is going gets the next one, never the one already under way: it may have read the disk before the
 * change they are asking about. No Electron imports.
 */
export class SharedRun<T> {
  private readonly going = new Map<string, { now: Promise<T>; next: Promise<T> | null }>();

  get(key: string, look: () => Promise<T>): Promise<T> {
    const g = this.going.get(key);
    if (g) return (g.next ??= g.now.then(noop, noop).then(() => this.start(key, look)));
    return this.start(key, look);
  }

  private start(key: string, look: () => Promise<T>): Promise<T> {
    // A look that throws at once is one that failed, like any other: it must not stay in the way.
    const mine: { now: Promise<T>; next: Promise<T> | null } = { now: (async () => look())(), next: null };
    this.going.set(key, mine);
    const over = () => {
      // The next look, if someone waits for one, takes the place itself.
      if (this.going.get(key) === mine && !mine.next) this.going.delete(key);
    };
    mine.now.then(over, over);
    return mine.now;
  }
}

const noop = () => undefined;

import { SharedRun } from './shared-run';

/**
 * The answer of something slow, the same for everyone who asks within `keepMs` of when the look began. Later
 * than that it is looked at anew: one look at a time, never the one under way, which began too long ago. A look
 * that failed is not kept. No Electron imports.
 */
export class KeptRun<T> {
  private readonly runs = new SharedRun<T>();
  private readonly kept = new Map<string, { at: number; answer: Promise<T> }>();

  constructor(
    private readonly keepMs: number,
    private readonly now: () => number = () => performance.now(),
  ) {}

  get(key: string, look: () => Promise<T>): Promise<T> {
    for (const [k, v] of this.kept) if (this.now() - v.at >= this.keepMs) this.kept.delete(k);
    const known = this.kept.get(key);
    if (known) return known.answer;
    return this.runs.get(key, () => {
      const mine = { at: this.now(), answer: (async () => look())() };
      this.kept.set(key, mine);
      mine.answer.catch(() => {
        if (this.kept.get(key) === mine) this.kept.delete(key);
      });
      return mine.answer;
    });
  }

  /** What was seen until now doesn't count any more: something changed. */
  forget(): void {
    this.kept.clear();
  }
}

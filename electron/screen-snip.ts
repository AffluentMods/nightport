import { createHash } from 'node:crypto';

export interface ScreenSnipResult {
  /** PNG bytes of the newly captured snip, or null when cancelled or timed out. */
  png: Buffer | null;
  cancelled: boolean;
}

export interface ScreenSnipDeps {
  platform?: NodeJS.Platform;
  /** Opens the OS screen-snipping tool (on Windows: ms-screenclip:). */
  openSnip(): Promise<void>;
  /** Reads only the current clipboard image as PNG bytes (empty buffer if none). Never reads text. */
  readClipboardPng(): Promise<Buffer> | Buffer;
  pollMs?: number;
  timeoutMs?: number;
}

const hashOf = (buf: Buffer): string => (buf.length > 0 ? createHash('sha256').update(buf).digest('hex') : '');

/**
 * Waits for a single new screenshot image to arrive on the clipboard after opening Windows Snipping
 * (`ms-screenclip:`). Never reads clipboard text, ignores whatever image was already on the clipboard
 * before snipping began, stops polling the moment the new image arrives or its own token is cancelled,
 * and refuses to run on platforms where ms-screenclip: is not available.
 */
export class ScreenSnipWaiter {
  private activeToken: string | null = null;
  private activeCancel: (() => void) | null = null;

  constructor(private readonly deps: ScreenSnipDeps) {}

  get supported(): boolean {
    return (this.deps.platform ?? process.platform) === 'win32';
  }

  /**
   * Stops the in-flight wait. When `token` is provided, cancels ONLY if that token owns the active wait
   * (so closing one split pane never cancels another pane's snip). Omit `token` only on window/app teardown.
   */
  cancel(token?: string): void {
    if (token !== undefined && token !== this.activeToken) return;
    const fn = this.activeCancel;
    this.activeCancel = null;
    this.activeToken = null;
    fn?.();
  }

  async waitForSnip(token = 'default'): Promise<ScreenSnipResult> {
    if (!this.supported) return { png: null, cancelled: true };
    // End any older wait before starting a new one.
    this.cancel();

    const beforeHash = hashOf(await this.deps.readClipboardPng());
    await this.deps.openSnip();

    const pollMs = this.deps.pollMs ?? 250;
    const timeoutMs = this.deps.timeoutMs ?? 90_000;

    return new Promise<ScreenSnipResult>((resolve) => {
      let settled = false;
      let pollTimer: NodeJS.Timeout | null = null;
      let deadlineTimer: NodeJS.Timeout | null = null;

      const finish = (result: ScreenSnipResult) => {
        if (settled) return;
        settled = true;
        if (pollTimer !== null) clearTimeout(pollTimer);
        if (deadlineTimer !== null) clearTimeout(deadlineTimer);
        if (this.activeCancel === cancelNow) {
          this.activeCancel = null;
          this.activeToken = null;
        }
        resolve(result);
      };

      const cancelNow = () => finish({ png: null, cancelled: true });
      this.activeToken = token;
      this.activeCancel = cancelNow;

      const tick = async () => {
        if (settled) return;
        try {
          const current = await this.deps.readClipboardPng();
          if (settled) return;
          if (current.length > 0 && hashOf(current) !== beforeHash) {
            finish({ png: current, cancelled: false });
            return;
          }
        } catch {
          // Transient clipboard lock on Windows while Snipping Tool writes: try once more on next tick.
        }
        if (!settled) pollTimer = setTimeout(() => void tick(), pollMs);
      };

      pollTimer = setTimeout(() => void tick(), pollMs);
      deadlineTimer = setTimeout(() => {
        finish({ png: null, cancelled: true });
      }, timeoutMs);
    });
  }
}

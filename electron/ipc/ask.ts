// Questions the main process asks me (close while chats work, raise a spend cap, run a paid job,
// link another app's tools), shown in Nightport's own dialog instead of a Windows message box. The
// window says it has the question on screen; if it can't (not loaded, crashed, or no word within a
// few seconds), the native box asks instead, so a question is never lost and closing never sticks.
import type { BrowserWindow, MessageBoxOptions } from 'electron';

export interface AskOptions {
  /** The question, naming the thing. */
  title: string;
  /** One or two plain sentences on what happens. */
  body?: string;
  /** The action button: "Close anyway". */
  confirm: string;
  cancel?: string;
  /** Red action, focus on Cancel. */
  danger?: boolean;
}

export interface AskEvent extends AskOptions {
  id: number;
}

/** How long the window has to say the question is on screen before the native box asks. */
export const ASK_SEEN_MS = 3000;

export interface Asker {
  ask(opts: AskOptions): Promise<boolean>;
  /** The window has it on screen. */
  seen(id: number): void;
  /** The answer from the window. */
  answer(id: number, ok: boolean): void;
  /**
   * The window reloaded or its page crashed: questions it had on screen will never be answered
   * there, so the native box asks them instead (closing must never stick).
   */
  reset(): void;
}

export function createAsker(deps: {
  window(): BrowserWindow | null;
  native(win: BrowserWindow | null, opts: MessageBoxOptions): Promise<{ response: number }>;
  seenMs?: number;
}): Asker {
  let next = 0;
  const pending = new Map<
    number,
    { opts: AskOptions; done(ok: boolean): void; timer: ReturnType<typeof setTimeout> | null }
  >();
  const nativeAsk = async (opts: AskOptions): Promise<boolean> => {
    const r = await deps.native(deps.window(), {
      type: opts.danger ? 'warning' : 'question',
      title: 'Nightport',
      message: opts.title,
      detail: opts.body,
      buttons: [opts.cancel ?? 'Cancel', opts.confirm],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    return r.response === 1;
  };
  return {
    ask(opts) {
      const win = deps.window();
      const wc = win && !win.isDestroyed() ? win.webContents : null;
      if (!win || !wc || wc.isDestroyed() || wc.isCrashed() || wc.isLoading()) return nativeAsk(opts);
      // A question in a minimized or hidden window is one nobody sees: bring it up first.
      if (win.isMinimized()) win.restore();
      if (!win.isVisible()) win.show();
      const id = ++next;
      return new Promise<boolean>((resolve) => {
        const entry = {
          opts,
          done: (ok: boolean) => {
            if (entry.timer) clearTimeout(entry.timer);
            pending.delete(id);
            resolve(ok);
          },
          timer: setTimeout(() => {
            // Never put on screen: the native box asks instead.
            pending.delete(id);
            void nativeAsk(opts).then(resolve, () => resolve(false));
          }, deps.seenMs ?? ASK_SEEN_MS) as ReturnType<typeof setTimeout> | null,
        };
        pending.set(id, entry);
        const event: AskEvent = { id, ...opts };
        wc.send('app:ask', event);
      });
    },
    seen(id) {
      const p = pending.get(id);
      if (p?.timer) {
        clearTimeout(p.timer);
        p.timer = null;
      }
    },
    answer(id, ok) {
      pending.get(id)?.done(ok);
    },
    reset() {
      for (const [id, p] of [...pending]) {
        if (p.timer) clearTimeout(p.timer);
        pending.delete(id);
        void nativeAsk(p.opts).then(p.done, () => p.done(false));
      }
    },
  };
}

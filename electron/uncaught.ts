import type { Logger } from './log';

export interface UncaughtDeps {
  log: Logger;
  /** The app is on its way out. */
  closing(): boolean;
  /** The window is there. */
  ready(): boolean;
  /** A box before the window is there: it waits for me. */
  box(text: string): void;
  /** A note over the window, which holds nothing up. */
  note(text: string): void;
}

/**
 * An error nothing caught, in a timer or an event of the main process. Electron's own answer is a box
 * with the raw error that holds up every chat until it is closed, and on the way out it keeps the app
 * from closing at all. Here it is written to the log and the app goes on: said in plain words once,
 * and not at all while closing.
 */
export function uncaughtHandler(d: UncaughtDeps): (kind: 'exception' | 'rejection', e: unknown) => void {
  let told = false;
  return (kind, e) => {
    const error = e instanceof Error ? e.message : String(e);
    d.log.error(kind === 'exception' ? 'uncaught_exception' : 'unhandled_rejection', {
      error,
      stack: e instanceof Error ? (e.stack ?? '').slice(0, 4000) : undefined,
      closing: d.closing(),
    });
    // A promise nobody waited for is only worth a line in the log.
    if (kind === 'rejection' || d.closing() || told) return;
    told = true;
    if (d.ready())
      d.note(
        `Something in the background went wrong, and Nightport carries on: ${error}\n\nIf something seems stuck, close Nightport and open it again. The details are in ${d.log.file}.`,
      );
    else d.box(`Nightport had a problem while starting: ${error}`);
  };
}

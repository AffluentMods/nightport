import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// Asking before something that can't be taken back, in Nightport's own dialog rather than the
// browser's. confirmDialog() resolves true when I pick the action, false on Cancel, Esc or a click
// outside. One at a time: a second one answers the first with "no".

export interface ConfirmOptions {
  /** The question, naming the thing: Delete "Plan the release"? */
  title: string;
  /** One or two plain sentences on what happens. */
  body?: string;
  /** What would be lost, as short lists under the body (files with changes, commits). */
  lists?: { label: string; items: string[] }[];
  /** The action button, naming the action: "Delete chat". */
  confirm: string;
  /** For what can't be undone: the action is red and focus starts on Cancel. */
  danger?: boolean;
  cancel?: string;
}

interface Ask extends ConfirmOptions {
  resolve(ok: boolean): void;
}

let show: ((ask: Ask) => void) | null = null;

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (show) show({ ...options, resolve });
    // No host mounted (a pane rendered on its own): the plain question still gets asked.
    else resolve(window.confirm([options.title, options.body].filter(Boolean).join('\n\n')));
  });
}

/** Rendered once, at the top of the app. */
export function ConfirmHost() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const current = useRef<Ask | null>(null);
  useEffect(() => {
    show = (a) => {
      current.current?.resolve(false);
      current.current = a;
      setAsk(a);
    };
    return () => {
      show = null;
    };
  }, []);
  if (!ask) return null;
  const done = (ok: boolean) => {
    current.current?.resolve(ok);
    current.current = null;
    setAsk(null);
  };
  return <ConfirmView key={ask.title} ask={ask} onDone={done} />;
}

const LIST_MAX = 15;

function ConfirmView({ ask, onDone }: { ask: Ask; onDone(ok: boolean): void }) {
  const box = useRef<HTMLDivElement>(null);
  const from = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);

  useLayoutEffect(() => {
    box.current?.querySelector<HTMLButtonElement>(ask.danger ? '[data-cancel]' : '[data-confirm]')?.focus();
    const back = from.current;
    return () => {
      if (back?.isConnected) back.focus();
    };
  }, [ask.danger]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onDone(false);
    else if (e.key === 'Tab') {
      // Focus stays in the dialog.
      const buttons = [...(box.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
      const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(i + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="palette-backdrop confirm-backdrop" onMouseDown={() => onDone(false)}>
      <div
        ref={box}
        className="confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby={ask.body ? 'confirm-body' : undefined}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        data-testid="confirm-dialog"
      >
        <h2 id="confirm-title">{ask.title}</h2>
        {ask.body && <p id="confirm-body">{ask.body}</p>}
        {ask.lists
          ?.filter((l) => l.items.length > 0)
          .map((l) => (
            <div key={l.label} className="confirm-list">
              <p>{l.label}</p>
              <ul>
                {l.items.slice(0, LIST_MAX).map((item) => (
                  <li key={item}>{item}</li>
                ))}
                {l.items.length > LIST_MAX && <li>and {l.items.length - LIST_MAX} more</li>}
              </ul>
            </div>
          ))}
        <div className="confirm-actions">
          <button
            type="button"
            className="secondary"
            data-cancel
            onClick={() => onDone(false)}
            data-testid="confirm-cancel"
          >
            {ask.cancel ?? 'Cancel'}
          </button>
          <button
            type="button"
            className={ask.danger ? 'destructive' : undefined}
            data-confirm
            onClick={() => onDone(true)}
            data-testid="confirm-ok"
          >
            {ask.confirm}
          </button>
        </div>
      </div>
    </div>
  );
}

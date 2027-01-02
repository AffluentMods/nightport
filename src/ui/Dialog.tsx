import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Icon } from '../components/Icon';
import { Button } from './Button';
import './Dialog.css';

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), details > summary, [tabindex]:not([tabindex="-1"])';

function focusableIn(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => {
    if (n.closest('[hidden], [aria-hidden="true"]')) return false;
    return n.offsetParent !== null || n === document.activeElement;
  });
}

/** A menu, a question or another dialog that opened over this one keeps its own focus and its own Escape. */
const inAnotherLayer = (target: EventTarget | null, root: HTMLElement | null): boolean => {
  if (!(target instanceof Element)) return false;
  const layer = target.closest('[role="menu"], [role="listbox"], dialog[open], [role="dialog"], [role="alertdialog"]');
  return layer !== null && layer !== root;
};

export interface DialogProps {
  /** Dialog heading. */
  title: ReactNode;
  /** Optional one-sentence explanation under the heading. */
  subtitle?: ReactNode;
  /** Called when closing is allowed (Esc, close button, or backdrop click). */
  onClose(): void;
  /** Wide 720px dialog instead of the default 540px. */
  wide?: boolean;
  /** Dangerous action: starts focus on Cancel ([data-cancel]) instead of body controls. */
  danger?: boolean;
  /** True when the dialog holds unsaved input; Esc, X and outside clicks ask before discarding. */
  dirty?: boolean;
  /** Custom discard confirmation for dirty dialogs. Return true to close, false to keep editing. */
  confirmDiscard?: () => boolean | Promise<boolean>;
  /** Footer buttons (Cancel on the left, primary action on the right). */
  footer?: ReactNode;
  /** Show the top-right X close button (default true). */
  showClose?: boolean;
  className?: string;
  testId?: string;
  children?: ReactNode;
}

/**
 * Accessible modal dialog: preserves React autoFocus inside the dialog, otherwise prioritizes
 * Cancel (when danger is set), then the first body control, then footer controls, then X last.
 * Traps focus inside, protects unsaved input on Esc/X/backdrop click, and restores focus on close.
 */
export function Dialog({
  title,
  subtitle,
  onClose,
  wide = false,
  danger = false,
  dirty = false,
  confirmDiscard,
  footer,
  showClose = true,
  className,
  testId,
  children,
}: DialogProps) {
  const titleId = useId();
  const subId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const confirmingRef = useRef(false);
  const [askDiscard, setAskDiscard] = useState(false);
  const returnTo = useRef<HTMLElement | null>(
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );

  const requestClose = useCallback(() => {
    if (confirmingRef.current) return;
    if (!dirty) {
      onClose();
      return;
    }
    if (confirmDiscard) {
      confirmingRef.current = true;
      void Promise.resolve(confirmDiscard())
        .then((ok) => {
          if (ok) onClose();
        })
        .finally(() => {
          confirmingRef.current = false;
        });
      return;
    }
    setAskDiscard(true);
  }, [dirty, confirmDiscard, onClose]);

  useEffect(() => {
    if (!dirty && askDiscard) setAskDiscard(false);
  }, [dirty, askDiscard]);

  useEffect(() => {
    if (askDiscard) keepRef.current?.focus();
  }, [askDiscard]);

  useEffect(() => {
    const onDocKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || inAnotherLayer(e.target, boxRef.current)) return;
      e.preventDefault();
      e.stopPropagation();
      if (askDiscard) setAskDiscard(false);
      else requestClose();
    };
    document.addEventListener('keydown', onDocKey, true);
    return () => document.removeEventListener('keydown', onDocKey, true);
  }, [askDiscard, requestClose]);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (box) {
      const active = document.activeElement;
      const alreadyInside = active instanceof HTMLElement && box.contains(active) && active !== box;
      if (!alreadyInside) {
        const cancel = danger ? box.querySelector<HTMLElement>('[data-cancel]') : null;
        const bodyFirst = focusableIn(bodyRef.current)[0] ?? null;
        const footFirst = focusableIn(footRef.current)[0] ?? null;
        const target = cancel ?? bodyFirst ?? footFirst ?? closeRef.current ?? box;
        target.focus();
      }
    }

    const keepInside = (e: FocusEvent) => {
      const root = boxRef.current;
      if (!root) return;
      if (e.target instanceof Node && !root.contains(e.target) && !inAnotherLayer(e.target, root)) {
        const first = focusableIn(root)[0];
        (first ?? root).focus();
      }
    };
    document.addEventListener('focusin', keepInside, true);

    const prev = returnTo.current;
    return () => {
      document.removeEventListener('focusin', keepInside, true);
      if (prev?.isConnected) prev.focus();
    };
  }, [danger]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || inAnotherLayer(e.target, boxRef.current)) return;
    const box = boxRef.current;
    if (!box) return;
    const nodes = focusableIn(box);
    if (nodes.length === 0) {
      e.preventDefault();
      box.focus();
      return;
    }
    const idx = nodes.indexOf(document.activeElement as HTMLElement);
    const next =
      idx < 0 ? (e.shiftKey ? nodes.length - 1 : 0) : (idx + (e.shiftKey ? -1 : 1) + nodes.length) % nodes.length;
    e.preventDefault();
    e.stopPropagation();
    nodes[next]?.focus();
  };

  return (
    <div
      className="ui-dialog-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          requestClose();
        }
      }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subId : undefined}
        tabIndex={-1}
        className={`ui-dialog${wide ? ' is-wide' : ''}${className ? ` ${className}` : ''}`}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        data-testid={testId ?? 'ui-dialog'}
      >
        <div className="ui-dialog-head">
          <div className="ui-dialog-head-text">
            <h2 id={titleId} className="ui-dialog-title">
              {title}
            </h2>
            {subtitle && (
              <p id={subId} className="ui-dialog-sub">
                {subtitle}
              </p>
            )}
          </div>
          {showClose && (
            <button ref={closeRef} type="button" className="ui-dialog-close" aria-label="Close" onClick={requestClose}>
              <Icon name="x" size={16} />
            </button>
          )}
        </div>
        {children !== undefined && (
          <div ref={bodyRef} className="ui-dialog-body">
            {children}
          </div>
        )}
        {askDiscard && (
          <div className="ui-dialog-discard" role="alert" data-testid="ui-dialog-discard">
            <span>You have unsaved changes. Discard them?</span>
            <div className="ui-dialog-discard-actions">
              <Button ref={keepRef} kind="plain" size="sm" onClick={() => setAskDiscard(false)}>
                Keep editing
              </Button>
              <Button kind="danger" size="sm" onClick={onClose}>
                Discard
              </Button>
            </div>
          </div>
        )}
        {footer && (
          <div ref={footRef} className="ui-dialog-foot">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import {
  SHORTCUT_DEFS,
  captureShortcut,
  setKeybindings,
  shortcutProblem,
  useKeybindings,
  type ShortcutAction,
  type ShortcutDef,
} from '../keybindings';
import { Icon } from './Icon';

interface Props {
  onClose(): void;
}

const GROUPS: ShortcutDef['group'][] = ['Navigation', 'Workspace', 'Tabs'];

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusable(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter((el) => {
    if (el.closest('[hidden], [aria-hidden="true"]')) return false;
    return el.getClientRects().length > 0;
  });
}

/** Ctrl+/: view every keyboard shortcut and click any row to rebind it locally. */
export function ShortcutsDialog({ onClose }: Props) {
  const bindings = useKeybindings();
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Move focus into the dialog on open, prevent stray focus outside, and restore original focus on close.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    const keepInside = (e: FocusEvent) => {
      const root = dialogRef.current;
      if (!root) return;
      const target = e.target;
      if (target instanceof Node && !root.contains(target)) {
        const first = getFocusable(root)[0];
        (first ?? root).focus();
      }
    };
    document.addEventListener('focusin', keepInside, true);
    return () => {
      document.removeEventListener('focusin', keepInside, true);
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (recording) {
          setRecording(null);
          setNote(null);
        } else {
          onClose();
        }
        return;
      }
      if (!recording && e.key === 'Tab') {
        const root = dialogRef.current;
        if (!root) return;
        const focusables = getFocusable(root);
        e.preventDefault();
        e.stopPropagation();
        if (focusables.length === 0) {
          root.focus();
          return;
        }
        const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const idx = active ? focusables.indexOf(active) : -1;
        if (e.shiftKey) {
          const prev = idx <= 0 ? focusables[focusables.length - 1]! : focusables[idx - 1]!;
          prev.focus();
        } else {
          const next = idx < 0 || idx >= focusables.length - 1 ? focusables[0]! : focusables[idx + 1]!;
          next.focus();
        }
        return;
      }
      if (!recording) return;
      if (e.key === 'Control' || e.key === 'Shift' || e.key === 'Alt' || e.key === 'Meta') return;
      e.preventDefault();
      e.stopPropagation();
      const combo = captureShortcut(e);
      if (!combo) {
        setNote('Use Ctrl or Alt plus a letter, number or symbol.');
        return;
      }
      const problem = shortcutProblem(combo, recording, bindings);
      if (problem) {
        setNote(problem);
        return;
      }
      const next = { ...bindings, [recording]: combo };
      setKeybindings(next);
      setRecording(null);
      setNote(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, bindings, onClose]);

  const resetAll = () => {
    const defaults = Object.fromEntries(SHORTCUT_DEFS.map((d) => [d.action, d.defaultCombo])) as Record<
      ShortcutAction,
      string
    >;
    setKeybindings(defaults);
    setRecording(null);
    setNote(null);
  };

  return (
    <div
      className="palette-backdrop"
      style={{ alignItems: 'center', padding: 16 }}
      onMouseDown={(e) => {
        e.preventDefault();
        onClose();
      }}
      data-testid="shortcuts-dialog"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="palette shortcuts-dialog"
        style={{
          display: 'flex',
          flexDirection: 'column',
          maxHeight: 'min(calc(100vh - 32px), 760px)',
          outline: 'none',
        }}
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="shortcuts-head" style={{ flex: '0 0 auto' }}>
          <div>
            <h2>Keyboard shortcuts</h2>
            <p className="muted small-label">Click any shortcut to rebind it. Stored on this PC only.</p>
          </div>
          <div className="shortcuts-head-actions">
            <button type="button" className="ghost small" onClick={resetAll} data-testid="shortcuts-reset">
              Reset defaults
            </button>
            <button
              type="button"
              className="ghost icon-only"
              onClick={onClose}
              aria-label="Close"
              data-testid="shortcuts-close"
            >
              <Icon name="x" size={16} />
            </button>
          </div>
        </div>
        {note && (
          <div className="shortcuts-note" style={{ flex: '0 0 auto' }} role="alert" data-testid="shortcuts-note">
            {note}
          </div>
        )}
        <div
          className="shortcuts-body"
          style={{ flex: '1 1 auto', minHeight: 0, maxHeight: 'none', overflowY: 'auto' }}
          data-testid="shortcuts-body"
        >
          {GROUPS.map((group) => (
            <div key={group} className="shortcuts-group">
              <h3>{group}</h3>
              <ul>
                {SHORTCUT_DEFS.filter((d) => d.group === group).map((def) => {
                  const isRec = recording === def.action;
                  return (
                    <li key={def.action}>
                      <span className="shortcuts-label">{def.label}</span>
                      <button
                        type="button"
                        className={`shortcuts-key ${isRec ? 'is-recording' : ''}`}
                        onClick={() => {
                          setRecording(isRec ? null : def.action);
                          setNote(null);
                        }}
                        data-testid={`shortcut-${def.action}`}
                      >
                        {isRec ? 'Press keys...' : <kbd>{bindings[def.action]}</kbd>}
                      </button>
                    </li>
                  );
                })}
                {group === 'Tabs' && (
                  <li data-testid="shortcut-static-tabs">
                    <span className="shortcuts-label">Switch to tab 1 through 9</span>
                    <span className="shortcuts-static">
                      <kbd>Ctrl+1</kbd> .. <kbd>Ctrl+9</kbd>
                    </span>
                  </li>
                )}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

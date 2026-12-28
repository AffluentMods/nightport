import { useEffect, useState } from 'react';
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

/** Ctrl+/: view every keyboard shortcut and click any row to rebind it locally. */
export function ShortcutsDialog({ onClose }: Props) {
  const bindings = useKeybindings();
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (recording) {
          setRecording(null);
          setNote(null);
        } else {
          onClose();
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
    <div className="palette-backdrop" onMouseDown={onClose} data-testid="shortcuts-dialog">
      <div
        className="palette shortcuts-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="shortcuts-head">
          <div>
            <h2>Keyboard shortcuts</h2>
            <p className="muted small-label">Click any shortcut to rebind it. Stored on this PC only.</p>
          </div>
          <div className="shortcuts-head-actions">
            <button type="button" className="ghost small" onClick={resetAll} data-testid="shortcuts-reset">
              Reset defaults
            </button>
            <button type="button" className="ghost icon-only" onClick={onClose} aria-label="Close">
              <Icon name="x" size={16} />
            </button>
          </div>
        </div>
        {note && (
          <div className="shortcuts-note" role="alert">
            {note}
          </div>
        )}
        <div className="shortcuts-body">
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
                  <li>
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

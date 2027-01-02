// Ctrl+/: the five keys worth knowing, the rest folded under them. Press one to change it. Kept on this computer.
import { useEffect, useState } from 'react';
import {
  SHORTCUT_DEFS,
  captureShortcut,
  setKeybindings,
  shortcutProblem,
  useKeybindings,
  type ShortcutAction,
} from '../keybindings';
import { Button, Dialog, Fold } from '../ui';
import './ShortcutsDialog.css';

const FIRST: readonly (readonly [ShortcutAction, string])[] = [
  ['palette', 'Search or ask'],
  ['newChat', 'New chat'],
  ['nextForMe', 'Next thing that needs you'],
  ['settings', 'Settings'],
  ['toggleSidebar', 'Hide the sidebar'],
];
const REST = SHORTCUT_DEFS.filter((d) => !FIRST.some(([action]) => action === d.action)).map(
  (d) => [d.action, d.label] as const,
);

export function ShortcutsDialog({ onClose }: { onClose(): void }) {
  const bindings = useKeybindings();
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [note, setNote] = useState<string | null>(null);

  // Before the dialog and the app: while it waits for keys, they are the new shortcut and nothing else.
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Shift' || e.key === 'Alt' || e.key === 'Meta') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        setRecording(null);
        setNote(null);
        return;
      }
      const combo = captureShortcut(e);
      if (!combo) return setNote('Use Ctrl or Alt plus a letter, number or symbol.');
      const problem = shortcutProblem(combo, recording, bindings);
      if (problem) return setNote(problem);
      setKeybindings({ ...bindings, [recording]: combo });
      setRecording(null);
      setNote(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, bindings]);

  const resetAll = () => {
    setKeybindings(
      Object.fromEntries(SHORTCUT_DEFS.map((d) => [d.action, d.defaultCombo])) as Record<ShortcutAction, string>,
    );
    setRecording(null);
    setNote(null);
  };

  const line = ([action, label]: readonly [ShortcutAction, string]) => (
    <li key={action}>
      <button
        type="button"
        className="shortcut-row"
        aria-pressed={recording === action}
        onClick={() => {
          setRecording(recording === action ? null : action);
          setNote(null);
        }}
        data-testid={`shortcut-${action}`}
      >
        <span>{label}</span>
        {recording === action ? <em>Press the new keys</em> : <kbd>{bindings[action]}</kbd>}
      </button>
    </li>
  );

  return (
    <Dialog
      title="Keyboard shortcuts"
      subtitle="Press one to change it."
      onClose={onClose}
      testId="shortcuts-dialog"
      footer={
        <>
          <Button kind="quiet" onClick={resetAll} testId="shortcuts-reset">
            Set all back
          </Button>
          <Button kind="main" onClick={onClose} testId="shortcuts-close">
            Close
          </Button>
        </>
      }
    >
      <div data-testid="shortcuts-body">
        {note && (
          <p className="shortcut-note" role="alert" data-testid="shortcuts-note">
            {note}
          </p>
        )}
        <ul className="shortcut-list">{FIRST.map(line)}</ul>
        <Fold summary={`${REST.length + 1} more`} testId="shortcuts-more">
          <ul className="shortcut-list">
            {REST.map(line)}
            <li className="shortcut-row" data-testid="shortcut-static-tabs">
              <span>Go to tab 1 to 9. This one stays</span>
              <kbd>Ctrl+1 to 9</kbd>
            </li>
          </ul>
        </Fold>
      </div>
    </Dialog>
  );
}

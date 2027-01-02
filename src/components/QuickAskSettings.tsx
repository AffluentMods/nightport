import { useEffect, useState } from 'react';
import type { QuickAskMode, QuickAskStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { onMac, quickKeys } from '../quickKeys';
import { Button } from '../ui/Button';
import { FoldingRow } from '../settings/parts';
import { SettingRow } from './SettingsKit';
import { Select } from './Select';

const DEFAULT_ACCELERATOR = 'CommandOrControl+Alt+Space';

/** In words that can be typed into the field. What is only read has the keyboard's own signs (quickKeys). */
function displayShortcut(accelerator: string): string {
  if (!accelerator) return 'Off';
  const mac = onMac();
  return accelerator
    .split('+')
    .map((p) => {
      if (p === 'CommandOrControl') return mac ? 'Cmd' : 'Ctrl';
      if (p === 'Alt') return mac ? 'Option' : 'Alt';
      if (p === 'Super') return mac ? 'Cmd' : 'Win';
      return p;
    })
    .join('+');
}

function acceleratorFromKeyEvent(e: KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  const mods: string[] = [];
  if (e.ctrlKey || e.metaKey) mods.push('CommandOrControl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (mods.length === 0) return null;

  let key = e.key;
  if (key === ' ' || e.code === 'Space') key = 'Space';
  else if (key.length === 1) key = key.toUpperCase();
  else if (key === 'ArrowUp') key = 'Up';
  else if (key === 'ArrowDown') key = 'Down';
  else if (key === 'ArrowLeft') key = 'Left';
  else if (key === 'ArrowRight') key = 'Right';
  else if (key === 'Enter') key = 'Return';

  return [...mods, key].join('+');
}

/**
 * Settings, Extra tools: the keys for a quick question from any app (Ctrl+Alt+Space at first), and whether its
 * answer shows in the small window or opens the chat.
 */
export function QuickAskSettings({ onError }: { onError(message: string): void }) {
  const [status, setStatus] = useState<QuickAskStatus | null>(null);
  const [draftShortcut, setDraftShortcut] = useState('');
  const [recording, setRecording] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    unwrap(api.quickAsk.getSettings())
      .then((s) => {
        setStatus(s);
        setDraftShortcut(displayShortcut(s.shortcut));
      })
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  }, [onError]);

  const save = async (patch: { shortcut?: string; defaultMode?: QuickAskMode }) => {
    setLocalError(null);
    try {
      const next = await unwrap(api.quickAsk.setSettings(patch));
      setStatus(next);
      setDraftShortcut(displayShortcut(next.shortcut));
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecording(false);
        return;
      }
      const accel = acceleratorFromKeyEvent(e);
      if (!accel) return;
      setRecording(false);
      void save({ shortcut: accel });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!status) return null;

  return (
    <FoldingRow
      id="settings-quickask"
      testId="quick-ask-settings"
      icon="search"
      title="Quick question"
      subtitle={
        status.shortcut && status.registered
          ? `Press ${quickKeys(status.shortcut)} anywhere on this computer`
          : status.shortcut
            ? 'Its keys do not work just now. Press Change'
            : 'Its keys are off'
      }
      button="Change"
      trailing={
        <Button size="sm" onClick={() => void api.quickAsk.open()} testId="quick-ask-open-btn">
          Try it
        </Button>
      }
    >
      <>
        <SettingRow
          label="Keys"
          stack
          htmlFor="quick-ask-shortcut-input"
          hint={
            <>
              <span data-testid="quick-ask-shortcut-status">
                {status.shortcut
                  ? status.registered
                    ? `These work now: ${quickKeys(status.shortcut)}`
                    : (status.error ?? 'These keys do not work just now. Another program may use them.')
                  : 'Off. Type keys, or press Choose keys.'}
              </span>
              {localError && (
                <div className="qa-settings-error" role="alert" data-testid="quick-ask-shortcut-error">
                  {localError}
                </div>
              )}
            </>
          }
        >
          <div className="qa-shortcut-row">
            <input
              id="quick-ask-shortcut-input"
              className="text-input mono"
              value={recording ? 'Press the new keys now. Esc stops' : draftShortcut}
              readOnly={recording}
              spellCheck={false}
              onChange={(e) => setDraftShortcut(e.target.value)}
              onBlur={() => {
                if (recording) return;
                const trimmed = draftShortcut.trim();
                const currentDisplay = displayShortcut(status.shortcut);
                if (trimmed !== currentDisplay) {
                  void save({ shortcut: trimmed.toLowerCase() === 'off' ? '' : trimmed });
                }
              }}
              onKeyDown={(e) => {
                if (!recording && e.key === 'Enter') {
                  e.preventDefault();
                  const trimmed = draftShortcut.trim();
                  void save({ shortcut: trimmed.toLowerCase() === 'off' ? '' : trimmed });
                }
              }}
              data-testid="quick-ask-shortcut-input"
            />
            <button
              type="button"
              className={recording ? 'primary small' : 'secondary small'}
              onClick={() => setRecording((r) => !r)}
              data-testid="quick-ask-record-btn"
            >
              {recording ? 'Waiting' : 'Choose keys'}
            </button>
            <button
              type="button"
              className="ghost small"
              onClick={() => void save({ shortcut: DEFAULT_ACCELERATOR })}
              data-testid="quick-ask-reset-btn"
            >
              As at first
            </button>
            {status.shortcut && (
              <button
                type="button"
                className="ghost small"
                onClick={() => void save({ shortcut: '' })}
                data-testid="quick-ask-disable-btn"
              >
                Turn off
              </button>
            )}
          </div>
        </SettingRow>

        <SettingRow label="When you send" htmlFor="quick-ask-mode">
          <Select
            id="quick-ask-mode"
            value={status.defaultMode}
            onChange={(e) => void save({ defaultMode: e.target.value as QuickAskMode })}
            data-testid="quick-ask-mode-select"
          >
            <option value="overlay">Show the answer in the small window</option>
            <option value="chat">Open the chat in Nightport</option>
          </Select>
        </SettingRow>
      </>
    </FoldingRow>
  );
}

import { useEffect, useState } from 'react';
import type { QuickAskMode, QuickAskStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { SettingRow, SettingsGroup } from './SettingsKit';
import { Select } from './Select';

const DEFAULT_ACCELERATOR = 'CommandOrControl+Alt+Space';

function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);
}

function displayShortcut(accelerator: string): string {
  if (!accelerator) return 'Off';
  const mac = isMacPlatform();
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
 * Settings -> Workspace -> Quick Ask: configure the global shortcut (default Ctrl+Alt+Space)
 * and whether answers show in the floating overlay or open directly in the main chat window.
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
    <section className="qa-settings" id="quick-ask-settings" data-testid="quick-ask-settings">
      <SettingsGroup
        title="Shortcut and answers"
        description="Ask Nightport a question, or attach a screenshot of part of the screen, from any app. Ctrl+Shift+Space is kept for voice."
      >
        <SettingRow
          label="Shortcut"
          stack
          htmlFor="quick-ask-shortcut-input"
          hint={
            <>
              <span data-testid="quick-ask-shortcut-status">
                {status.shortcut
                  ? status.registered
                    ? `Active: ${displayShortcut(status.shortcut)}`
                    : (status.error ?? 'Shortcut is not active.')
                  : 'The shortcut is off.'}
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
              value={recording ? 'Press shortcut keys... (Esc to cancel)' : draftShortcut}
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
              {recording ? 'Listening...' : 'Record'}
            </button>
            <button
              type="button"
              className="ghost small"
              onClick={() => void save({ shortcut: DEFAULT_ACCELERATOR })}
              data-testid="quick-ask-reset-btn"
            >
              Reset
            </button>
            {status.shortcut && (
              <button
                type="button"
                className="ghost small"
                onClick={() => void save({ shortcut: '' })}
                data-testid="quick-ask-disable-btn"
              >
                Disable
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
            <option value="overlay">Show the answer in the overlay</option>
            <option value="chat">Open the chat in Nightport</option>
          </Select>
        </SettingRow>

        <SettingRow label="Try it">
          <button
            type="button"
            className="secondary"
            onClick={() => void api.quickAsk.open()}
            data-testid="quick-ask-open-btn"
          >
            Open Quick Ask now
          </button>
        </SettingRow>
      </SettingsGroup>
    </section>
  );
}

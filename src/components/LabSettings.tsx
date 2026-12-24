import { useState } from 'react';
import { api, unwrap } from '../api';

const KEY = /^[0-9a-fA-F]{64}$/;

/**
 * My homelab's app key, under the lab on the MCP servers page: saved with Windows' safeStorage,
 * never shown again. With it, /lab, the local model and (when I allow it) Claude reach the lab with
 * no sign-in; without it, they sign in through the lab's sign-in page in the browser.
 */
export function LabSettings({
  saved,
  onChanged,
  onError,
}: {
  saved: boolean;
  onChanged(): void;
  onError(message: string): void;
}) {
  const [key, setKey] = useState('');
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  const save = (value: string | null) =>
    void unwrap(api.settings.setApiKey({ name: 'lab', key: value }))
      .then(() => {
        setKey('');
        onChanged();
      })
      .catch(report);
  const typed = key.trim();
  return (
    <details className="lab-key-setup">
      <summary>Set up and app key</summary>
      <p>
        Type <code>/lab</code> in a chat to list tools, or <code>/lab tool_name {'{"argument": "value"}'}</code> to run
        one. Without an app key, sign in through the browser when prompted.
      </p>
      <div className="folder-row key-row">
        <span className="label" data-testid="lab-key-state">
          {saved ? 'An app key is saved.' : 'No app key saved.'}
        </span>
        <input
          className="text-input"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          placeholder={saved ? 'Replace it with a new key' : '64 hexadecimal characters'}
          aria-label="Lab app key"
          onChange={(e) => setKey(e.target.value)}
          data-testid="lab-key"
        />
        <button type="button" disabled={!KEY.test(typed)} onClick={() => save(typed)} data-testid="lab-key-save">
          Save key
        </button>
        {saved && (
          <button type="button" className="secondary" onClick={() => save(null)} data-testid="lab-key-remove">
            Remove key
          </button>
        )}
      </div>
      {typed && !KEY.test(typed) && (
        <p className="muted small-label" data-testid="lab-key-hint">
          A lab app key is 64 hexadecimal characters (0 to 9, a to f).
        </p>
      )}
    </details>
  );
}

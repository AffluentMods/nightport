import { useEffect, useState } from 'react';
import type { AppSettings } from '../../electron/shared/types';
import { api, unwrap } from '../api';

export function SettingsEditors({ onError }: { onError(message: string): void }) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [rules, setRules] = useState('');
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    unwrap(api.settings.get())
      .then((s) => {
        setSettings(s);
        setRules(s.denyRules.join('\n'));
      })
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  }, [onError]);

  if (!settings) return null;

  const saveRules = async (text: string) => {
    try {
      const r = await unwrap(api.settings.setDenyRules({ rules: text.split('\n') }));
      setRules(r.rules.join('\n'));
      setSaved(`Saved ${r.rules.length} rules. They apply from the next message in every chat.`);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  const removeAlways = async (file: string) => {
    try {
      const r = await unwrap(
        api.settings.setAlwaysAllowedFiles({ files: settings.alwaysAllowedFiles.filter((f) => f !== file) }),
      );
      setSettings({ ...settings, alwaysAllowedFiles: r.files });
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      <h2>Deny rules</h2>
      <p className="muted">
        One rule per line, in Claude Code's rule format, for example <span className="mono">Read(**/.env)</span> or{' '}
        <span className="mono">Bash(rm *)</span>. Claude can't use a matching tool in any permission mode, including
        "Accept edits" and "Auto".
      </p>
      <textarea
        className="rules-editor mono"
        value={rules}
        rows={Math.min(16, Math.max(6, rules.split('\n').length + 1))}
        spellCheck={false}
        onChange={(e) => {
          setRules(e.target.value);
          setSaved(null);
        }}
        aria-label="Deny rules"
        data-testid="deny-rules"
      />
      <div className="row-actions">
        <button type="button" onClick={() => void saveRules(rules)} data-testid="save-rules">
          Save rules
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setRules(settings.defaultDenyRules.join('\n'));
            setSaved(null);
          }}
        >
          Restore the defaults
        </button>
      </div>
      {saved && (
        <p className="muted" data-testid="rules-saved">
          {saved}
        </p>
      )}
      <h3>Always allowed files</h3>
      {settings.alwaysAllowedFiles.length ? (
        <ul className="always-list" data-testid="always-allowed">
          {settings.alwaysAllowedFiles.map((f) => (
            <li key={f}>
              <span className="mono">{f}</span>
              <button
                type="button"
                className="secondary small"
                aria-label={`Ask again before using ${f}`}
                onClick={() => void removeAlways(f)}
              >
                Ask again
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted" data-testid="always-allowed-empty">
          None. "Always allow this file" on a permission card adds one: any chat may read or change it without asking.
        </p>
      )}
      {settings.fixedDenyRules.length > 0 && (
        <details className="fixed-rules">
          <summary>Always on: {settings.fixedDenyRules.length} rules for the Nightport folder</summary>
          <p className="small-label">
            Claude can't read .obsidian (Obsidian plugins keep keys there) or write notes, the library or research. It
            may change your about-me and rules only after you OK each change on a card, in every mode (the version
            before is kept in .history). In a chat folder it writes only in artifacts.
          </p>
          <pre className="tool-io" data-testid="fixed-rules">
            {settings.fixedDenyRules.join('\n')}
          </pre>
        </details>
      )}
    </>
  );
}

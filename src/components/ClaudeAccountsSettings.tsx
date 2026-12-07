import { useEffect, useState } from 'react';
import type { ClaudeAccountStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { SettingNote, SettingRow, SettingsGroup } from './SettingsKit';
import { claudeAccountsChanged } from '../claudeAccounts';

/**
 * My Claude accounts: the default one (the `claude` command's sign-in) and any I add, each signed in
 * on its own. A Claude chat runs on the one I pick when I start it; /helper uses the helper account.
 */
export function ClaudeAccountsSettings({ onError }: { onError(message: string): void }) {
  const [accounts, setAccounts] = useState<ClaudeAccountStatus[] | null>(null);
  const [name, setName] = useState('');
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const load = () =>
    unwrap(api.claudeAccounts.list({ status: true }))
      .then(setAccounts)
      .catch(report);
  useEffect(() => {
    void load();
    // Back from signing in in the console window: check again.
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const changed = (p: Promise<unknown>) =>
    void p
      .then(() => {
        claudeAccountsChanged();
        return load();
      })
      .catch(report);
  const typed = name.trim();
  return (
    <SettingsGroup
      title="Claude accounts"
      id="settings-claude-accounts"
      description="Each account signs in on its own. A Claude chat runs on the account you pick when you start it, and keeps it. Nightport never switches accounts on its own."
    >
      {accounts ? (
        <div data-testid="claude-accounts">
          {accounts.map((a) => (
            <div key={a.id} data-testid={`claude-account-${a.id}`}>
              <SettingRow
                label={a.name}
                hint={
                  <span className="set-status">
                    <span
                      className={`status-dot ${a.signedIn ? 'ok' : 'bad'}`}
                      aria-label={a.signedIn ? 'Signed in' : 'Not signed in'}
                    />
                    <span>
                      {a.detail}
                      {a.isDefault ? ". The claude command's sign-in." : ''}
                    </span>
                  </span>
                }
              >
                <button
                  type="button"
                  className="secondary small"
                  onClick={() => void unwrap(api.claudeAccounts.signIn({ id: a.id })).catch(report)}
                  data-testid={`claude-account-sign-in-${a.id}`}
                >
                  {a.signedIn ? 'Sign in again' : 'Sign in'}
                </button>
                {!a.isDefault && (
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => changed(unwrap(api.claudeAccounts.remove({ id: a.id })))}
                    data-testid={`claude-account-remove-${a.id}`}
                  >
                    Remove
                  </button>
                )}
              </SettingRow>
            </div>
          ))}
        </div>
      ) : (
        <SettingNote>Checking each account...</SettingNote>
      )}
      {accounts && accounts.length > 1 && (
        <SettingRow label="Helpers (/helper) use" htmlFor="claude-helper-account">
          <select
            id="claude-helper-account"
            value={accounts.find((a) => a.isHelper)?.id ?? accounts[0]!.id}
            onChange={(e) => changed(unwrap(api.claudeAccounts.setHelper({ id: e.target.value })))}
            data-testid="claude-helper-account"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </SettingRow>
      )}
      <SettingRow
        label="Add an account"
        htmlFor="claude-account-name"
        hint="Sign in opens a console window and your browser: finish there, then come back. Removing an account deletes its sign-in from Nightport, not the account."
      >
        <input
          id="claude-account-name"
          className="text-input"
          value={name}
          maxLength={30}
          placeholder="Work"
          onChange={(e) => setName(e.target.value)}
          data-testid="claude-account-name"
        />
        <button
          type="button"
          disabled={!typed}
          onClick={() => {
            changed(unwrap(api.claudeAccounts.add({ name: typed })));
            setName('');
          }}
          data-testid="claude-account-add"
        >
          Add
        </button>
      </SettingRow>
    </SettingsGroup>
  );
}

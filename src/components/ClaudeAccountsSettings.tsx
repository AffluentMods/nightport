import { useEffect, useState } from 'react';
import type { ClaudeAccountStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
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
    <>
      <h2>Claude accounts</h2>
      <p className="muted">
        Each account signs in on its own. A Claude chat runs on the account you pick when you start it, and keeps it.
        /helper starts its helper on the helper account. Nightport never switches accounts on its own.
      </p>
      {accounts ? (
        <div className="panel">
          <table className="status-table" data-testid="claude-accounts">
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id} data-testid={`claude-account-${a.id}`}>
                  <td className="status-name">
                    {a.name}
                    {a.isDefault && <div className="muted small-label">The claude command's sign-in</div>}
                  </td>
                  <td>
                    <span
                      className={`status-dot ${a.signedIn ? 'ok' : 'bad'}`}
                      aria-label={a.signedIn ? 'Signed in' : 'Not signed in'}
                    />
                    {a.detail}
                  </td>
                  <td className="account-actions">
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
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">Checking each account...</p>
      )}
      <p className="muted small-label">
        Sign in opens a console window and your browser: finish there, then come back. Removing an account deletes its
        sign-in from Nightport (not the account itself).
      </p>
      <div className="folder-row key-row">
        <label className="label" htmlFor="claude-account-name">
          Add an account
        </label>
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
      </div>
      {accounts && accounts.length > 1 && (
        <div className="folder-row key-row">
          <label className="label" htmlFor="claude-helper-account">
            Helpers (/helper) use
          </label>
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
        </div>
      )}
    </>
  );
}

import { useState, useEffect, useRef } from 'react';
import type { ZestSshStatus } from '../../electron/zestssh/types';
import { api, unwrap } from '../api';

export function SshSettings() {
  const [status, setStatus] = useState<ZestSshStatus>();
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [aliases, setAliases] = useState<string[]>([]);
  const token = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    unwrap(api.zestssh.status())
      .then((s) => {
        if (live) setStatus(s);
      })
      .catch(() => {
        if (live) setProblem('Could not load ZestSSH settings.');
      });
    return () => {
      live = false;
    };
  }, []);
  async function update(action: 'check' | 'off' | 'forget', port?: number) {
    if (busy) return;
    setBusy(true);
    setProblem('');
    setAliases([]);
    const rootToken = token.current?.value.trim();
    if (token.current) token.current.value = '';
    try {
      if (action === 'forget') {
        setStatus(await unwrap(api.zestssh.disconnect()));
        return;
      }
      if (action === 'off') {
        setStatus(await unwrap(api.zestssh.configure({ enabled: false })));
        return;
      }
      const saved = await unwrap(api.zestssh.configure({ enabled: true, port, ...(rootToken ? { rootToken } : {}) }));
      setStatus(saved);
      const current = await unwrap(api.zestssh.refresh());
      setStatus(current);
      if (current.state === 'ready') {
        const result = await unwrap(api.zestssh.listHostAliases({ refresh: false }));
        if (result.ok) setAliases(result.hosts.map((h) => h.alias));
        else setProblem(result.problem);
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Unable to update ZestSSH.');
      setStatus(await unwrap(api.zestssh.status()).catch(() => status));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="set-card" data-testid="zestssh-settings">
      <summary>ZestSSH on this computer{status && (status.enabled ? ' - Enabled' : ' - Off')}</summary>
      <p>Check host names from the installed ZestSSH app. This does not open a terminal or give chats access.</p>
      {status && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void update('check', Number(new FormData(e.currentTarget).get('port')));
          }}
        >
          <fieldset disabled={busy} style={{ border: 0, padding: 0, minWidth: 0, display: 'grid', gap: 10 }}>
            <label>
              Local MCP port{' '}
              <input
                name="port"
                key={status.port}
                type="number"
                min={1024}
                max={65535}
                required
                defaultValue={status.port}
              />
            </label>
            <label>
              Read-only MCP token{' '}
              <input
                aria-label="ZestSSH token"
                type="password"
                autoComplete="off"
                ref={token}
                maxLength={300}
                placeholder={status.configured ? 'Saved securely' : 'Paste from ZestSSH'}
                required={!status.configured}
              />
            </label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn primary" disabled={!status.storageAvailable}>
                {busy ? 'Working...' : status.enabled ? 'Save and check' : 'Enable and check'}
              </button>
              {status.enabled && (
                <button type="button" className="btn" onClick={() => void update('off')}>
                  Turn off
                </button>
              )}
              {status.configured && (
                <button className="btn" type="button" onClick={() => void update('forget')}>
                  Disconnect and forget token
                </button>
              )}
            </div>
          </fieldset>
          <p role="status">
            {!status.storageAvailable
              ? 'Protected storage is unavailable.'
              : status.enabled
                ? status.state === 'ready'
                  ? 'Connected - ' + status.hostCount + ' hosts'
                  : status.problem || 'Ready to check'
                : 'Off'}
          </p>
          {aliases.length > 0 && (
            <ul style={{ maxHeight: 180, overflow: 'auto' }}>
              {aliases.map((name, i) => (
                <li key={i}>{name}</li>
              ))}
            </ul>
          )}
        </form>
      )}
      {problem && <p role="alert">{problem}</p>}
    </details>
  );
}

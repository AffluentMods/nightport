import { useState, useEffect, useRef } from 'react';
import type { ZestSshStatus } from '../../electron/zestssh/types';
import { api, unwrap } from '../api';
import { FoldingRow } from '../settings/parts';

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
    <FoldingRow
      id="set-zestssh"
      testId="zestssh-settings"
      icon="terminal"
      title="ZestSSH"
      subtitle={
        status?.enabled
          ? 'On. It can say which servers the ZestSSH app on this computer knows'
          : 'See the names of the servers in the ZestSSH app on this computer'
      }
      button={status?.enabled ? 'More' : 'Set up'}
    >
      <p className="sp-note">
        Nightport reads only the names of your servers. It opens none of them, and your chats get nothing.
      </p>
      {status && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void update('check', Number(new FormData(e.currentTarget).get('port')));
          }}
        >
          <fieldset disabled={busy} style={{ border: 0, padding: 0, minWidth: 0, display: 'grid', gap: 10 }}>
            <label>
              The port ZestSSH shows under MCP server{' '}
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
              The token from there: Add an AI app, then Copy token{' '}
              <input
                aria-label="ZestSSH token"
                type="password"
                autoComplete="off"
                ref={token}
                maxLength={300}
                placeholder={status.configured ? 'Saved, locked away' : 'Paste it here'}
                required={!status.configured}
              />
            </label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn primary" disabled={!status.storageAvailable}>
                {busy ? 'Looking' : status.enabled ? 'Save and check' : 'Turn on and check'}
              </button>
              {status.enabled && (
                <button type="button" className="btn" onClick={() => void update('off')}>
                  Turn off
                </button>
              )}
              {status.configured && (
                <button className="btn" type="button" onClick={() => void update('forget')}>
                  Turn off and forget the token
                </button>
              )}
            </div>
          </fieldset>
          <p role="status">
            {!status.storageAvailable
              ? 'This computer has no safe place for the token, so it can not be kept.'
              : status.enabled
                ? status.state === 'ready'
                  ? `It works. ZestSSH knows ${status.hostCount} ${status.hostCount === 1 ? 'server' : 'servers'}`
                  : status.problem || 'Not checked yet'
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
    </FoldingRow>
  );
}

import { useState } from 'react';
import { isRemote } from '../remote/bridge';
import type { Connection } from '../../electron/shared/profiles';
import { shortKindLabel } from '../public-ui/catalog';
import {
  crewsUsingProfile,
  madeWithKey,
  profilesUsingConnection,
  type ProfilesStoreValue,
} from '../public-ui/profilesStore';
import { useRedactor } from '../recording';
import { Over } from '../settings/parts';
import { ChangeKeyDialog } from '../settings/popups/ChangeKeyDialog';
import { confirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';

function formatCheckTime(ts: number): string {
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60_000));
  if (diffMin < 1) return 'Checked just now';
  if (diffMin === 1) return 'Checked 1 min ago';
  if (diffMin < 60) return `Checked ${diffMin} min ago`;
  const hrs = Math.round(diffMin / 60);
  return `Checked ${hrs} hr ago`;
}

/** The keys and servers there are: test, change and remove each. Adding and changing one are popups (settings/popups). */
export function ConnectionsSettings({ store }: { store: ProfilesStoreValue }) {
  const { connections, profiles } = store;
  const r = useRedactor();
  /** What a check said, without the server's name and address while recording mode is on. */
  const said = (conn: Connection, text: string) => {
    if (!r.on) return text;
    let host = '';
    try {
      host = new URL(conn.baseUrl ?? '').host;
    } catch {
      // No address of its own.
    }
    const bare = [conn.baseUrl, host].reduce<string>((t, x) => (x ? t.replaceAll(x, 'your server') : t), text);
    return r.text(bare.replaceAll(conn.label, r.name(conn.label)));
  };
  const [changing, setChanging] = useState<Connection | null>(null);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The one that can't go yet, with what still runs on it. */
  const [inUse, setInUse] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const runCheck = async (conn: Connection) => {
    setCheckingId(conn.id);
    setError(null);
    try {
      const updated = await store.checkConnection(conn.id);
      if (updated.check?.ok) {
        setNotice(`"${r.name(updated.label)}": ${said(updated, updated.check.detail)}`);
      }
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setCheckingId(null);
    }
  };

  const remove = async (conn: Connection) => {
    setError(null);
    const usedBy = profilesUsingConnection(profiles, conn.id);
    // What I made or changed myself never goes along unasked: the row says which those are.
    if (!usedBy.every((p) => madeWithKey(p, conn))) {
      setInUse(inUse === conn.id ? null : conn.id);
      return;
    }
    setInUse(null);
    const groups = [...new Set(usedBy.flatMap((p) => crewsUsingProfile(store.crews, p.id).map((c) => r.name(c.name))))];
    const ais = usedBy.length > 1 ? 'AIs' : 'AI';
    const ok = await confirmDialog({
      title: usedBy.length ? `Remove the key and the ${ais} made with it?` : `Remove "${r.name(conn.label)}"?`,
      body: [
        usedBy.length
          ? `This removes "${r.name(conn.label)}" and ${usedBy.map((p) => `"${r.name(p.name)}"`).join(', ')}.`
          : '',
        conn.hasKey
          ? 'The key is deleted from this computer. At the company it still works until you end it there.'
          : '',
        usedBy.length ? 'Chats that ran on it stay and can be read. To go on in one, choose another AI there.' : '',
        groups.length ? `It also leaves ${groups.join(', ')}.` : '',
      ]
        .filter(Boolean)
        .join(' '),
      confirm: usedBy.length ? `Remove the key and the ${ais}` : 'Remove',
      danger: true,
    });
    if (!ok) return;
    try {
      await store.removeConnection(
        conn.id,
        usedBy.map((p) => p.id),
      );
      setNotice(`Removed "${r.name(conn.label)}".`);
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : String(ex));
    }
  };

  return (
    <div
      className="pub-stack"
      data-testid="connections-section"
      hidden={!connections.length && !notice && !error && !isRemote}
    >
      {notice && (
        <div className="pub-inline-notice" role="status">
          <Icon name="check" size={14} />
          <span>{notice}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss notice" onClick={() => setNotice(null)}>
            <Icon name="x" size={13} />
          </button>
        </div>
      )}

      {error && (
        <p className="pub-error" role="alert">
          {error}
        </p>
      )}

      {connections.length === 0 ? (
        isRemote && <p className="muted">Keys are added in Nightport on your computer.</p>
      ) : (
        <div className="panel pub-list" data-testid="connections-list">
          {connections.map((conn) => {
            const usedBy = profilesUsingConnection(profiles, conn.id);
            const own = usedBy.filter((p) => !madeWithKey(p, conn));
            const checking = checkingId === conn.id;
            const statusKind = checking
              ? 'untested'
              : conn.check === null
                ? 'untested'
                : conn.check.ok
                  ? 'verified'
                  : 'error';
            const statusText = checking
              ? 'Checking...'
              : conn.check === null
                ? 'Not tested'
                : conn.check.ok
                  ? 'Ready'
                  : 'Needs attention';
            return (
              <div key={conn.id} className="pub-row pub-key-row" data-testid={`connection-row-${conn.id}`}>
                <div className="pub-row-main">
                  <div className="pub-row-title-line">
                    <span className="pub-row-title">{r.name(conn.label)}</span>
                    <span className="pub-badge">{shortKindLabel(conn.kind)}</span>
                    <span className={`pub-status pub-status-${statusKind}`}>
                      <span className="pub-status-dot" aria-hidden="true" />
                      {statusText}
                    </span>
                  </div>
                  <div className="pub-row-meta">
                    {conn.hasKey && <span>Its key is locked away on this computer</span>}
                    {conn.baseUrl &&
                      (r.on ? <span>Its address is hidden</span> : <span className="mono">{conn.baseUrl}</span>)}
                    <span>
                      {usedBy.length === 0
                        ? 'None of your own versions uses it'
                        : usedBy.length === 1
                          ? '1 of your own versions uses it'
                          : `${usedBy.length} of your own versions use it`}
                    </span>
                    {conn.check && <span>{formatCheckTime(conn.check.at)}</span>}
                  </div>
                  {conn.check && !conn.check.ok && <p className="pub-error">{said(conn, conn.check.detail)}</p>}
                  {conn.check && conn.check.ok && conn.check.detail && (
                    <p className="pub-hint">{said(conn, conn.check.detail)}</p>
                  )}
                  {inUse === conn.id && own.length > 0 && (
                    <div className="pub-confirm-bar" role="alert" data-testid={`connection-in-use-${conn.id}`}>
                      <span>
                        {own.map((p) => r.name(p.name)).join(', ')} {own.length === 1 ? 'uses' : 'use'} this key. Under
                        Your own versions, change {own.length === 1 ? 'it' : 'them'} to another AI or delete{' '}
                        {own.length === 1 ? 'it' : 'them'}. Then the key can go.
                      </span>
                      <div className="pub-confirm-actions">
                        <button type="button" className="secondary" onClick={() => setInUse(null)}>
                          Close
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <div className="pub-row-actions">
                  <button type="button" className="secondary" onClick={() => void runCheck(conn)} disabled={checking}>
                    <Icon name="refresh" size={13} />
                    Test
                  </button>
                  {!isRemote && (
                    <>
                      <button
                        type="button"
                        className="secondary"
                        aria-label={`Change ${r.name(conn.label)}`}
                        onClick={() => {
                          setInUse(null);
                          setError(null);
                          setChanging(conn);
                        }}
                        data-testid={`connection-change-${conn.id}`}
                      >
                        Change
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove ${r.name(conn.label)}`}
                        onClick={() => void remove(conn)}
                        data-testid={`connection-remove-${conn.id}`}
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {changing && (
        <Over>
          <ChangeKeyDialog
            store={store}
            connection={changing}
            onSaved={(words) => {
              setChanging(null);
              setNotice(words);
            }}
            onClose={() => setChanging(null)}
          />
        </Over>
      )}
    </div>
  );
}

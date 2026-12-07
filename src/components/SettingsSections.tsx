import { useCallback, useEffect, useState } from 'react';
import type { AppInfo, ProviderStatus, Result, UpdateStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { COPYRIGHT_LINE } from '../public-ui/catalog';
import { hasDesktopBridge, type ProfilesStoreValue } from '../public-ui/profilesStore';
import { ClaudeAccountsSettings } from './ClaudeAccountsSettings';
import { DesktopLinkSettings } from './DesktopLinkSettings';
import { BrowserSettings } from './BrowserSettings';
import { Icon, ModelTag } from './Icon';
import { ImageSettings } from './ImageSettings';
import { McpSettings } from './McpSettings';
import { PhoneSettings } from './PhoneSettings';
import { ProfileSettings } from './ProfileSettings';
import { QuickAskSettings } from './QuickAskSettings';
import { SettingsEditors } from './SettingsEditors';
import { VaultSettings } from './VaultSettings';

export function SubscriptionsSection({ onError }: { onError(message: string): void }) {
  const [statuses, setStatuses] = useState<ProviderStatus[] | null>(null);
  const desktop = hasDesktopBridge();

  const loadStatuses = useCallback(() => {
    if (!desktop) return;
    setStatuses(null);
    unwrap(api.providers.status())
      .then(setStatuses)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  }, [desktop, onError]);

  useEffect(() => {
    loadStatuses();
  }, [loadStatuses]);

  return (
    <div className="pub-stack" data-testid="subscriptions-section">
      <p className="muted">CLI subscriptions and local sign-ins available in the private edition.</p>

      <div className="pub-legacy-group">
        <h2 id="settings-models">Models</h2>
        {statuses ? (
          <div className="panel">
            <table className="status-table" data-testid="provider-status">
              <tbody>
                {statuses
                  .filter((s) => !s.unused)
                  .map((s) => (
                    <tr key={s.id}>
                      <td className="status-name">
                        <ModelTag provider={s.id} />
                      </td>
                      <td>
                        <span
                          className={`status-dot ${s.ok ? 'ok' : 'bad'}`}
                          aria-label={s.ok ? 'Ready' : 'Needs attention'}
                        />
                        {s.detail}
                        {!s.ok && s.signIn && <div className="muted small-label">{s.signIn}</div>}
                        {s.path && <div className="small-label mono">{s.path}</div>}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">Checking each model...</p>
        )}
        <div className="row-actions">
          <button type="button" className="secondary" onClick={loadStatuses}>
            <Icon name="refresh" size={14} />
            Check again
          </button>
        </div>

        <ClaudeAccountsSettings onError={onError} />
      </div>
    </div>
  );
}

export function WorkspaceSection({
  store,
  onError,
  onEditNote,
}: {
  store: ProfilesStoreValue;
  onError(message: string): void;
  onEditNote(path: string): void;
}) {
  const { edition } = store;
  const desktop = hasDesktopBridge();

  return (
    <div className="pub-stack" data-testid="workspace-section">
      <p className="muted">Manage your local vault, memory, secret-file deny rules, and workspace tools for chats.</p>

      <div className="panel pub-card">
        <div className="pub-row-title-line">
          <span className="pub-row-title">Model-profile project folder tools</span>
          <span className="pub-badge">Read-only</span>
        </div>
        <p className="pub-hint">
          Model-profile chats can list, read, and search files inside that chat's project folder. No write or shell
          tools are given to API profiles.
        </p>

        <div className="pub-disclosure">
          <Icon name="shield" size={15} />
          <span>
            Anything a model reads is sent to that profile's provider. Files outside the project folder, symlinks
            pointing outside the folder, and files matching secret deny rules are always blocked.
          </span>
        </div>

        <div className="pub-invariants">
          <div className="pub-invariant-row">
            <span>Project folder boundary &amp; symlink check</span>
            <span className="pub-status pub-status-verified">
              <span className="pub-status-dot" aria-hidden="true" />
              Always on
            </span>
          </div>
          <div className="pub-invariant-row">
            <span>Secret-file deny rules (.env, keys, keystores, tokens)</span>
            <span className="pub-status pub-status-verified">
              <span className="pub-status-dot" aria-hidden="true" />
              Always on
            </span>
          </div>
        </div>
      </div>

      {desktop ? (
        <div className="pub-legacy-group">
          <QuickAskSettings onError={onError} />
          <ProfileSettings onError={onError} />
          <VaultSettings onError={onError} onEditNote={onEditNote} />
          <SettingsEditors onError={onError} />
          {edition === 'private' && <McpSettings onError={onError} />}
          {edition === 'private' && <BrowserSettings onError={onError} />}
          <ImageSettings onError={onError} />
        </div>
      ) : (
        <div className="panel pub-card">
          <div className="pub-row-title-line">
            <span className="pub-row-title">Local vault and deny rules</span>
            <span className="pub-badge">Desktop runtime</span>
          </div>
          <p className="muted">
            Your vault folder, secret deny rules, and local profile picture connect directly to the Nightport desktop
            backend when running inside Electron.
          </p>
        </div>
      )}
    </div>
  );
}

export function PhoneSection({ store, onError }: { store: ProfilesStoreValue; onError(message: string): void }) {
  const desktop = hasDesktopBridge();

  return (
    <div className="pub-stack" data-testid="phone-section">
      <div className="pub-disclosure">
        <Icon name="shield" size={15} />
        <span>
          Pair a phone over your local network or your own Tailscale. Conversations, folders, and model profiles sync
          with desktop; API keys stay on each device.
        </span>
      </div>

      {desktop ? (
        <div className="pub-legacy-group">
          {store.edition === 'private' && <PhoneSettings onError={onError} />}
          <DesktopLinkSettings onError={onError} />
        </div>
      ) : (
        <div className="panel pub-card">
          <div className="pub-row-title-line">
            <span className="pub-row-title">Desktop link</span>
            <span className="pub-badge">LAN / Tailscale</span>
          </div>
          <p className="muted">
            Desktop link lets the Nightport phone app use your chats on this PC, over your own network. Off by default.
          </p>
        </div>
      )}
    </div>
  );
}

export function UpdatesSection({ info }: { info: AppInfo | null }) {
  const desktop = hasDesktopBridge();
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const working = status?.state === 'checking' || status?.state === 'downloading';

  const run = useCallback((call: () => Promise<Result<UpdateStatus>>) => {
    setBusy(true);
    setError(null);
    unwrap(call())
      .then(setStatus)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  }, []);

  useEffect(() => {
    if (!desktop) return;
    run(() => api.update.status());
  }, [desktop, run]);

  // While it checks or downloads, the card follows along.
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => {
      unwrap(api.update.status())
        .then(setStatus)
        .catch(() => undefined);
    }, 1000);
    return () => clearInterval(t);
  }, [working]);

  const version = status?.version ?? info?.version;
  const offer = status?.offer ?? null;

  return (
    <div className="pub-stack" data-testid="updates-section">
      <div className="panel pub-card" data-testid="update-card">
        <div className="pub-row-title-line">
          <span className="pub-row-title">Nightport {version ?? '...'}</span>
          {status?.state === 'up-to-date' && <span className="pub-badge pub-badge-ok">Up to date</span>}
          {status?.state === 'ready' && offer && (
            <span className="pub-badge pub-badge-accent">{offer.version} ready to install</span>
          )}
        </div>

        {status && !status.available ? (
          <p className="pub-hint" data-testid="update-reason">
            {status.reason}
          </p>
        ) : (
          <>
            <div className="pub-row-meta">
              <span data-testid="update-last-check">
                Last checked:{' '}
                {status?.lastCheck
                  ? new Date(status.lastCheck).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
                  : 'never'}
              </span>
              {status?.state === 'checking' && <span>Checking...</span>}
              {status?.state === 'downloading' && status.progress && (
                <span>
                  Downloading {offer?.version}: {Math.floor((status.progress.received / status.progress.total) * 100)}%
                </span>
              )}
            </div>

            {offer && status?.state !== 'up-to-date' && offer.notes && (
              <p className="pub-row-note" data-testid="update-notes">
                {offer.notes}
              </p>
            )}

            {status?.error && <p className="pub-error">{status.error}</p>}

            {desktop && (
              <div className="row-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || working}
                  onClick={() => run(() => api.update.check())}
                  data-testid="update-check"
                >
                  <Icon name="refresh" size={14} />
                  Check now
                </button>
                {status?.state === 'ready' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => run(() => api.update.install())}
                    data-testid="update-install"
                  >
                    Install {offer?.version}
                  </button>
                )}
              </div>
            )}

            {status?.state === 'ready' && (
              <p className="pub-hint">
                {status.platform === 'windows'
                  ? 'The installer opens and Nightport closes so it can update.'
                  : status.platform === 'macos'
                    ? 'The disk image opens. Drag Nightport to Applications to replace this copy.'
                    : 'The new AppImage is shown in its folder, ready to run in place of this one.'}
              </p>
            )}
          </>
        )}

        {error && <p className="pub-error">{error}</p>}
      </div>

      {status?.available && (
        <p className="pub-hint">
          Nightport checks once a day. The release file is downloaded only when its signature, size and SHA-256 match,
          and nothing is installed until you choose Install. No information about this computer is sent.
        </p>
      )}
    </div>
  );
}

export function AboutSection({
  store,
  info,
  backup,
  onOpenDataFolder,
  onBackup,
}: {
  store: ProfilesStoreValue;
  info: AppInfo | null;
  backup: string | null;
  onOpenDataFolder(): void;
  onBackup(): void;
}) {
  const desktop = hasDesktopBridge();

  return (
    <div className="pub-stack" data-testid="about-section">
      <p className="muted">
        Nightport is desktop software for running your own model keys and local Ollama models side by side.
      </p>

      <dl className="info panel">
        {store.edition !== null && (
          <>
            <dt>Edition</dt>
            <dd>{store.edition === 'public' ? 'Public (Open Source)' : 'Private'}</dd>
          </>
        )}
        <dt>License</dt>
        <dd>GPL-3.0</dd>
        <dt>Version</dt>
        <dd>{info ? info.version : 'Loading...'}</dd>
        <dt>Build</dt>
        <dd>{info ? (info.packaged ? 'Installed' : 'Development (separate data folder)') : 'Loading...'}</dd>
        {info && (
          <>
            <dt>Data folder</dt>
            <dd className="mono">{info.userData}</dd>
            <dt>Database</dt>
            <dd className="mono">{info.database}</dd>
            <dt>Runtime</dt>
            <dd>
              Electron {info.electron}, Node {info.node}, SQLite {info.sqlite}
            </dd>
          </>
        )}
      </dl>

      {desktop && (
        <div className="row-actions">
          <button type="button" className="secondary" onClick={onOpenDataFolder} data-testid="open-data-folder">
            <Icon name="folder" size={14} />
            Open data folder
          </button>
          <button type="button" className="secondary" onClick={onBackup} data-testid="backup">
            Back up the database
          </button>
        </div>
      )}

      {backup && (
        <p className="muted" data-testid="backup-path">
          Saved a copy to {backup}
        </p>
      )}

      <p className="pub-copyright">{COPYRIGHT_LINE}</p>
    </div>
  );
}

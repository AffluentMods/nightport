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
import { AlwaysOn, SettingNote, SettingRow, SettingsGroup } from './SettingsKit';
import { ExcludedFolders, VaultSettings } from './VaultSettings';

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
      <SettingsGroup
        title="Plans you sign in to"
        id="settings-models"
        description="The model apps on this computer that run on a plan you already pay for, and whether each is ready."
        actions={
          <button type="button" className="secondary small" onClick={loadStatuses}>
            <Icon name="refresh" size={14} />
            Check again
          </button>
        }
      >
        {statuses ? (
          <div data-testid="provider-status">
            {statuses
              .filter((s) => !s.unused)
              .map((s) => (
                <SettingRow
                  key={s.id}
                  label={<ModelTag provider={s.id} />}
                  hint={
                    <>
                      {!s.ok && s.signIn && <div>{s.signIn}</div>}
                      {s.path && <div className="mono">{s.path}</div>}
                    </>
                  }
                >
                  <span className="set-status">
                    <span
                      className={`status-dot ${s.ok ? 'ok' : 'bad'}`}
                      aria-label={s.ok ? 'Ready' : 'Needs attention'}
                    />
                    {s.detail}
                  </span>
                </SettingRow>
              ))}
          </div>
        ) : (
          <SettingNote>Checking each model...</SettingNote>
        )}
      </SettingsGroup>

      <ClaudeAccountsSettings onError={onError} />
    </div>
  );
}

export function FolderSection({
  onError,
  onEditNote,
}: {
  onError(message: string): void;
  onEditNote(path: string): void;
}) {
  return (
    <div className="pub-stack" data-testid="folder-section">
      <VaultSettings onError={onError} onEditNote={onEditNote} />
    </div>
  );
}

/** What models may read and change: the fixed protections, hidden folders, deny rules, allowed files. */
export function SafetySection({ onError }: { onError(message: string): void }) {
  const desktop = hasDesktopBridge();
  return (
    <div className="pub-stack" data-testid="safety-section">
      <SettingsGroup
        title="Project folder tools"
        description="Anything a model reads is sent to that model's provider."
      >
        <SettingRow
          label="Model profiles can read the chat's project folder"
          hint="They list, read and search files there. API profiles get no tools that write or run commands."
        >
          <span className="pub-badge">Read-only</span>
        </SettingRow>
        <SettingRow
          label="Files outside the project folder"
          hint="Paths and links that lead outside the folder are blocked."
        >
          <AlwaysOn />
        </SettingRow>
        <SettingRow label="Secret files" hint=".env files, keys, keystores and tokens are never read.">
          <AlwaysOn />
        </SettingRow>
      </SettingsGroup>

      {desktop ? (
        <>
          <ExcludedFolders onError={onError} />
          <SettingsEditors onError={onError} />
        </>
      ) : (
        <SettingsGroup title="Deny rules and hidden folders">
          <SettingNote>These are set in Nightport on your computer.</SettingNote>
        </SettingsGroup>
      )}
    </div>
  );
}

export function ToolsSection({ onError }: { onError(message: string): void }) {
  return (
    <div className="pub-stack" data-testid="tools-section">
      <McpSettings onError={onError} />
      <BrowserSettings onError={onError} />
    </div>
  );
}

export function ImagesSection({ onError }: { onError(message: string): void }) {
  return (
    <div className="pub-stack" data-testid="images-section">
      <ImageSettings onError={onError} />
    </div>
  );
}

export function QuickAskSection({ onError }: { onError(message: string): void }) {
  return (
    <div className="pub-stack">
      <QuickAskSettings onError={onError} />
    </div>
  );
}

export function ProfileSection({ onError }: { onError(message: string): void }) {
  return (
    <div className="pub-stack" data-testid="profile-section">
      <ProfileSettings onError={onError} />
    </div>
  );
}

export function PhoneSection({ store, onError }: { store: ProfilesStoreValue; onError(message: string): void }) {
  const desktop = hasDesktopBridge();

  return (
    <div className="pub-stack" data-testid="phone-section">
      {desktop ? (
        <>
          {store.edition === 'private' && <PhoneSettings onError={onError} />}
          <DesktopLinkSettings onError={onError} />
        </>
      ) : (
        <SettingsGroup
          title="Desktop link"
          description="Lets the Nightport phone app use your chats on your computer, over your own network. Off by default."
        />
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

  const lastCheck = status?.lastCheck
    ? new Date(status.lastCheck).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : 'never';

  return (
    <div className="pub-stack" data-testid="updates-section">
      <SettingsGroup
        title="This version"
        description={
          status?.available
            ? 'Nightport checks once a day. A release is downloaded only when its signature, size and SHA-256 match, and nothing is installed until you choose Install. Nothing about this computer is sent.'
            : undefined
        }
      >
        <div data-testid="update-card">
          <SettingRow
            label={
              <span className="set-label-line">
                Nightport {version ?? '...'}
                {status?.state === 'up-to-date' && <span className="pub-badge pub-badge-ok">Up to date</span>}
                {status?.state === 'ready' && offer && (
                  <span className="pub-badge pub-badge-accent">{offer.version} ready to install</span>
                )}
              </span>
            }
            hint={
              status && !status.available ? (
                <span data-testid="update-reason">{status.reason}</span>
              ) : (
                <>
                  <span data-testid="update-last-check">Last checked: {lastCheck}</span>
                  {status?.state === 'checking' && <span>. Checking...</span>}
                  {status?.state === 'downloading' && status.progress && (
                    <span>
                      . Downloading {offer?.version}:{' '}
                      {Math.floor((status.progress.received / status.progress.total) * 100)}%
                    </span>
                  )}
                </>
              )
            }
          >
            {desktop && status?.available !== false && (
              <>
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
              </>
            )}
          </SettingRow>

          {status?.available && offer && status.state !== 'up-to-date' && offer.notes && (
            <SettingNote testId="update-notes">{offer.notes}</SettingNote>
          )}
          {status?.available && status.state === 'ready' && (
            <SettingNote>
              {status.platform === 'windows'
                ? 'The installer opens and Nightport closes so it can update.'
                : status.platform === 'macos'
                  ? 'The disk image opens. Drag Nightport to Applications to replace this copy.'
                  : 'The new AppImage is shown in its folder, ready to run in place of this one.'}
            </SettingNote>
          )}
          {status?.available && status.error && <SettingNote tone="bad">{status.error}</SettingNote>}
          {error && <SettingNote tone="bad">{error}</SettingNote>}
        </div>
      </SettingsGroup>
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
      <SettingsGroup title="This copy of Nightport">
        <dl className="set-facts">
          {store.edition !== null && (
            <div>
              <dt>Edition</dt>
              <dd>{store.edition === 'public' ? 'Public (open source)' : 'Private'}</dd>
            </div>
          )}
          <div>
            <dt>Version</dt>
            <dd>{info ? info.version : 'Loading...'}</dd>
          </div>
          <div>
            <dt>Build</dt>
            <dd>{info ? (info.packaged ? 'Installed' : 'Development (separate data folder)') : 'Loading...'}</dd>
          </div>
          <div>
            <dt>License</dt>
            <dd>GPL-3.0</dd>
          </div>
          {info && (
            <div>
              <dt>Runtime</dt>
              <dd>
                Electron {info.electron}, Node {info.node}, SQLite {info.sqlite}
              </dd>
            </div>
          )}
        </dl>
      </SettingsGroup>

      {info && (
        <SettingsGroup title="Your data">
          <SettingRow label="Data folder" hint={<span className="mono">{info.userData}</span>}>
            {desktop && (
              <button type="button" className="secondary" onClick={onOpenDataFolder} data-testid="open-data-folder">
                <Icon name="folder" size={14} />
                Open folder
              </button>
            )}
          </SettingRow>
          <SettingRow
            label="Database"
            hint={
              <>
                <span className="mono">{info.database}</span>
                {backup && <div data-testid="backup-path">Saved a copy to {backup}</div>}
              </>
            }
          >
            {desktop && (
              <button type="button" className="secondary" onClick={onBackup} data-testid="backup">
                Back up
              </button>
            )}
          </SettingRow>
        </SettingsGroup>
      )}

      <p className="pub-copyright">{COPYRIGHT_LINE}</p>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppInfo, Result, UpdateStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { updateNote } from '../updateNote';
import { useRedactor } from '../recording';
import { COPYRIGHT_LINE } from '../public-ui/catalog';
import { hasDesktopBridge, type ProfilesStoreValue } from '../public-ui/profilesStore';
import { AccountsSettings } from './AccountsSettings';
import { buildSanitizedDebugBundle } from './debugBundle';
import { AccountSettings } from './AccountSettings';
import { DesktopLinkSettings } from './DesktopLinkSettings';
import { BrowserSettings } from './BrowserSettings';
import { Icon } from './Icon';
import { useLoadingPhase } from './loadingPhase';
import { ImageSettings } from './ImageSettings';
import { McpSettings } from './McpSettings';
import { PhoneSettings } from './PhoneSettings';
import { ProjectProfilesSettings } from './ProjectProfilesSettings';
import { ProfileSettings } from './ProfileSettings';
import { QuickAskSettings } from './QuickAskSettings';
import { SettingsEditors } from './SettingsEditors';
import { AlwaysOn, SettingNote, SettingRow, SettingsGroup } from './SettingsKit';
import { ExcludedFolders, VaultSettings } from './VaultSettings';
import { WhatsNewDialog } from './WhatsNewDialog';

export function SubscriptionsSection({ onError }: { onError(message: string): void }) {
  const desktop = hasDesktopBridge();
  return (
    <div className="pub-stack" data-testid="subscriptions-section">
      {desktop ? (
        <AccountsSettings onError={onError} />
      ) : (
        <SettingNote>Accounts are set up on the computer.</SettingNote>
      )}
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
      <ProjectProfilesSettings onError={onError} />
      <McpSettings onError={onError} />
    </div>
  );
}

/** Chats in my browser: the Nightport extension, its setup and its sites. */
export function BrowserSection({ onError }: { onError(message: string): void }) {
  return (
    <div className="pub-stack" data-testid="browser-section">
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
          <AccountSettings onError={onError} />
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
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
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

          {status?.available && updateNote(status) && (
            <SettingNote testId="update-notes">{updateNote(status)}</SettingNote>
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

        <SettingRow label="What's new" hint={`See what changed in Nightport ${version ?? ''} and earlier releases.`}>
          <button
            type="button"
            className="secondary"
            onClick={() => setWhatsNewOpen(true)}
            data-testid="open-whats-new"
          >
            <Icon name="sparkle" size={14} />
            Release notes
          </button>
        </SettingRow>
      </SettingsGroup>

      <WhatsNewDialog open={whatsNewOpen} currentVersion={version} onClose={() => setWhatsNewOpen(false)} />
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
  const infoPhase = useLoadingPhase(!info);
  const r = useRedactor();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const copyDebugBundle = async () => {
    const bundle = buildSanitizedDebugBundle({
      edition: store.edition,
      info,
      platform: typeof navigator !== 'undefined' ? navigator.platform : undefined,
      viewport: typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : undefined,
      reducedMotion:
        typeof window !== 'undefined' && typeof window.matchMedia === 'function'
          ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
          : undefined,
      connectionsCount: store.connections.length,
      profilesCount: store.profiles.length,
      crewsCount: store.crews.length,
    });
    try {
      await navigator.clipboard.writeText(bundle);
      setCopyState('copied');
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopyState('idle'), 1800);
    } catch {
      setCopyState('failed');
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopyState('idle'), 2400);
    }
  };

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
            <dd aria-busy={!info || undefined}>{info ? info.version : infoPhase === 'loader' ? 'Loading...' : ''}</dd>
          </div>
          <div>
            <dt>Build</dt>
            <dd aria-busy={!info || undefined}>
              {info
                ? info.packaged
                  ? info.officialBuild
                    ? 'Official release'
                    : 'Installed (source build)'
                  : 'Development (separate data folder)'
                : infoPhase === 'loader'
                  ? 'Loading...'
                  : ''}
            </dd>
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
          <SettingRow label="Data folder" hint={<span className="mono">{r.path(info.userData)}</span>}>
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
                <span className="mono">{r.path(info.database)}</span>
                {backup && <div data-testid="backup-path">Saved a copy to {r.path(backup)}</div>}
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

      <SettingsGroup title="Diagnostics">
        <SettingRow
          label="Debug bundle"
          hint="Copies version, runtime, and sanitized paths for bug reports. Chat text, API keys, and user names are omitted."
        >
          <button
            type="button"
            className="secondary"
            onClick={() => void copyDebugBundle()}
            data-testid="copy-debug-bundle"
          >
            <Icon name={copyState === 'copied' ? 'check' : 'copy'} size={14} />
            {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : 'Copy debug bundle'}
          </button>
        </SettingRow>
      </SettingsGroup>

      <p className="pub-copyright">{COPYRIGHT_LINE}</p>
    </div>
  );
}

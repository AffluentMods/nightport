import { useEffect, useRef, useState } from 'react';
import type { AppInfo, Result, UpdateStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { isRemote } from '../remote/bridge';
import { updateNote } from '../updateNote';
import { installLabel, setUpdateStatus, useUpdates } from '../updates';
import { COPYRIGHT_LINE } from '../public-ui/catalog';
import { hasDesktopBridge, type ProfilesStoreValue } from '../public-ui/profilesStore';
import { AccountsSettings, ModelsOnPc } from './AccountsSettings';
import { buildSanitizedDebugBundle } from './debugBundle';
import { AccountSettings } from './AccountSettings';
import { DesktopLinkSettings } from './DesktopLinkSettings';
import { BrowserSettings } from './BrowserSettings';
import { Icon } from './Icon';
import { useLoadingPhase } from './loadingPhase';
import { ImageSettings } from './ImageSettings';
import { SshSettings } from './SshSettings';
import { useRecording } from '../recording';
import { McpSettings } from './McpSettings';
import { PhoneSettings } from './PhoneSettings';
import { ProjectProfilesSettings } from './ProjectProfilesSettings';
import { ProfileSettings } from './ProfileSettings';
import { QuickAskSettings } from './QuickAskSettings';
import { SettingsEditors } from './SettingsEditors';
import { AlwaysOn, SettingNote, SettingRow, SettingsGroup } from './SettingsKit';
import { ExcludedFolders, VaultSettings } from './VaultSettings';
import { UpdateDialog } from './UpdateDialog';
import { WhatsNewDialog } from './WhatsNewDialog';

export function SubscriptionsSection({ onError }: { onError(message: string): void }) {
  const desktop = hasDesktopBridge();
  return (
    <div className="pub-stack" data-testid="subscriptions-section">
      {isRemote ? (
        <ModelsOnPc onError={onError} />
      ) : desktop ? (
        <AccountsSettings onError={onError} />
      ) : (
        <SettingNote>Accounts are set up on the computer.</SettingNote>
      )}
    </div>
  );
}

/** In place of a section that only the PC can show or change, on a phone's page. */
export function OnPcSection({ what }: { what: string }) {
  return (
    <div className="pub-stack" data-testid="settings-on-pc">
      <SettingNote>{what} in Nightport on your computer.</SettingNote>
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
  const recording = useRecording().state.on;
  return (
    <div className="pub-stack" data-testid="tools-section">
      <ProjectProfilesSettings onError={onError} />
      <McpSettings onError={onError} />
      {!isRemote && !recording && hasDesktopBridge() && <SshSettings />}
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
      {isRemote ? (
        <OnPcSection what="Phones are paired and removed" />
      ) : desktop ? (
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
  const status = useUpdates();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [updateOpen, setUpdateOpen] = useState(false);
  const working = status?.state === 'checking' || status?.state === 'downloading' || status?.state === 'installing';

  const run = (call: () => Promise<Result<UpdateStatus>>) => {
    setBusy(true);
    setError(null);
    unwrap(call())
      .then(setUpdateStatus)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };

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
            ? 'Nightport checks every six hours. A release is kept only when its signature, size and SHA-256 match. Nothing about this computer is sent.'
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
                  <span className="pub-badge pub-badge-accent">{offer.version} is ready</span>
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
                    onClick={() => setUpdateOpen(true)}
                    data-testid="update-install"
                  >
                    {installLabel(status.way)}
                  </button>
                )}
              </>
            )}
          </SettingRow>

          {status?.available && updateNote(status) && (
            <SettingNote testId="update-notes">
              <span className="up-notes">{updateNote(status)}</span>
            </SettingNote>
          )}
          {status?.failed && (
            <SettingNote tone="bad" testId="update-failed-note">
              {status.failed.version} didn&apos;t install{status.failed.atQuit ? ' as Nightport closed' : ''}, so this
              is still {status.version}. {status.failed.atQuit && 'It is not tried again by itself.'}
            </SettingNote>
          )}
          {status?.available && status.error && <SettingNote tone="bad">{status.error}</SettingNote>}
          {error && <SettingNote tone="bad">{error}</SettingNote>}
        </div>

        {desktop && status && status.atQuit !== null && (
          <SettingRow
            label="Install updates when I quit"
            hint="A downloaded update goes in after Nightport has closed. Nightport never restarts by itself."
            htmlFor="update-at-quit"
          >
            <input
              id="update-at-quit"
              type="checkbox"
              role="switch"
              className="switch"
              checked={status.atQuit}
              disabled={busy}
              onChange={(e) => {
                const on = e.target.checked;
                run(() => api.update.setAtQuit({ on }));
              }}
              data-testid="update-at-quit"
            />
          </SettingRow>
        )}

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
      {updateOpen && status?.offer && <UpdateDialog status={status} onClose={() => setUpdateOpen(false)} />}
    </div>
  );
}

export function AboutSection({ store, info }: { store: ProfilesStoreValue; info: AppInfo | null }) {
  const desktop = hasDesktopBridge();
  const infoPhase = useLoadingPhase(!info);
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
      <SettingsGroup title="Support">
        <SettingRow label="Community help" hint="Ask a question or share an idea with the Affluent Labs community.">
          <a className="support-link" href="https://discord.gg/NnkUwxSdFX" target="_blank" rel="noopener noreferrer">
            Join Discord
          </a>
        </SettingRow>
        <SettingRow
          label="Private support"
          hint="For billing, account issues or security reports, contact us privately."
        >
          <a
            className="support-link"
            href="https://nightport.affluentlabs.dev/support"
            target="_blank"
            rel="noopener noreferrer"
          >
            Contact us
          </a>
        </SettingRow>
      </SettingsGroup>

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
        {desktop && info?.officialBuild && (
          <SettingRow label="Ask a person" hint="Opens Nightport's website. Paste the debug bundle into your message.">
            <button
              type="button"
              className="secondary"
              onClick={() => void api.app.openSupport()}
              data-testid="open-support"
            >
              Support page
            </button>
          </SettingRow>
        )}
      </SettingsGroup>

      <p className="pub-copyright">{COPYRIGHT_LINE}</p>
    </div>
  );
}

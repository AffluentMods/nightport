// Settings, Storage and backup: where my data is, a copy of it, and the room chats' own copies of a
// project take. Only a copy that is finished (nothing unsaved, all of it merged, quiet for a day) can go.
import { useCallback, useEffect, useState } from 'react';
import type { AppInfo, StorageCopy, StorageReport } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import type { DriveArchiveView, NightportApi } from '../../electron/shared/types';
import { isRemote } from '../remote/bridge';
import { useRecording, useRedactor } from '../recording';
import { AutoArchivedList, AutoArchiveSettingsCard, useAutoArchive } from './AutoArchiveControl';
import { confirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { SettingNote, SettingRow, SettingsGroup } from './SettingsKit';

export function roomWords(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const WHY: Record<StorageCopy['state'], string> = {
  finished: 'Everything in it is merged.',
  working: 'In use right now, so it stays.',
  unsaved: 'Has changes that are not committed, so it stays.',
  unmerged: 'Has work that is not merged yet, so it stays.',
  checkpoint: 'Has a checkpoint you can still go back to, so it stays.',
  recent: 'Merged, but used in the last day, so it stays for now.',
  unknown: "Nightport can't tell if its work is merged, so it stays.",
};

const sum = (list: StorageCopy[]) => list.reduce((n, c) => n + c.bytes, 0);

export function StorageSection({
  info,
  backup,
  onOpenDataFolder,
  onBackup,
  onError,
}: {
  info: AppInfo | null;
  backup: string | null;
  onOpenDataFolder(): void;
  onBackup(): void;
  onError(message: string): void;
}) {
  const recording = useRecording().state.on;
  const r = useRedactor();
  const [report, setReport] = useState<StorageReport | null>(null);
  const [looking, setLooking] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  const look = useCallback(async () => {
    setLooking(true);
    try {
      setReport(await unwrap(api.data.storage()));
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setLooking(false);
    }
  }, [onError]);
  useEffect(() => void look(), [look]);
  const autoArchive = useAutoArchive({ onArchived: () => void look(), onError });

  const copies = report?.copies ?? [];
  const finished = copies.filter((c) => c.state === 'finished');

  const clean = async (list: StorageCopy[]) => {
    const one = list.length === 1;
    const ok = await confirmDialog({
      title: one
        ? `Archive "${r.name(list[0]!.title)}" and delete its copy?`
        : `Archive ${list.length} chats and delete their copies?`,
      body: `This frees about ${roomWords(sum(list))}. The merged work stays in your project and the messages stay in Archived chats. Files git ignores, like build output, are deleted with the ${one ? 'copy' : 'copies'}.`,
      confirm: one ? 'Archive and delete the copy' : 'Archive and delete the copies',
      danger: true,
    });
    if (!ok) return;
    setCleaning(true);
    setSaid(null);
    let freed = 0;
    let done = 0;
    try {
      // One after the other; the first that can't go stops it, and its reason is shown.
      for (const c of list) {
        await unwrap(api.data.cleanCopy({ chatId: c.chatId }));
        freed += c.bytes;
        done++;
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      if (done)
        setSaid(
          `Freed about ${roomWords(freed)}. ${done === 1 ? 'The chat is' : `${done} chats are`} in Archived chats.`,
        );
      setCleaning(false);
      void look();
    }
  };

  return (
    <div className="pub-stack" data-testid="storage-section">
      <SettingsGroup title="Your data">
        {info && (
          <SettingRow label="Data folder" hint={<span className="mono">{r.path(info.userData)}</span>}>
            <button type="button" className="secondary" onClick={onOpenDataFolder} data-testid="open-data-folder">
              <Icon name="folder" size={14} />
              Open folder
            </button>
          </SettingRow>
        )}
        <SettingRow
          label="Back up"
          hint={
            <>
              Saves a copy of the database, with every chat in it, to a folder you pick.
              {report && ` It is ${roomWords(report.databaseBytes)}.`}
              {backup && <div data-testid="backup-path">Saved a copy to {r.path(backup)}</div>}
            </>
          }
        >
          <button type="button" className="secondary" onClick={onBackup} data-testid="backup">
            Back up now
          </button>
        </SettingRow>
        {report && report.updateCopies.count > 0 && (
          <SettingRow
            label="Copies from before updates"
            hint={`${report.updateCopies.count === 1 ? 'One copy' : `${report.updateCopies.count} copies`}, ${roomWords(report.updateCopies.bytes)}. Nightport makes one before an update changes your data, and only keeps the newest.`}
          />
        )}
      </SettingsGroup>

      <SettingsGroup
        title="Chats with their own copy"
        id="settings-copies"
        description="A chat that works in its own copy of a project keeps that whole copy on this computer. Once its work is merged, the copy can go."
        actions={
          <>
            <button
              type="button"
              className="secondary small"
              onClick={() => void look()}
              disabled={looking || cleaning}
              data-testid="storage-look"
            >
              <Icon name="refresh" size={14} />
              {looking ? 'Looking...' : 'Look again'}
            </button>
            {finished.length > 1 && (
              <button
                type="button"
                className="small"
                onClick={() => void clean(finished)}
                disabled={looking || cleaning}
                data-testid="storage-clean-all"
              >
                {cleaning ? 'Cleaning...' : `Clean up all ${finished.length} finished`}
              </button>
            )}
          </>
        }
      >
        {said && <SettingNote testId="storage-said">{said}</SettingNote>}
        {!report ? (
          <SettingNote>{looking ? 'Measuring each copy...' : 'Nothing measured yet.'}</SettingNote>
        ) : copies.length === 0 ? (
          <SettingNote testId="storage-none">No chat has a copy of its own right now.</SettingNote>
        ) : (
          copies.map((c) => (
            <SettingRow
              key={c.chatId}
              testId={`storage-copy-${c.chatId}`}
              label={r.name(c.title)}
              hint={
                <>
                  {r.name(c.projectName)}, {c.whole ? '' : 'at least '}
                  {roomWords(c.bytes)}. {WHY[c.state]}
                </>
              }
            >
              {c.state === 'finished' && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => void clean([c])}
                  disabled={looking || cleaning}
                  data-testid={`storage-clean-${c.chatId}`}
                >
                  Clean up
                </button>
              )}
            </SettingRow>
          ))
        )}
      </SettingsGroup>

      {!recording && !isRemote && <DriveArchiveSettings />}
      <AutoArchiveSettingsCard ctrl={autoArchive} id="settings-auto-archive" />
      <AutoArchivedList ctrl={autoArchive} />
    </div>
  );
}

function DriveArchiveSettings() {
  const [view, setView] = useState<DriveArchiveView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(input: Parameters<NightportApi['driveArchive']['run']>[0]) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setView(await unwrap(api.driveArchive.run(input)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open this archive.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="set-card"
      data-testid="drive-archive"
      onToggle={(e) => {
        if (e.currentTarget.open && !view && !busy) void run({ action: 'list' });
      }}
    >
      <summary>Google Drive asset archive</summary>
      <p>
        Choose a synced folder for this session. Nightport keeps the originals and checks local copies only. Check
        Google Drive separately for upload status and free space.
      </p>
      <fieldset disabled={busy} style={{ padding: 0, border: 0, minWidth: 0 }}>
        {view?.folder ? (
          <>
            <p style={{ overflowWrap: 'anywhere' }}>{view.folder}</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button type="button" className="secondary" onClick={() => void run({ action: 'archive' })}>
                Copy asset folder
              </button>
              <button type="button" className="secondary" onClick={() => void run({ action: 'list' })}>
                Refresh list
              </button>
            </div>
          </>
        ) : (
          <button type="button" className="secondary" onClick={() => void run({ action: 'enable' })}>
            Choose Drive folder and enable
          </button>
        )}
        {(view?.folder || error) && (
          <button type="button" className="secondary" onClick={() => void run({ action: 'disable' })}>
            Turn off archive
          </button>
        )}
        <p role="status">{busy ? 'Working...' : error || view?.message}</p>
        {view?.folder && view.records.length === 0 && <p>No archives in this folder yet.</p>}
        {view?.records.map(({ archiveId, sourceLabel, createdAt, fileCount, totalBytes }) => (
          <SettingRow
            key={archiveId}
            label={sourceLabel}
            hint={new Date(createdAt).toLocaleString() + ' / ' + fileCount + ' files / ' + roomWords(totalBytes)}
          >
            <button type="button" className="secondary" onClick={() => void run({ action: 'verify', archiveId })}>
              Verify locally
            </button>
            <button type="button" className="secondary" onClick={() => void run({ action: 'restore', archiveId })}>
              Restore to folder
            </button>
          </SettingRow>
        ))}
      </fieldset>
    </details>
  );
}

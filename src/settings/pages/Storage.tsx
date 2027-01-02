// Settings, Storage and backup: how much room Nightport takes and the way to get some back, a copy of my data, and
// where it all is. Only what is finished can go, and what a clean-up moves can come back.
import { useCallback, useEffect, useState } from 'react';
import type {
  DriveArchiveView,
  NightportApi,
  Result,
  StorageCopy,
  StorageReport,
  WorkingCleanupInfo,
} from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { AutoArchivedList, AutoArchiveSettingsCard, useAutoArchive } from '../../components/AutoArchiveControl';
import { useRecording, useRedactor } from '../../recording';
import { isRemote } from '../../remote/bridge';
import { roomWords } from '../../room';
import { Button, Card, confirmDialog, Row, Section, Switch } from '../../ui';
import { useVaultInfo } from '../../vault';
import { FoldingRow, OnYourComputer, Over, Setting, wordsOf, type SettingsContext } from '../parts';
import { CleanDialog } from '../popups/CleanDialog';
import { BackupRows, PutBackResult } from './Backup';
import { Head } from './Head';
import { SavedCopiesSection, useSavedCopies } from './SavedCopies';

const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
const chats = (n: number) => `${n} chat${n === 1 ? '' : 's'}`;

export function StoragePage({ info, desktop, onError }: SettingsContext) {
  const recording = useRecording().state.on;
  const r = useRedactor();
  const vault = useVaultInfo(1);
  const [report, setReport] = useState<StorageReport | null>(null);
  const [looking, setLooking] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [cleanup, setCleanup] = useState<WorkingCleanupInfo | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const here = desktop && !isRemote;
  const fail = useCallback((e: unknown) => onError(wordsOf(e)), [onError]);

  const look = useCallback(async () => {
    if (!here) return;
    setLooking(true);
    try {
      setReport(await unwrap(api.data.storage()));
    } catch (e) {
      fail(e);
    } finally {
      setLooking(false);
    }
  }, [here, fail]);
  useEffect(() => void look(), [look]);
  useEffect(() => {
    if (here) unwrap(api.vault.cleanupInfo()).then(setCleanup).catch(fail);
  }, [here, fail]);
  const saved = useSavedCopies(here, fail);
  const autoArchive = useAutoArchive({ onArchived: () => void look(), onError });

  const head = <Head title="Storage and backup" />;
  if (!here)
    return (
      <div className="sp-parts" data-testid="storage-section">
        {head}
        <OnYourComputer what="Backups are made and room is cleared" />
      </div>
    );

  const old = report?.oldFiles;
  const copies = report?.copies ?? [];
  const copied = copies.reduce((n, c) => n + c.bytes, 0);
  const forUndo = saved.copies?.bytes ?? 0;
  const total = report ? report.databaseBytes + report.updateCopies.bytes + copied + forUndo + (old?.bytes ?? 0) : 0;
  const atLeast = report && (old?.whole === false || copies.some((c) => !c.whole)) ? 'at least ' : '';
  const parts = report
    ? [
        `Chats ${roomWords(report.databaseBytes)}`,
        ...(forUndo ? [`saved copies for undo ${roomWords(forUndo)}`] : []),
        ...(old?.bytes ? [`old working files ${roomWords(old.bytes)}`] : []),
        ...(copied ? [`chats' own copies of projects ${roomWords(copied)}`] : []),
      ].join(', ')
    : '';

  return (
    <div className="sp-parts" data-testid="storage-section">
      {head}
      <PutBackResult onError={fail} />
      <div id="settings-storage">
        <Card>
          <Setting
            icon="archive"
            title={report ? `Nightport uses ${atLeast}${roomWords(total)}` : 'Measuring what Nightport uses'}
            subtitle={report ? `${parts}. Files of newer chats are not counted` : 'This can take a few seconds'}
            trailing={
              <Button
                size="sm"
                disabled={!old?.bytes || !cleanup}
                onClick={() => setCleaning(true)}
                testId="storage-clean-open"
              >
                {old && !old.bytes ? 'Nothing to clean up' : 'Clean up'}
              </Button>
            }
          />
          <BackupRows onError={fail} />
          <Setting
            icon="folder"
            title="Where things are kept"
            subtitle={
              <>
                In your own user folder
                {info && (
                  <>
                    : <span className="mono">{r.path(info.userData)}</span>
                  </>
                )}
              </>
            }
            trailing={
              <Button size="sm" onClick={() => void api.app.openDataFolder()} testId="open-data-folder">
                Open folder
              </Button>
            }
          />
          <Setting
            id="set-update-copies"
            icon="undo"
            title="Copies from before updates"
            subtitle={
              !report || report.updateCopies.count === 0
                ? 'None now. Nightport makes one before an update changes your data'
                : `${report.updateCopies.count === 1 ? 'One copy' : `${report.updateCopies.count} copies`}, ${roomWords(report.updateCopies.bytes)}. Made before an update changes your data; only the newest stay`
            }
          />
        </Card>
      </div>

      <SavedCopiesSection state={saved} />

      <div id="settings-folder">
        <Section title="Your Nightport folder" card>
          <Setting
            icon="folder"
            title={<span className="mono">{vault ? r.path(vault.root) : 'Looking'}</span>}
            subtitle={
              <span data-testid="vault-indexed">
                Each chat has a folder here with its text, your notes on it and its files.
                {vault && ` ${vault.indexed} note${vault.indexed === 1 ? '' : 's'} in search.`} AIs find and read notes,
                and never write one without you. They never see the .obsidian folder
              </span>
            }
            trailing={
              <Button
                size="sm"
                onClick={() => void unwrap(api.app.openFolder()).catch(fail)}
                testId="open-switchboard-folder"
              >
                Open folder
              </Button>
            }
          />
        </Section>
      </div>

      {cleanup && (
        <Cleanup
          info={cleanup}
          said={said}
          onInfo={(next, words) => {
            setCleanup(next);
            if (words) setSaid(words);
            void look();
          }}
          onError={fail}
        />
      )}

      <Copies report={report} looking={looking} look={look} onError={fail} />

      <div className="sp-old">
        <AutoArchiveSettingsCard ctrl={autoArchive} id="settings-auto-archive" />
        <AutoArchivedList ctrl={autoArchive} />
      </div>

      {!recording && <DriveArchive />}

      {cleaning && old && cleanup && (
        <Over>
          <CleanDialog
            bytes={old.bytes}
            days={cleanup.keepDays}
            onClose={() => setCleaning(false)}
            onDone={(done) => {
              setCleaning(false);
              setCleanup(done.info);
              setSaid(`Moved ${files(done.files)} from ${chats(done.chats)} to the trash.`);
              void look();
            }}
          />
        </Over>
      )}
    </div>
  );
}

/** Old working files out of the way, by itself or now. Nothing is deleted, and the last time can be put back. */
function Cleanup({
  info,
  said,
  onInfo,
  onError,
}: {
  info: WorkingCleanupInfo;
  said: string | null;
  onInfo(next: WorkingCleanupInfo, words?: string): void;
  onError(e: unknown): void;
}) {
  const [busy, setBusy] = useState(false);
  const run = <T extends { info: WorkingCleanupInfo }>(work: Promise<Result<T>>, words: (r: T) => string) => {
    setBusy(true);
    unwrap(work)
      .then((r) => onInfo(r.info, words(r)))
      .catch(onError)
      .finally(() => setBusy(false));
  };
  const last = info.last;
  return (
    <div id="set-clean">
      <Section
        title="Old working files"
        description={`Files you attach and what a chat makes, once the chat was not opened for ${info.keepDays} days. They go to the .trash folder in your Nightport folder. Its text and notes stay.`}
        card
      >
        <Setting
          title="Clean up by itself"
          subtitle="When Nightport starts, and once a day"
          trailing={
            <Switch
              id="working-cleanup"
              checked={info.enabled}
              onChange={(enabled) =>
                void unwrap(api.vault.setCleanup({ enabled }))
                  .then((next) => onInfo(next))
                  .catch(onError)
              }
              label="Clean up old working files by itself"
              testId="working-cleanup"
            />
          }
        />
        <Setting
          title="Last time"
          subtitle={
            <span data-testid="working-cleanup-status" aria-live="polite">
              {said ??
                (last
                  ? `${files(last.files)} from ${chats(last.chats)} moved on ${new Date(last.at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}.`
                  : 'Nothing is in the trash from a clean-up.')}
            </span>
          }
          trailing={
            <>
              {last && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    run(api.vault.undoCleanup(), (r) =>
                      r.kept
                        ? `Put back ${files(r.restored)}. ${files(r.kept)} stayed in the trash because a new file has the same name.`
                        : `Put back ${files(r.restored)}.`,
                    )
                  }
                  testId="working-cleanup-undo"
                >
                  Put them back
                </Button>
              )}
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  run(api.vault.cleanupNow(), (r) =>
                    r.files
                      ? `Moved ${files(r.files)} from ${chats(r.chats)} to the trash.`
                      : `No chat has gone ${info.keepDays} days with files in it.`,
                  )
                }
                testId="working-cleanup-now"
              >
                Clean up now
              </Button>
            </>
          }
        />
      </Section>
    </div>
  );
}

const WHY: Record<StorageCopy['state'], string> = {
  finished: 'Everything in it is in your project.',
  working: 'In use right now, so it stays.',
  unsaved: 'Has changes that are not saved in the project, so it stays.',
  unmerged: 'Has work that is not in your project yet, so it stays.',
  checkpoint: 'Has a point you can still go back to, so it stays.',
  recent: 'Finished, but used in the last day, so it stays for now.',
  unknown: "Nightport can't tell if its work is in your project, so it stays.",
};
const sum = (list: StorageCopy[]) => list.reduce((n, c) => n + c.bytes, 0);

/** Chats that worked in a whole copy of a project of their own, and how much room each takes. */
function Copies({
  report,
  looking,
  look,
  onError,
}: {
  report: StorageReport | null;
  looking: boolean;
  look(): Promise<void>;
  onError(e: unknown): void;
}) {
  const r = useRedactor();
  const [cleaning, setCleaning] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const copies = report?.copies ?? [];
  const finished = copies.filter((c) => c.state === 'finished');

  const clean = async (list: StorageCopy[]) => {
    const one = list.length === 1;
    const ok = await confirmDialog({
      title: one
        ? `Archive "${r.name(list[0]!.title)}" and delete its copy?`
        : `Archive ${list.length} chats and delete their copies?`,
      body: `This frees about ${roomWords(sum(list))}. The finished work stays in your project and the messages stay in Archived chats. Files git ignores, like build output, are deleted with the ${one ? 'copy' : 'copies'}.`,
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
      onError(e);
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
    <div id="settings-copies">
      <Section
        title="Chats' own copies of a project"
        description="A chat that worked in its own copy keeps all of it on this computer. Once its work is in your project, the copy can go."
        actions={
          <>
            <Button
              size="sm"
              icon="refresh"
              onClick={() => void look()}
              disabled={looking || cleaning}
              testId="storage-look"
            >
              {looking ? 'Looking' : 'Look again'}
            </Button>
            {finished.length > 1 && (
              <Button
                size="sm"
                onClick={() => void clean(finished)}
                disabled={looking || cleaning}
                testId="storage-clean-all"
              >
                {cleaning ? 'Cleaning up' : `Clean up all ${finished.length} finished`}
              </Button>
            )}
          </>
        }
        card
      >
        {!report ? (
          <Row title={looking ? 'Measuring each copy' : 'Nothing measured yet'} />
        ) : copies.length === 0 ? (
          <Row title="No chat has a copy of its own now" testId="storage-none" />
        ) : (
          copies.map((c) => (
            <div key={c.chatId} data-testid={`storage-copy-${c.chatId}`}>
              <Setting
                title={r.name(c.title)}
                subtitle={`${r.name(c.projectName)}, ${c.whole ? '' : 'at least '}${roomWords(c.bytes)}. ${WHY[c.state]}`}
                trailing={
                  c.state === 'finished' && (
                    <Button
                      size="sm"
                      onClick={() => void clean([c])}
                      disabled={looking || cleaning}
                      aria-label={`Clean up the copy of ${r.name(c.title)}`}
                      testId={`storage-clean-${c.chatId}`}
                    >
                      Clean up
                    </Button>
                  )
                }
              />
            </div>
          ))
        )}
      </Section>
      {said && (
        <p className="sp-note" role="status" data-testid="storage-said">
          {said}
        </p>
      )}
    </div>
  );
}

/** Copies of asset folders in a folder Google Drive keeps in step. Nightport checks only the local side. */
function DriveArchive() {
  const [view, setView] = useState<DriveArchiveView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (input: Parameters<NightportApi['driveArchive']['run']>[0]) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setView(await unwrap(api.driveArchive.run(input)));
    } catch (e) {
      setError(wordsOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <FoldingRow
        id="set-drive"
        testId="drive-archive"
        icon="archive"
        title="Google Drive asset archive"
        subtitle="Keeps copies of big asset folders in a folder that Google Drive syncs"
      >
        <p className="sp-note">
          Pick a synced folder, for as long as Nightport is open. Your originals stay. Nightport checks only the copy on
          this computer: look in Google Drive for the upload and free space.
        </p>
        <fieldset className="sp-stack sp-plain" disabled={busy}>
          {view?.folder ? (
            <>
              <p className="sp-break">{view.folder}</p>
              <div className="sp-buttons">
                <Button size="sm" onClick={() => void run({ action: 'archive' })}>
                  Copy an asset folder
                </Button>
                <Button size="sm" onClick={() => void run({ action: 'list' })}>
                  Look again
                </Button>
              </div>
            </>
          ) : (
            <div className="sp-buttons">
              <Button size="sm" onClick={() => void run({ action: 'enable' })}>
                Pick the Drive folder
              </Button>
              <Button size="sm" onClick={() => void run({ action: 'list' })}>
                See what is there
              </Button>
            </div>
          )}
          {(view?.folder || error) && (
            <div className="sp-buttons">
              <Button size="sm" onClick={() => void run({ action: 'disable' })}>
                Turn it off
              </Button>
            </div>
          )}
          <p role="status">{busy ? 'Working.' : error || view?.message}</p>
          {view?.folder && view.records.length === 0 && <p>Nothing is archived in this folder yet.</p>}
          {view?.records.map(({ archiveId, sourceLabel, createdAt, fileCount, totalBytes }) => (
            <Setting
              key={archiveId}
              title={sourceLabel}
              subtitle={`${new Date(createdAt).toLocaleString()}, ${files(fileCount)}, ${roomWords(totalBytes)}`}
              trailing={
                <>
                  <Button size="sm" onClick={() => void run({ action: 'verify', archiveId })}>
                    Check it
                  </Button>
                  <Button size="sm" onClick={() => void run({ action: 'restore', archiveId })}>
                    Put it in a folder
                  </Button>
                </>
              }
            />
          ))}
        </fieldset>
      </FoldingRow>
    </Card>
  );
}

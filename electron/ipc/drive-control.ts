import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { dialog, type BrowserWindow } from 'electron';
import { DriveArchiveAdapter } from '../drive-archive/adapter';
import { DriveArchiveError } from '../drive-archive/types';
import { UserError } from '../store/repo';
import type { DriveArchiveView } from '../shared/types';
import type { Input } from './contract';

const files = (n: number) => n + (n === 1 ? ' file' : ' files');

// Paths come only from native desktop pickers. No folder is remembered across app restarts.
export function createDriveArchiveControl(window: () => BrowserWindow | null, protectedLiveDirs: string[]) {
  let folder: string | null = null;
  let busy = false;
  return async (input: Input<'driveArchive:run'>): Promise<DriveArchiveView> => {
    if (busy) throw new UserError('Another archive operation is still running.');
    busy = true;
    try {
      const win = window();
      if (!win) throw new UserError('Open the desktop window first.');
      const pick = async (title: string) => {
        const choice = await dialog.showOpenDialog(win, { title, properties: ['openDirectory'] });
        return choice.canceled ? undefined : choice.filePaths[0];
      };
      const confirm = async (message: string, detail: string, label: string) =>
        (
          await dialog.showMessageBox(win, {
            type: 'question',
            message,
            detail,
            buttons: ['Cancel', label],
            defaultId: 0,
            cancelId: 0,
          })
        ).response === 1;
      let message = '';
      if (input.action === 'disable') folder = null;
      const selected =
        input.action === 'enable' ? await pick('Choose a Drive folder for Nightport archives') : undefined;
      const driveFolder = selected ?? folder;
      if (!driveFolder) {
        if (!['enable', 'list', 'disable'].includes(input.action)) throw new UserError('Choose a Drive folder first.');
        return { folder: null, records: [], message };
      }
      const adapter = new DriveArchiveAdapter({ enabled: true, driveFolder, protectedLiveDirs });
      if (input.action === 'archive') {
        const sourceDir = await pick('Choose an asset folder to copy');
        if (
          sourceDir &&
          (await confirm(
            'Copy this entire folder to Drive?',
            sourceDir +
              '\n\nDestination: ' +
              driveFolder +
              '\nYour sync client may upload these files. Originals stay in place.',
            'Copy folder',
          ))
        ) {
          const result = await adapter.archive({
            archiveId: randomUUID(),
            sourceDir,
            sourceLabel: path.basename(sourceDir),
          });
          message = [
            result.localValidation.valid
              ? 'Copied and verified locally.'
              : 'Local verification failed. Keep the originals.',
            ...result.spaceAssessment.warnings,
          ].join(' ');
        }
      } else if (input.action === 'verify') {
        const check = await adapter.verifyLocalStage(input.archiveId);
        message = check.valid
          ? 'Verified ' + files(check.checkedFiles) + ' locally.'
          : 'Local verification failed. Keep the originals.';
      } else if (input.action === 'restore') {
        const destinationDir = await pick('Choose an empty folder for the restored files');
        if (destinationDir) {
          const plan = await adapter.planRestore(input.archiveId, destinationDir);
          if (!plan.canRestore)
            throw new UserError(plan.blockingReasons.join(' ') || 'Choose a different empty destination.');
          if (
            await confirm(
              'Restore ' + files(plan.filesToRestore) + '?',
              destinationDir + '\nExisting files will never be overwritten.',
              'Restore',
            )
          ) {
            const result = await adapter.restore({ archiveId: input.archiveId, destinationDir });
            message = 'Restored and verified ' + files(result.verifiedCount) + '.';
          }
        }
      }
      const records = (await adapter.listArchives()).map(({ archiveId, createdAt, sourceLabel, totals }) => ({
        archiveId,
        createdAt,
        sourceLabel,
        fileCount: totals.fileCount,
        totalBytes: totals.totalBytes,
      }));
      folder = driveFolder;
      return { folder, records: records.sort((a, b) => b.createdAt.localeCompare(a.createdAt)), message };
    } catch (error) {
      if (error instanceof DriveArchiveError) throw new UserError(error.message);
      throw error;
    } finally {
      busy = false;
    }
  };
}

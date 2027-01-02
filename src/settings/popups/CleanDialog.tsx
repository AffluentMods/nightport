// Old working files out of the way. They go to the trash in my Nightport folder, and come back from there.
import { useState } from 'react';
import type { WorkingCleanupInfo } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { roomWords } from '../../room';
import { Button, Dialog } from '../../ui';
import { wordsOf } from '../parts';

export function CleanDialog({
  bytes,
  days,
  onDone,
  onClose,
}: {
  bytes: number;
  days: number;
  onDone(r: { files: number; chats: number; info: WorkingCleanupInfo }): void;
  onClose(): void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const clean = () => {
    setBusy(true);
    unwrap(api.vault.cleanupNow())
      .then(onDone)
      .catch((e: unknown) => {
        setProblem(wordsOf(e));
        setBusy(false);
      });
  };
  return (
    <Dialog
      danger
      title={`Clean up ${roomWords(bytes)}?`}
      subtitle={`Old working files from chats you have not opened for ${days} days.`}
      onClose={onClose}
      testId="clean-dialog"
      footer={
        <>
          <Button kind="quiet" onClick={onClose} data-cancel>
            Cancel
          </Button>
          <Button kind="main" disabled={busy} onClick={clean} testId="clean-confirm">
            {busy ? 'Cleaning up' : 'Clean up'}
          </Button>
        </>
      }
    >
      <p>
        Chats, notes and your projects stay. The files go to the .trash folder in your Nightport folder first, so you
        can bring them back. Empty that folder to get the room on the disk.
      </p>
      {problem && (
        <p className="sp-problem" role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  );
}

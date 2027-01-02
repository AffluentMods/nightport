// A backup, made and put back: what is in it and what is not, in words, before anything here changes.
import { useEffect, useState } from 'react';
import type { BackupContents, BackupMade } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { useRedactor } from '../../recording';
import { roomWords } from '../../room';
import { Button, Dialog, Fold } from '../../ui';
import { date, holdsWords, leftOutWords, listed, lookWords, NEVER_IN } from '../backup-words';
import { wordsOf } from '../parts';

export function BackupMadeDialog({ made, onClose }: { made: BackupMade; onClose(): void }) {
  const r = useRedactor();
  const out = leftOutWords(made.leftOut);
  return (
    <Dialog
      title="Your backup is made"
      subtitle={`${holdsWords(made.holds)}, and your settings.`}
      onClose={onClose}
      testId="backup-made"
      footer={
        <Button kind="main" onClick={onClose} testId="backup-made-done">
          Done
        </Button>
      }
    >
      <div className="sp-stack">
        <p>
          It is one file, {roomWords(made.bytes)}:{' '}
          <span className="mono sp-break" data-testid="backup-path">
            {r.path(made.file)}
          </span>
        </p>
        {out.length > 0 && (
          <div data-testid="backup-left-out">
            <p>
              <strong>Not in it this time</strong>
            </p>
            <ul className="sp-list">
              {out.map(({ words, names }) => (
                <li key={words}>
                  {words}
                  {names.length > 0 && `: ${listed(names.map((n) => r.name(n)))}`}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="sp-note">{NEVER_IN} Keep the file private: your chats in it can be read.</p>
      </div>
    </Dialog>
  );
}

/** The chosen file, and the question. Nightport restarts on a yes, and keeps what is here now in a folder. */
export function UseBackupDialog({ contents, onClose }: { contents: BackupContents; onClose(): void }) {
  const r = useRedactor();
  const [work, setWork] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const database = contents.kind === 'database';

  useEffect(() => {
    unwrap(api.backup.work())
      .then(setWork)
      .catch((e: unknown) => setProblem(wordsOf(e)));
  }, []);

  const close = () => {
    if (busy) return;
    void api.backup.forget();
    onClose();
  };
  const putBack = async () => {
    setBusy(true);
    setProblem(null);
    const said = await api.backup.putBack({ id: contents.id, stopWork: work !== null });
    // Nightport restarts now: the button stays as it is until then.
    if (said.ok) return;
    setBusy(false);
    // Something began since this opened: that is said, and asked again.
    if (said.code === 'backup_work') setWork(said.error);
    else setProblem(said.error);
  };

  return (
    <Dialog
      danger
      title="Put this backup back?"
      subtitle={
        contents.made
          ? `Made on ${date(contents.made)}${contents.app ? ` by Nightport ${contents.app}` : ''}.`
          : 'The file does not say when it was made.'
      }
      onClose={close}
      testId="use-backup"
      footer={
        <>
          <Button kind="quiet" onClick={close} disabled={busy} data-cancel>
            Not now
          </Button>
          <Button kind="main" disabled={busy} onClick={() => void putBack()} testId="use-backup-confirm">
            {busy ? 'Getting it ready' : work ? 'Stop the work and restart' : 'Put it back and restart'}
          </Button>
        </>
      }
    >
      <div className="sp-stack">
        <p data-testid="use-backup-holds">
          In it: {holdsWords(contents)}, and your settings.
          {contents.lastMessageAt && ` The last message is from ${date(contents.lastMessageAt)}.`}
        </p>
        {(contents.projects.length > 0 || contents.memory.length > 0) && (
          <Fold summary="See what is in it" testId="use-backup-more">
            {contents.projects.length > 0 && (
              <p>
                Projects: {listed(contents.projects.map((n) => r.name(n)))}. Only the list: the folders on this computer
                stay as they are.
              </p>
            )}
            {contents.memory.length > 0 && (
              <p>What your AIs remember: {listed(contents.memory.map((n) => r.name(n)))}.</p>
            )}
          </Fold>
        )}
        <p>
          Your chats and settings go back to how they were then. What is here now is kept in a folder, so nothing is
          lost. <span data-testid="use-backup-look">{lookWords(contents)}</span>{' '}
          {database
            ? 'This is an older copy without notes, so your notes stay as they are.'
            : 'Notes you made since stay.'}
        </p>
        <p className="sp-note">
          Things that act by themselves, such as schedules and tool servers, can be off afterwards until you say yes
          again. Nightport lists them after the restart.
        </p>
        <p className="sp-note" data-testid="use-backup-never">
          {NEVER_IN} Those don't come back with it.
        </p>
        {work && (
          <p role="status" data-testid="use-backup-work">
            {work}
          </p>
        )}
        {problem && (
          <p className="sp-problem" role="alert">
            {problem}
          </p>
        )}
      </div>
    </Dialog>
  );
}

// Settings, Storage and backup: making a backup, using one, and how the last one that was put back went.
import { useCallback, useEffect, useState } from 'react';
import type { BackupContents, BackupMade, BackupPutBack, BackupStatus } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { useRedactor } from '../../recording';
import { Button, Card } from '../../ui';
import { daysAgo, offWords } from '../backup-words';
import { Over, Setting } from '../parts';
import { BackupMadeDialog, UseBackupDialog } from '../popups/BackupDialogs';

export function BackupRows({ onError }: { onError(e: unknown): void }) {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [asking, setAsking] = useState(false);
  const [made, setMade] = useState<BackupMade | null>(null);
  const [chosen, setChosen] = useState<BackupContents | null>(null);

  const look = useCallback(() => unwrap(api.backup.status()).then(setStatus).catch(onError), [onError]);
  useEffect(() => void look(), [look]);
  // One can have been started before this page was opened again, and a large one takes a while.
  const busy = status?.busy ?? null;
  useEffect(() => {
    if (!asking && !busy) return;
    const timer = window.setInterval(() => void look(), 700);
    return () => window.clearInterval(timer);
  }, [asking, busy, look]);

  const ask = <T,>(work: Promise<T | null>, done: (got: T) => void) => {
    setAsking(true);
    work
      .then((got) => got && done(got))
      .catch(onError)
      .finally(() => {
        setAsking(false);
        void look();
      });
  };
  const last = status?.last;

  return (
    <>
      <Setting
        id="set-backup"
        icon="archive"
        title="Back up"
        subtitle={
          <span role="status" data-testid="backup-last">
            {busy === 'making'
              ? 'Making your backup. You can go on working'
              : last
                ? `Last backup: ${daysAgo(last.at)}`
                : 'One file with your chats, settings and notes. None made yet'}
          </span>
        }
        trailing={
          <Button
            size="sm"
            disabled={asking || busy !== null}
            onClick={() => ask(unwrap(api.backup.make()), setMade)}
            testId="backup"
          >
            Back up now
          </Button>
        }
      />
      <Setting
        id="set-use-backup"
        icon="undo"
        title="Use a backup"
        subtitle={
          <span role="status">
            {busy === 'looking'
              ? 'Checking the file'
              : busy === 'preparing'
                ? 'Getting it ready'
                : 'Puts your chats and settings back as they were then'}
          </span>
        }
        trailing={
          <Button
            size="sm"
            disabled={asking || busy !== null}
            onClick={() => ask(unwrap(api.backup.choose()), setChosen)}
            testId="use-backup-choose"
          >
            Choose one
          </Button>
        }
      />
      {made && (
        <Over>
          <BackupMadeDialog made={made} onClose={() => setMade(null)} />
        </Over>
      )}
      {chosen && (
        <Over>
          <UseBackupDialog contents={chosen} onClose={() => setChosen(null)} />
        </Over>
      )}
    </>
  );
}

/** How putting one back went, after the restart, until it is read. */
export function PutBackResult({ onError }: { onError(e: unknown): void }) {
  const r = useRedactor();
  const [went, setWent] = useState<BackupPutBack | null>(null);
  useEffect(() => {
    unwrap(api.backup.status())
      .then((now) => setWent(now.putBack))
      .catch(onError);
  }, [onError]);
  if (!went) return null;
  const off = went.off ? offWords(went.off, (n) => r.name(n)) : [];
  const from = went.made ? ` of ${new Date(went.made).toLocaleDateString(undefined, { dateStyle: 'long' })}` : '';
  return (
    <div id="set-put-back" data-testid="put-back-result">
      <Card>
        <div className="sp-pad sp-stack" role="status">
          <h2 className="sp-result">{went.ok ? `Your backup${from} is back` : 'The backup was not put back'}</h2>
          {went.reason && <p>{went.reason}</p>}
          {!went.ok && <p>Everything is as it was before.</p>}
          {went.ok && went.kept && (
            <p>
              What was here before is kept in <span className="mono sp-break">{r.path(went.kept)}</span>
            </p>
          )}
          {off.length > 0 && (
            <>
              <p>Off or different until you say yes again:</p>
              <ul className="sp-list" data-testid="put-back-off">
                {off.map((words) => (
                  <li key={words}>{words}</li>
                ))}
              </ul>
            </>
          )}
          <div className="sp-buttons">
            <Button
              size="sm"
              onClick={() => {
                setWent(null);
                void unwrap(api.backup.seen()).catch(onError);
              }}
              testId="put-back-seen"
            >
              Got it
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

import { useCallback, useEffect, useId, useState } from 'react';
import type { ArchivedChat } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { isRemote } from '../remote/bridge';
import { HERE } from '../systemWords';
import { Button, Card, EmptyState, Fold, LoadingState, Page, Row, SearchField, Select, Switch } from '../ui';
import { AutoArchivedList, useAutoArchive, type AutoArchiveController } from './AutoArchiveControl';
import { ChatMark } from './ChatMark';
import { confirmDialog } from './ConfirmDialog';
import { exactDay, putAwayWords } from './find/put-away';
import { useAiName } from './needs/useAiName';
import { ReadArchivedDialog } from './ReadArchivedDialog';
import './archived.css';

const SHOWN = 30;
const DAYS = [7, 14, 30, 60, 90];

/** "Put quiet chats away by itself": the switch, and in the fold when, and doing it now. */
function PutAwayCard({ ctrl }: { ctrl: AutoArchiveController }) {
  const days = useId();
  if (isRemote || !ctrl.info) return null;
  const { info } = ctrl;
  const choices = [...new Set([...DAYS, info.days])].sort((a, b) => a - b);
  return (
    <Card padded={false} testId="auto-archive-section" className="arch-auto">
      <Row
        title="Put quiet chats away by itself"
        subtitle={`After ${info.days} ${info.days === 1 ? 'day' : 'days'} with nothing new. Unsaved work stays.`}
        trailing={
          <Switch
            label="Put quiet chats away by itself"
            checked={info.enabled}
            onChange={ctrl.setEnabled}
            testId="auto-archive-toggle"
          />
        }
      />
      <Fold summary="When, and do it now" testId="auto-archive-more">
        <div className="arch-when">
          <label htmlFor={days}>Put a chat away when it was quiet for</label>
          <Select
            id={days}
            value={String(info.days)}
            onChange={(e) => ctrl.setDays(Number(e.target.value))}
            data-testid="auto-archive-days"
          >
            {choices.map((d) => (
              <option key={d} value={String(d)}>
                {d === 30 ? '30 days (suggested)' : `${d} ${d === 1 ? 'day' : 'days'}`}
              </option>
            ))}
          </Select>
          <Button size="sm" disabled={ctrl.busy} onClick={ctrl.runNow} testId="auto-archive-run">
            {ctrl.busy ? 'Looking' : 'Put quiet chats away now'}
          </Button>
        </div>
        <p className="arch-note">
          Chats kept at the top, working, waiting for you, planned for later, or with changes that are not merged always
          stay. Nightport looks when it starts and once a day.
        </p>
        <p className="arch-note" data-testid="auto-archive-status" role="status">
          {ctrl.said}
        </p>
      </Fold>
    </Card>
  );
}

/** Chats out of the list: read one, bring it back, or delete it for good (its folder goes to the Recycle Bin). */
export function ArchivedPane({
  onRestored,
  onSearch,
  onError,
}: {
  /** Search, for words said in an archived chat. */
  onSearch?(): void;
  onRestored(projectId: number, chatId: number): void;
  onError(message: string): void;
}) {
  const rec = useRedactor();
  const aiName = useAiName();
  const [list, setList] = useState<ArchivedChat[] | null>(null);
  const [find, setFind] = useState('');
  const [most, setMost] = useState(SHOWN);
  const [reading, setReading] = useState<ArchivedChat | null>(null);
  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);
  const load = useCallback(() => void unwrap(api.chats.archived()).then(setList).catch(report), [report]);
  const autoArchive = useAutoArchive({ onArchived: load, onError });
  useEffect(() => {
    load();
  }, [load]);

  const restore = (c: ArchivedChat) =>
    void unwrap(api.chats.restore({ id: c.id }))
      .then(() => {
        autoArchive.reload();
        onRestored(c.projectId, c.id);
      })
      .catch(report);
  const remove = async (c: ArchivedChat) => {
    const ok = await confirmDialog({
      title: `Delete "${rec.name(c.title)}" for good?`,
      body: `Its messages leave Nightport and can't be brought back. Its folder, with the transcript and any files, goes to ${HERE.bin}.`,
      confirm: 'Delete for good',
      cancel: 'Keep it',
      danger: true,
    });
    if (!ok) return;
    void unwrap(api.chats.deleteForever({ id: c.id }))
      .then(() => {
        load();
        autoArchive.reload();
      })
      .catch(report);
  };

  const words = find.trim().toLowerCase().split(/\s+/);
  const who = (c: ArchivedChat) => aiName({ provider: c.provider, profileId: null });
  const found = (list ?? [])
    .filter((c) => {
      // By its old name too: "codex" finds a chat with ChatGPT.
      const all = `${c.title} ${c.projectName} ${c.preview ?? ''} ${who(c)} ${c.provider}`.toLowerCase();
      return words.every((w) => all.includes(w));
    })
    .sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));
  const now = new Date();

  return (
    <Page title="Archived chats" subtitle="Out of the way, still here. Search finds them too." testId="archived-pane">
      {!list && <LoadingState />}
      {list?.length === 0 && (
        <EmptyState
          icon="archive"
          title="Nothing is put away"
          body="Archive a chat from its menu and it goes here, with everything in it."
        />
      )}
      {list && list.length > 0 && (
        <>
          <div className="arch-find">
            <SearchField
              value={find}
              onChange={(v) => {
                setFind(v);
                setMost(SHOWN);
              }}
              label="Find an archived chat"
              placeholder="Find an archived chat"
              testId="archived-find"
            />
            {onSearch && (
              <Button kind="quiet" size="sm" onClick={onSearch} testId="archived-search">
                Search what was said in them
              </Button>
            )}
          </div>
          {found.length === 0 ? (
            <p className="arch-note">No archived chat matches that.</p>
          ) : (
            <Card padded={false} className="arch-list">
              <ul aria-label="Archived chats">
                {found.slice(0, most).map((c) => (
                  <li key={c.id}>
                    <Row
                      testId={`archived-${c.id}`}
                      leading={
                        <span className="ui-row-icon" title={who(c)}>
                          <ChatMark
                            chat={{ provider: c.provider, profileId: null, claudeAccount: c.claudeAccount }}
                            size={17}
                          />
                        </span>
                      }
                      title={rec.name(c.title)}
                      subtitle={
                        <>
                          <span title={exactDay(c.archivedAt)}>
                            {rec.name(c.projectName)}, put away {putAwayWords(c.archivedAt, now)}
                          </span>
                          {/* The first thing I asked it, so I can tell which chat this is. */}
                          <span className="arch-preview" data-testid={`archived-preview-${c.id}`}>
                            {c.preview ? rec.text(c.preview) : 'No messages'}
                          </span>
                        </>
                      }
                      trailing={
                        <>
                          <Button
                            kind="quiet"
                            size="sm"
                            aria-label={`Read ${rec.name(c.title)}`}
                            onClick={() => setReading(c)}
                            testId="archived-read"
                          >
                            Read
                          </Button>
                          <Button
                            size="sm"
                            aria-label={`Bring back ${rec.name(c.title)}`}
                            onClick={() => restore(c)}
                            testId="archived-restore"
                          >
                            Bring back
                          </Button>
                          <Button
                            kind="quiet"
                            size="sm"
                            icon="trash"
                            aria-label={`Delete ${rec.name(c.title)} for good`}
                            title="Delete for good"
                            onClick={() => void remove(c)}
                            testId="archived-delete"
                          />
                        </>
                      }
                    />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {found.length > most && (
            <Button onClick={() => setMost((n) => n + SHOWN)} testId="archived-more">
              Show {Math.min(SHOWN, found.length - most)} more of {found.length}
            </Button>
          )}
        </>
      )}
      <PutAwayCard ctrl={autoArchive} />
      <AutoArchivedList ctrl={autoArchive} onRestored={onRestored} />
      {reading && (
        <ReadArchivedDialog chat={reading} onRestored={onRestored} onClose={() => setReading(null)} onError={onError} />
      )}
    </Page>
  );
}

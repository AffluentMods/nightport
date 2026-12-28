import { useCallback, useEffect, useState } from 'react';
import type { ArchivedChat } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { AutoArchivedList, AutoArchiveSettingsCard, useAutoArchive } from './AutoArchiveControl';
import { useModelName } from './ChatMark';
import { Icon, ModelDot } from './Icon';
import { confirmDialog } from './ConfirmDialog';
import { ReadArchivedDialog } from './ReadArchivedDialog';
import './search.css';

const when = (sqlTime: string) =>
  new Date(`${sqlTime.replace(' ', 'T')}Z`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

/** Chats I archived: bring one back, or delete it for good (its folder goes to the Recycle Bin). */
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
  const modelName = useModelName();
  const [list, setList] = useState<ArchivedChat[] | null>(null);
  const [find, setFind] = useState('');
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
      title: `Delete "${rec.name(c.title)}" permanently?`,
      body: "Its messages leave Nightport and can't be brought back. Its folder, with the transcript and any files, goes to the Recycle Bin.",
      confirm: 'Delete permanently',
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

  if (!list) return <section className="settings" data-testid="archived-pane" />;
  const words = find.trim().toLowerCase().split(/\s+/);
  const shown = list.filter((c) => {
    const all = `${c.title} ${c.projectName} ${c.preview ?? ''} ${modelName(c)}`.toLowerCase();
    return words.every((w) => all.includes(w));
  });
  const projects = [...new Set(shown.map((c) => c.projectName))];
  return (
    <section className="settings" data-testid="archived-pane">
      <div className="page archived-page">
        <h1>Archived chats</h1>
        <p className="page-intro">
          {list.length === 0
            ? 'Nothing archived. Right-click a chat in the sidebar to archive it.'
            : 'Out of your list, but nothing is lost: read one, bring it back, or delete it for good. A chat that worked on its own copy comes back in the project folder.'}
        </p>
        <AutoArchivedList ctrl={autoArchive} onRestored={onRestored} />
        {list.length > 0 && (
          <div className="archived-find">
            <div className="search-input-wrap">
              <Icon name="search" />
              <input
                className="text-input search-input"
                value={find}
                onChange={(e) => setFind(e.target.value)}
                placeholder="Find an archived chat"
                aria-label="Find an archived chat"
                data-testid="archived-find"
              />
            </div>
            {onSearch && (
              <button type="button" className="ghost small" onClick={onSearch} data-testid="archived-search">
                Search what was said in them
              </button>
            )}
          </div>
        )}
        {list.length > 0 && shown.length === 0 && <p className="hint">No archived chat matches that.</p>}
        {projects.map((name) => (
          <section key={name} aria-label={rec.name(name)}>
            <h2>{rec.name(name)}</h2>
            <ul className="archived-list">
              {shown
                .filter((c) => c.projectName === name)
                .map((c) => (
                  <li key={c.id} className="archived-row" data-testid={`archived-${c.id}`}>
                    <ModelDot provider={c.provider} account={c.claudeAccount} />
                    <span className="archived-title">
                      {rec.name(c.title)}
                      <span className="muted">
                        {' '}
                        {modelName(c)}, archived {when(c.archivedAt)}
                      </span>
                      {/* The first thing I asked it, so I can tell which chat this is before restoring or deleting it. */}
                      <span className="archived-preview" data-testid={`archived-preview-${c.id}`}>
                        {c.preview ? rec.text(c.preview) : 'No messages'}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="ghost small"
                      aria-label={`Read ${rec.name(c.title)}`}
                      onClick={() => setReading(c)}
                      data-testid="archived-read"
                    >
                      Read
                    </button>
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => restore(c)}
                      data-testid="archived-restore"
                    >
                      <Icon name="refresh" size={13} />
                      Bring back
                    </button>
                    <button
                      type="button"
                      className="ghost small danger"
                      onClick={() => void remove(c)}
                      data-testid="archived-delete"
                    >
                      <Icon name="trash" size={13} />
                      Delete permanently
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        ))}
        <AutoArchiveSettingsCard ctrl={autoArchive} />
      </div>
      {reading && (
        <ReadArchivedDialog chat={reading} onRestored={onRestored} onClose={() => setReading(null)} onError={onError} />
      )}
    </section>
  );
}

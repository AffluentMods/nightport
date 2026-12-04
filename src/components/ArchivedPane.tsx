import { useEffect, useState } from 'react';
import type { ArchivedChat } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { Icon, MODEL_NAMES, ModelDot } from './Icon';
import { confirmDialog } from './ConfirmDialog';

const when = (sqlTime: string) =>
  new Date(`${sqlTime.replace(' ', 'T')}Z`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

/** Chats I archived: bring one back, or delete it for good (its folder goes to the Recycle Bin). */
export function ArchivedPane({
  onRestored,
  onError,
}: {
  onRestored(projectId: number, chatId: number): void;
  onError(message: string): void;
}) {
  const [list, setList] = useState<ArchivedChat[] | null>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const load = () => unwrap(api.chats.archived()).then(setList).catch(report);
  useEffect(() => {
    void load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const restore = (c: ArchivedChat) =>
    void unwrap(api.chats.restore({ id: c.id }))
      .then(() => onRestored(c.projectId, c.id))
      .catch(report);
  const remove = async (c: ArchivedChat) => {
    const ok = await confirmDialog({
      title: `Delete "${c.title}"?`,
      body: "Its messages leave Nightport and can't be brought back. Its folder, with the transcript and any files, goes to the Recycle Bin.",
      confirm: 'Delete chat',
      danger: true,
    });
    if (!ok) return;
    void unwrap(api.chats.deleteForever({ id: c.id }))
      .then(load)
      .catch(report);
  };

  if (!list) return <section className="settings" data-testid="archived-pane" />;
  const projects = [...new Set(list.map((c) => c.projectName))];
  return (
    <section className="settings" data-testid="archived-pane">
      <div className="page">
        <h1>Archived chats</h1>
        <p className="page-intro">
          {list.length === 0
            ? 'Nothing archived. Right-click a chat in the sidebar to archive it.'
            : 'Bring a chat back into its project, or delete it for good. A worktree chat comes back working in the project folder: its worktree was removed when it was archived.'}
        </p>
        {projects.map((name) => (
          <section key={name} aria-label={name}>
            <h2>{name}</h2>
            <ul className="archived-list">
              {list
                .filter((c) => c.projectName === name)
                .map((c) => (
                  <li key={c.id} className="archived-row" data-testid={`archived-${c.id}`}>
                    <ModelDot provider={c.provider} account={c.claudeAccount} />
                    <span className="archived-title">
                      {c.title}
                      <span className="muted">
                        {' '}
                        {MODEL_NAMES[c.provider]}, archived {when(c.archivedAt)}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => restore(c)}
                      data-testid="archived-restore"
                    >
                      <Icon name="refresh" size={13} />
                      Restore
                    </button>
                    <button
                      type="button"
                      className="ghost small danger"
                      onClick={() => void remove(c)}
                      data-testid="archived-delete"
                    >
                      <Icon name="trash" size={13} />
                      Delete forever
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
    </section>
  );
}

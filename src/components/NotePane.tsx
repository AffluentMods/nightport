import { useEffect, useState } from 'react';
import type { VaultNote } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { formatWhen } from '../format';
import { KIND_LABELS, bodyForView, isoForFormat } from '../vault';
import { Icon } from './Icon';
import { Markdown } from './Markdown';

interface Props {
  path: string;
  /** Open straight into the editor (Memory's Edit about me). */
  edit?: boolean;
  onOpenChat(chatId: number): void;
  onError(message: string): void;
}

/**
 * A note from the Nightport folder. My own (memory, skills, library) I edit here; Nightport's own
 * (transcripts, indexes) are read-only.
 */
export function NotePane({ path, edit = false, onOpenChat, onError }: Props) {
  const [note, setNote] = useState<VaultNote | null>(null);
  const [editable, setEditable] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  const load = (openEditor: boolean) => {
    let live = true;
    unwrap(api.vault.read({ path }))
      .then((n) => live && setNote(n))
      .catch(report);
    unwrap(api.vault.source({ path }))
      .then((s) => {
        if (!live) return;
        setEditable(s.editable);
        setDraft(openEditor && s.editable ? s.text : null);
      })
      .catch(() => setEditable(false));
    return () => {
      live = false;
    };
  };

  useEffect(() => {
    setNote(null);
    setSavedAt(null);
    return load(edit);
  }, [path, edit]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (draft === null) return;
    setSaving(true);
    try {
      await unwrap(api.vault.save({ path, text: draft }));
      setSavedAt(Date.now());
      setDraft(null);
      load(false);
    } catch (e) {
      report(e);
    } finally {
      setSaving(false);
    }
  };

  if (!note) return <section className="settings note-view" data-testid="note-pane" />;
  const sources = Array.isArray(note.props.sources) ? note.props.sources : [];

  return (
    <section className="settings note-view" data-testid="note-pane">
      <div className="page">
        <div className="note-kind">
          <span className="badge">{KIND_LABELS[note.kind]}</span>
          <span className="small-label mono label" title={note.path}>
            {note.path}
          </span>
        </div>
        <h1 data-testid="note-title">{note.title}</h1>
        <div className="row-actions">
          {editable && draft === null && (
            <button
              type="button"
              className="secondary"
              onClick={() =>
                void unwrap(api.vault.source({ path }))
                  .then((s) => setDraft(s.text))
                  .catch(report)
              }
              data-testid="note-edit"
            >
              <Icon name="pencil" size={14} />
              Edit
            </button>
          )}
          <button
            type="button"
            className="secondary"
            onClick={() => void unwrap(api.vault.reveal({ path: note.path })).catch(report)}
          >
            <Icon name="folder" size={14} />
            Show in folder
          </button>
          {note.chatId && (
            <button
              type="button"
              className="secondary"
              onClick={() => onOpenChat(note.chatId!)}
              data-testid="note-chat"
            >
              <Icon name="opinion" size={14} />
              Open its chat
            </button>
          )}
          {note.url && (
            <button
              type="button"
              className="secondary"
              onClick={() => void unwrap(api.vault.openClaude({ path: note.path })).catch(report)}
              data-testid="note-claude"
            >
              <Icon name="external" size={14} />
              Open in Claude
            </button>
          )}
        </div>
        {note.fromWeb && (
          <div className="hint-box web" role="note" data-testid="note-from-web">
            <Icon name="alert" size={14} />
            <span>
              {note.kind === 'research' ? 'From the web, through Claude research.' : 'Imported from claude.ai.'} It can
              quote pages written by others: check it before you act on it. Nightport shows it read-only.
            </span>
          </div>
        )}
        <p className="small-label">
          Changed {formatWhen(isoForFormat(note.modifiedAt)).toLowerCase()}.{' '}
          {editable
            ? 'You can edit it here, and any chat can change it when you ask; the version before each change is kept in .history.'
            : "It's Nightport's own note, rewritten as things change, so it's read-only here."}
          {savedAt && <span className="note-saved"> Saved.</span>}
        </p>
        {draft !== null ? (
          <div className="note-editor" data-testid="note-editor">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key.toLowerCase() === 's' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void save();
                }
                if (e.key === 'Escape') setDraft(null);
              }}
              spellCheck
              autoFocus
              aria-label={`Edit ${note.title}`}
              data-testid="note-editor-text"
            />
            <div className="row-actions">
              <button type="button" onClick={() => void save()} disabled={saving} data-testid="note-save">
                {saving ? 'Saving...' : 'Save'}
              </button>
              <button type="button" className="secondary" onClick={() => setDraft(null)}>
                Cancel
              </button>
              <span className="small-label">Ctrl+S saves, Esc cancels.</span>
            </div>
          </div>
        ) : (
          <div className="note-body" data-testid="note-body">
            <Markdown text={bodyForView(note.body, note.title)} />
          </div>
        )}
        {sources.length > 0 && (
          <p className="small-label">
            {sources.length} source{sources.length === 1 ? '' : 's'} listed in its properties.
          </p>
        )}
      </div>
    </section>
  );
}

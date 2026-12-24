import { useEffect, useRef, useState } from 'react';
import { useRedactor } from '../recording';
import type { VaultNote } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { confirmDiscard } from './ConfirmDialog';
import { formatWhen } from '../format';
import { KIND_LABELS, bodyForView, isoForFormat } from '../vault';
import { Icon } from './Icon';
import { LoadFailed } from './LoadFailed';
import { Markdown } from './Markdown';
import { LinkFromContext } from './snippetContext';

interface Props {
  path: string;
  /** Open straight into the editor (Memory's Edit about me). */
  edit?: boolean;
  onOpenChat(chatId: number): void;
  onError(message: string): void;
}

/**
 * Notes I was editing when I went to another page, by path: what I had written, and the note as it
 * was when I started. Kept while Nightport runs, never written to disk until I save.
 */
const unfinished = new Map<string, { text: string; from: string }>();

/**
 * A note from the Nightport folder. My own (memory, skills, library) I edit here; Nightport's own
 * (transcripts, indexes) are read-only.
 */
export function NotePane({ path, edit = false, onOpenChat, onError }: Props) {
  const rec = useRedactor();
  const [note, setNote] = useState<VaultNote | null>(null);
  const [editable, setEditable] = useState(false);
  /** The text as the editor opened it: Escape asks only when it was changed. */
  const opened = useRef('');
  const [draft, setDraft] = useState<string | null>(null);
  /** Someone else (a chat, another app) changed the note while my edit of it was open. */
  const [changedSince, setChangedSince] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  const load = (openEditor: boolean) => {
    let live = true;
    setFailed(false);
    unwrap(api.vault.read({ path }))
      .then((n) => live && setNote(n))
      .catch((e: unknown) => {
        if (!live) return;
        setFailed(true);
        report(e);
      });
    unwrap(api.vault.source({ path }))
      .then((s) => {
        if (!live) return;
        setEditable(s.editable);
        const kept = s.editable ? unfinished.get(path) : undefined;
        opened.current = kept?.from ?? s.text;
        setChangedSince(kept !== undefined && kept.from !== s.text);
        setDraft(kept?.text ?? (openEditor && s.editable ? s.text : null));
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

  const write = (text: string) => {
    setDraft(text);
    if (text === opened.current) unfinished.delete(path);
    else unfinished.set(path, { text, from: opened.current });
  };

  const close = () => {
    unfinished.delete(path);
    setChangedSince(false);
    setDraft(null);
  };

  const cancel = () => {
    if (draft === null || draft === opened.current) close();
    else void confirmDiscard('your changes').then((ok) => ok && close());
  };

  const save = async () => {
    if (draft === null) return;
    setSaving(true);
    try {
      await unwrap(api.vault.save({ path, text: draft }));
      setSavedAt(Date.now());
      close();
      load(false);
    } catch (e) {
      report(e);
    } finally {
      setSaving(false);
    }
  };

  if (!note)
    return (
      <section className="settings note-view" data-testid="note-pane">
        {failed && <LoadFailed what="this note" onRetry={() => void load(edit)} />}
      </section>
    );
  const sources = Array.isArray(note.props.sources) ? note.props.sources : [];

  return (
    <section className="settings note-view" data-testid="note-pane">
      <div className="page">
        <div className="note-kind">
          <span className="badge">{KIND_LABELS[note.kind]}</span>
          <span className="small-label mono label" title={rec.path(note.path)}>
            {rec.path(note.path)}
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
                  .then((s) => {
                    opened.current = s.text;
                    setDraft(s.text);
                  })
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
            {changedSince && (
              <p className="small-label" role="status" data-testid="note-changed-since">
                This note changed after you started editing. Saving puts yours in its place; the other one is kept in
                .history.
              </p>
            )}
            <textarea
              value={draft}
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => {
                if (e.key.toLowerCase() === 's' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void save();
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  cancel();
                }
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
              <button type="button" className="secondary" onClick={cancel}>
                Cancel
              </button>
              <span className="small-label">Ctrl+S saves, Esc cancels.</span>
            </div>
          </div>
        ) : (
          <div className="note-body" data-testid="note-body">
            <LinkFromContext.Provider value={note.path}>
              <Markdown text={bodyForView(note.body, note.title)} />
            </LinkFromContext.Provider>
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

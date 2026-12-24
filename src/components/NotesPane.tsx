import { useCallback, useEffect, useState } from 'react';
import type { NoteItem, Project } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { formatWhen } from '../format';

interface Props {
  projects: Project[];
  onError(message: string): void;
}

/** Notes models proposed (pending) and the ones I approved. Only approved notes reach any model. */
export function NotesPane({ projects, onError }: Props) {
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [text, setText] = useState('');
  const [projectId, setProjectId] = useState('');
  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  const load = useCallback(() => {
    unwrap(api.notes.list({})).then(setNotes).catch(report);
  }, [report]);

  useEffect(load, [load]);

  const decide = (id: number, approve: boolean) => unwrap(api.notes.decide({ id, approve })).then(load).catch(report);

  const add = () =>
    unwrap(api.notes.add({ text, projectId: projectId ? Number(projectId) : undefined }))
      .then(() => {
        setText('');
        load();
      })
      .catch(report);

  const pending = notes.filter((n) => n.status === 'pending');
  const approved = notes.filter((n) => n.status === 'approved');
  const r = useRedactor();
  const where = (n: NoteItem) => (n.projectName ? r.name(n.projectName) : 'All projects');

  return (
    <section className="settings" data-testid="notes-pane">
      <div className="page">
        <h1>Notes</h1>
        <p className="page-intro">
          Models can propose notes with their memory tool. A note reaches a model only after you approve it, at the
          start of its next chat in that project.
        </p>

        <h2>
          Waiting for you <span className="count">{pending.length}</span>
        </h2>
        <ul className="notes" data-testid="notes-pending">
          {pending.length === 0 && <li className="muted">Nothing waiting for you.</li>}
          {pending.map((n) => (
            <li key={n.id}>
              <div className="note-text">{n.text}</div>
              <div className="small-label">
                Proposed by {n.source} for {where(n)}, {formatWhen(n.createdAt).toLowerCase()}
              </div>
              <div className="row-actions">
                <button type="button" onClick={() => void decide(n.id, true)} data-testid={`approve-${n.id}`}>
                  Approve
                </button>
                <button
                  type="button"
                  className="secondary danger"
                  onClick={() => void decide(n.id, false)}
                  data-testid={`reject-${n.id}`}
                >
                  Reject
                </button>
              </div>
            </li>
          ))}
        </ul>

        <h2>
          Approved <span className="count">{approved.length}</span>
        </h2>
        <ul className="notes" data-testid="notes-approved">
          {approved.length === 0 && <li className="muted">No approved notes yet.</li>}
          {approved.map((n) => (
            <li key={n.id}>
              <div className="note-text">{n.text}</div>
              <div className="note-meta">
                <span className="small-label">
                  {where(n)}, from {n.source}
                </span>
                <button type="button" className="ghost small danger" onClick={() => void decide(n.id, false)}>
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>

        <h2>Add a note</h2>
        <div className="add-note">
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Project for the note">
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {r.name(p.name)}
              </option>
            ))}
          </select>
          <input
            className="text-input"
            value={text}
            maxLength={2000}
            placeholder="For example: use pnpm, not npm"
            onChange={(e) => setText(e.target.value)}
            data-testid="note-text"
          />
          <button type="button" disabled={!text.trim()} onClick={() => void add()} data-testid="note-add">
            Add note
          </button>
        </div>
      </div>
    </section>
  );
}

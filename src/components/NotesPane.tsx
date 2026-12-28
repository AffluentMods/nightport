import { useCallback, useEffect, useRef, useState } from 'react';
import { PROVIDER_NAMES, type NoteItem, type Project } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { formatWhen } from '../format';
import { Icon } from './Icon';
import { LoadFailed } from './LoadFailed';
import { Select } from './Select';
import './notes.css';

/** Which notes the list shows: every one, those for all projects, or one project's. */
type Scope = 'every' | 'all-projects' | number;

const scopeOf = (n: NoteItem): Scope => n.projectId ?? 'all-projects';

/** Who a note came from, in words. My own have my account's word as their source. */
function whoSaid(source: string): string {
  if (source === 'affluent') return 'you';
  return (PROVIDER_NAMES as Record<string, string>)[source] ?? source;
}

/**
 * What the AIs remember: the notes they suggest, which wait for a yes, and the ones every matching
 * chat starts with. Only an approved note reaches a model.
 */
export function NotesPane({
  projects,
  projectId = null,
  onAboutMe,
  onError,
}: {
  projects: Project[];
  /** The project open in the shell: the list starts on it, and a new note is for it. */
  projectId?: number | null;
  /** Opens the note about me, which every chat reads too. */
  onAboutMe(): void;
  onError(message: string): void;
}) {
  const r = useRedactor();
  const [notes, setNotes] = useState<NoteItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState('');
  const [forProject, setForProject] = useState(projectId != null ? String(projectId) : '');
  const [filter, setFilter] = useState('');
  const [scope, setScope] = useState<Scope>(projectId ?? 'every');
  const [forgotten, setForgotten] = useState<NoteItem | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setForProject(projectId != null ? String(projectId) : '');
    setScope(projectId ?? 'every');
  }, [projectId]);

  const load = useCallback(async () => {
    try {
      setNotes(await unwrap(api.notes.list({})));
      setFailed(false);
    } catch (e) {
      setFailed(true);
      onError(e instanceof Error ? e.message : String(e));
    }
  }, [onError]);

  useEffect(() => void load(), [load]);

  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    try {
      await work();
      await load();
      return true;
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const decide = (n: NoteItem, approve: boolean, everyProject = false) =>
    run(() => unwrap(api.notes.decide({ id: n.id, approve, ...(everyProject ? { everyProject: true } : {}) })));

  const forget = async (n: NoteItem) => {
    if (await decide(n, false)) setForgotten(n);
  };

  const add = async () => {
    const words = text.trim();
    if (!words || busy) return;
    const target = forProject ? Number(forProject) : undefined;
    if (!(await run(() => unwrap(api.notes.add({ text: words, projectId: target }))))) return;
    // What I typed while it was saved is the next note.
    setText((now) => (now.trim() === words ? '' : now));
    // The new note must be seen: a filter that hides it goes.
    setFilter('');
    if (scope !== 'every' && scope !== (target ?? 'all-projects')) setScope('every');
    box.current?.focus();
  };

  const where = (n: NoteItem) => (n.projectName ? r.name(n.projectName) : 'Every project');
  const suggested = (notes ?? []).filter((n) => n.status === 'pending');
  const kept = (notes ?? []).filter((n) => n.status === 'approved');
  const q = filter.trim().toLowerCase();
  const shown = kept.filter(
    (n) => (scope === 'every' || scopeOf(n) === scope) && (!q || n.text.toLowerCase().includes(q)),
  );
  // Only the scopes that have something, and the one that is chosen.
  const withNotes = projects.filter((p) => scope === p.id || kept.some((n) => n.projectId === p.id));

  return (
    <section className="settings notes-pane" data-testid="notes-pane">
      <div className="page">
        <h1>What your AIs remember</h1>
        <p className="page-intro">
          Short facts and rules that every new chat in a project starts with. Nothing is remembered without your yes.
        </p>

        {notes === null ? (
          failed ? (
            <LoadFailed what="your notes" onRetry={() => void load()} />
          ) : null
        ) : (
          <>
            <section aria-labelledby="notes-suggested" data-testid="notes-pending">
              <h2 id="notes-suggested">
                Suggested {suggested.length > 0 && <span className="count">{suggested.length}</span>}
              </h2>
              {suggested.length === 0 ? (
                <p className="muted notes-none">
                  No suggestions waiting. When a chat learns something worth keeping, it asks here.
                </p>
              ) : (
                <ul className="note-list">
                  {suggested.map((n) => (
                    <li key={n.id} className="set-card note-suggested" data-testid={`note-${n.id}`}>
                      <p className="note-text">{r.text(n.text)}</p>
                      <p className="note-from">
                        Suggested by {whoSaid(n.source)}
                        {n.chatTitle ? ` in "${r.name(n.chatTitle)}"` : ''}, {formatWhen(n.createdAt).toLowerCase()}
                      </p>
                      <div className="note-actions">
                        <button
                          type="button"
                          className="primary"
                          disabled={busy}
                          onClick={() => void decide(n, true)}
                          data-testid={`approve-${n.id}`}
                        >
                          Remember for {n.projectName ? r.name(n.projectName) : 'every project'}
                        </button>
                        {n.projectName && (
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => void decide(n, true, true)}
                            data-testid={`approve-all-${n.id}`}
                          >
                            For every project
                          </button>
                        )}
                        <button
                          type="button"
                          className="ghost"
                          disabled={busy}
                          onClick={() => void decide(n, false)}
                          data-testid={`reject-${n.id}`}
                        >
                          Don&apos;t remember
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="notes-kept">
              <div className="notes-head">
                <h2 id="notes-kept">
                  Remembered <span className="count">{kept.length}</span>
                </h2>
                {kept.length > 5 && (
                  <input
                    type="search"
                    className="text-input"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Filter by a word"
                    aria-label="Filter what is remembered"
                    data-testid="notes-filter"
                  />
                )}
              </div>
              <form
                className="set-card note-add"
                onSubmit={(e) => {
                  e.preventDefault();
                  void add();
                }}
              >
                <input
                  ref={box}
                  className="text-input"
                  value={text}
                  maxLength={2000}
                  placeholder="Tell them something to remember, for example: use pnpm, not npm"
                  aria-label="Something to remember"
                  onChange={(e) => setText(e.target.value)}
                  data-testid="note-text"
                />
                <Select
                  value={forProject}
                  onChange={(e) => setForProject(e.target.value)}
                  aria-label="Which project it is for"
                  data-testid="note-project"
                >
                  <option value="">For every project</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      For {r.name(p.name)}
                    </option>
                  ))}
                </Select>
                <button type="submit" className="primary" disabled={!text.trim() || busy} data-testid="note-add">
                  Remember it
                </button>
              </form>
              {withNotes.length > 0 && (
                <div className="chips note-scopes" role="group" aria-label="Which notes to show">
                  {(
                    [
                      ['every', 'All'],
                      ['all-projects', 'Every project'],
                      ...withNotes.map((p) => [p.id, r.name(p.name)] as [Scope, string]),
                    ] as [Scope, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className="chip"
                      aria-pressed={scope === id}
                      onClick={() => setScope(id)}
                      data-testid={`notes-scope-${id}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {forgotten && (
                <div className="note-undo" role="status" data-testid="note-forgotten">
                  <span>Forgotten. New chats won&apos;t start with it.</span>
                  <button
                    type="button"
                    className="ghost small"
                    disabled={busy}
                    onClick={() =>
                      void decide(forgotten, true).then((ok) => {
                        if (ok) setForgotten(null);
                      })
                    }
                    data-testid="note-undo"
                  >
                    Undo
                  </button>
                </div>
              )}
              {shown.length === 0 ? (
                <p className="muted notes-none" data-testid="notes-empty">
                  {kept.length === 0
                    ? 'Nothing remembered yet. Write the first one above.'
                    : q
                      ? 'Nothing remembered has that word in it.'
                      : 'Nothing remembered here yet.'}
                </p>
              ) : (
                <ul className="set-card note-rows" data-testid="notes-approved">
                  {shown.map((n) => (
                    <li key={n.id} data-testid={`note-${n.id}`}>
                      <div>
                        <p className="note-text">{r.text(n.text)}</p>
                        <p className="note-from">
                          {where(n)}, from {whoSaid(n.source)}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="ghost"
                        disabled={busy}
                        onClick={() => void forget(n)}
                        aria-label={`Forget: ${r.text(n.text).slice(0, 60)}`}
                        data-testid={`forget-${n.id}`}
                      >
                        Forget
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <div className="set-card note-about">
              <Icon name="user" size={18} />
              <div>
                <strong>About you</strong>
                <p>Who you are and how you like to work, in your own words. Every chat reads it.</p>
              </div>
              <button type="button" className="secondary" onClick={onAboutMe} data-testid="notes-about-me">
                Edit
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

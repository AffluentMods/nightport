// What they remember (d-memory): About you, Your rules, what a chat suggested, and single facts to add or forget.
// Only what I said yes to reaches an AI. About you and Your rules stay ordinary files (MemoryTextDialog.tsx).
import { useCallback, useEffect, useRef, useState } from 'react';
import { PROVIDER_NAMES, type NoteItem, type Project } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { formatWhen } from '../format';
import { useRedactor } from '../recording';
import { Button, Card, FailedState, Notice, Page, Row, SearchField, Select, Tag, TextInput } from '../ui';
import { Chips, type ChipItem } from './library/Chips';
import { MemoryTextDialog, type MemoryFile } from './library/MemoryTextDialog';
import { ABOUT_ME, MY_RULES, countRules, splitMemory } from './library/memoryText';
import './MemoryPage.css';

/** Which facts the list shows: every one, those for all projects, or one project's. */
type Scope = 'every' | 'all-projects' | number;

const scopeOf = (n: NoteItem): Scope => n.projectId ?? 'all-projects';

/** Who a fact came from, when it wasn't me: my own have my account's word as their source. */
const whoSaid = (source: string): string | null =>
  source === 'affluent' ? null : ((PROVIDER_NAMES as Record<string, string>)[source] ?? source);

export interface MemoryPageProps {
  projects: Project[];
  /** The project open in the shell: the list starts on it, and a new fact is for it. */
  projectId?: number | null;
  /** The fact to show first, from the Library's search. */
  factId?: number | null;
  /** Opens About you or Your rules as the file it is. */
  onOpenFile(path: string): void;
  onError(message: string): void;
}

export function MemoryPage({ projects, projectId = null, factId = null, onOpenFile, onError }: MemoryPageProps) {
  const r = useRedactor();
  const [notes, setNotes] = useState<NoteItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState('');
  const [forProject, setForProject] = useState(projectId != null ? String(projectId) : '');
  const [filter, setFilter] = useState('');
  const [scope, setScope] = useState<Scope>(factId !== null ? 'every' : (projectId ?? 'every'));
  const [forgotten, setForgotten] = useState<NoteItem | null>(null);
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  /** How many rules there are; null until it is known. */
  const [rules, setRules] = useState<number | null>(null);
  const [open, setOpen] = useState<MemoryFile | null>(null);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setForProject(projectId != null ? String(projectId) : '');
    if (factId === null) setScope(projectId ?? 'every');
  }, [projectId, factId]);
  const read = notes !== null;
  useEffect(() => {
    if (!read || factId === null) return;
    const row = document.querySelector<HTMLElement>(`[data-testid="note-${factId}"]`);
    row?.scrollIntoView({ block: 'center' });
    row?.querySelector('button')?.focus({ preventScroll: true });
  }, [read, factId]);

  const load = useCallback(async () => {
    try {
      setNotes(await unwrap(api.notes.list({})));
      setFailed(false);
    } catch (e) {
      setFailed(true);
      onError(e instanceof Error ? e.message : String(e));
    }
  }, [onError]);
  const loadRules = useCallback(
    () =>
      unwrap(api.vault.source({ path: MY_RULES }))
        .then((s) => setRules(countRules(splitMemory(s.text).text)))
        // The row opens all the same, and says there what is wrong.
        .catch(() => setRules(null)),
    [],
  );
  useEffect(() => {
    void load();
    void loadRules();
    const back = () => void loadRules();
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, [load, loadRules]);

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
    setSaved('');
    if (await decide(n, false)) setForgotten(n);
  };
  const add = async () => {
    const words = text.trim();
    if (!words || busy) return;
    const target = forProject ? Number(forProject) : undefined;
    if (!(await run(() => unwrap(api.notes.add({ text: words, projectId: target }))))) return;
    // What I typed while it was saved is the next one.
    setText((now) => (now.trim() === words ? '' : now));
    // The new fact must be seen: a filter that hides it goes.
    setFilter('');
    setForgotten(null);
    if (scope !== 'every' && scope !== (target ?? 'all-projects')) setScope('every');
    box.current?.focus();
  };

  const suggested = (notes ?? []).filter((n) => n.status === 'pending');
  const kept = (notes ?? []).filter((n) => n.status === 'approved');
  const q = filter.trim().toLowerCase();
  const shown = kept.filter(
    (n) => (scope === 'every' || scopeOf(n) === scope) && (!q || n.text.toLowerCase().includes(q)),
  );
  // Only the projects that have something, and the one that is chosen.
  const withFacts = projects.filter((p) => scope === p.id || kept.some((n) => n.projectId === p.id));
  const scopes: ChipItem<Scope>[] = [
    { id: 'every', label: 'All', testId: 'notes-scope-every' },
    { id: 'all-projects', label: 'Every project', testId: 'notes-scope-all-projects' },
    ...withFacts.map((p) => ({ id: p.id, label: r.name(p.name), testId: `notes-scope-${p.id}` })),
  ];

  return (
    <Page
      title="What they remember"
      subtitle="Every new chat begins with these. Nothing is added without your yes."
      testId="notes-pane"
    >
      <Card>
        <Row
          icon="pencil"
          title="About you"
          subtitle="Who you are and how you like answers"
          chevron
          onClick={() => setOpen('about')}
          testId="notes-about-me"
        />
        <Row
          icon="shield"
          title="Your rules"
          subtitle={`What every AI must always or never do.${
            rules === null ? '' : rules === 0 ? ' None yet' : ` ${rules} ${rules === 1 ? 'rule' : 'rules'}`
          }`}
          chevron
          onClick={() => setOpen('rules')}
          testId="notes-my-rules"
        />
      </Card>
      {saved && (
        <Notice tone="ok" message={saved} onDismiss={() => setSaved('')} testId="memory-saved" className="mem-notice" />
      )}

      {notes === null ? (
        failed && <FailedState body="What they remember could not be read." onRetry={() => void load()} />
      ) : (
        <>
          <section className="mem-suggested" aria-label="New suggestions" data-testid="notes-pending">
            {suggested.map((n) => (
              <Card key={n.id} padded testId={`note-${n.id}`}>
                <Tag tone="brand">New suggestion</Tag>
                <p className="mem-text">{r.text(n.text)}</p>
                <p className="lib-line">
                  {n.projectName ? `For ${r.name(n.projectName)}. ` : 'For every project. '}
                  Suggested by {whoSaid(n.source) ?? 'you'}
                  {n.chatTitle ? ` in "${r.name(n.chatTitle)}"` : ''}, {formatWhen(n.createdAt).toLowerCase()}
                </p>
                <div className="mem-acts">
                  <Button
                    kind="main"
                    size="sm"
                    disabled={busy}
                    onClick={() => void decide(n, true)}
                    testId={`approve-${n.id}`}
                  >
                    Remember it
                  </Button>
                  {n.projectName && (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void decide(n, true, true)}
                      testId={`approve-all-${n.id}`}
                    >
                      For every project
                    </Button>
                  )}
                  <Button
                    kind="quiet"
                    size="sm"
                    disabled={busy}
                    onClick={() => void decide(n, false)}
                    aria-label={`No, don't remember: ${r.text(n.text).slice(0, 60)}`}
                    testId={`reject-${n.id}`}
                  >
                    No
                  </Button>
                </div>
              </Card>
            ))}
          </section>

          <form
            className="mem-add"
            onSubmit={(e) => {
              e.preventDefault();
              void add();
            }}
          >
            {/* The box keeps the focus after an add, for the next fact. */}
            <span className="mem-add-box" ref={(el) => void (box.current = el?.querySelector('input') ?? null)}>
              <TextInput
                value={text}
                maxLength={2000}
                placeholder="Tell them something to remember"
                aria-label="Tell them something to remember"
                onChange={(e) => setText(e.target.value)}
                testId="note-text"
              />
            </span>
            <Select
              className="mem-for"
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
            <Button type="submit" size="lg" className="mem-go" disabled={!text.trim() || busy} testId="note-add">
              Add
            </Button>
          </form>

          {(withFacts.length > 0 || kept.length > 5) && (
            <div className="mem-find">
              {withFacts.length > 0 && (
                <Chips<Scope> label="Which ones to show" items={scopes} value={scope} onPick={setScope} />
              )}
              {kept.length > 5 && (
                <SearchField
                  compact
                  value={filter}
                  onChange={setFilter}
                  label="Find one of these"
                  placeholder="Find one of these"
                  className="mem-filter"
                  testId="notes-filter"
                />
              )}
            </div>
          )}

          {forgotten && (
            <Notice
              message="Forgotten. New chats will not begin with it."
              onUndo={() => {
                if (!busy) void decide(forgotten, true).then((ok) => ok && setForgotten(null));
              }}
              onDismiss={() => setForgotten(null)}
              className="mem-notice"
              testId="note-forgotten"
            />
          )}

          {shown.length === 0 ? (
            <p className="lib-empty" data-testid="notes-empty" role="status">
              {kept.length === 0
                ? 'Nothing yet. Write the first one above. When a chat learns something worth keeping, it asks here.'
                : q
                  ? `None of them has "${filter.trim()}" in it.`
                  : 'Nothing here yet.'}
            </p>
          ) : (
            <Card>
              <ul className="lib-rows" aria-label="What they remember" data-testid="notes-approved">
                {shown.map((n) => {
                  const who = whoSaid(n.source);
                  return (
                    <li key={n.id} className="lib-row mem-fact" data-testid={`note-${n.id}`}>
                      <div className="ui-row-text">
                        <span className="ui-row-title mem-words">{r.text(n.text)}</span>
                        <span className="ui-row-sub">
                          {n.projectName ? r.name(n.projectName) : 'Every project'}
                          {who && `, from ${who}`}
                        </span>
                      </div>
                      <Button
                        kind="quiet"
                        size="sm"
                        disabled={busy}
                        onClick={() => void forget(n)}
                        aria-label={`Forget: ${r.text(n.text).slice(0, 60)}`}
                        testId={`forget-${n.id}`}
                      >
                        Forget
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </>
      )}

      {open && (
        <MemoryTextDialog
          file={open}
          onClose={() => setOpen(null)}
          onSaved={(words) => {
            setOpen(null);
            setSaved(words);
            void loadRules();
          }}
          onOpenFile={() => onOpenFile(open === 'about' ? ABOUT_ME : MY_RULES)}
        />
      )}
    </Page>
  );
}

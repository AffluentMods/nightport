// Skills: every skill a chat can use, and a place to write them. My vault's skills on the left with
// what Claude Code loaded below them; the one I pick on the right, with its description and its
// instructions to edit, and a model to draft a change or a whole new skill. A model's draft is
// shown against the skill as it is, line by line, and nothing is saved until I keep it.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRedactor } from '../recording';
import type { ClaudeSkill, Project, SkillsReport, VaultSkill } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { formatWhen } from '../format';
import { checkedWords } from '../words';
import { diffCounts, lineDiff, parseSkill, serializeSkill, type SkillDoc } from '../skills/skillDoc';
import { confirmDiscard } from './ConfirmDialog';
import { Icon } from './Icon';
import { LoadFailed } from './LoadFailed';
import { Markdown } from './Markdown';
import { LinkFromContext } from './snippetContext';
import './skills.css';

/** A group with more skills than this starts closed, so 50 plugin skills aren't a wall of text. */
const OPEN_UP_TO = 8;
/** How often a running draft is asked how it's going. */
const DRAFT_POLL_MS = 700;

interface SkillGroup {
  key: string;
  title: string;
  note: string;
  skills: ClaudeSkill[];
}

/** Claude Code's skills in groups: mine first, then each plugin by name ("design:ux-copy" is design's). */
function groupsOf(skills: readonly ClaudeSkill[]): SkillGroup[] {
  const out = new Map<string, SkillGroup>();
  for (const s of skills) {
    const plugin = s.source === 'plugin' ? (s.name.includes(':') ? s.name.split(':')[0]! : 'plugins') : '';
    const key = plugin ? `plugin:${plugin}` : 'own';
    const g = out.get(key) ?? {
      key,
      title: plugin ? plugin : 'Your skills and commands',
      note: plugin ? 'From a plugin' : 'Your skill or command',
      skills: [],
    };
    g.skills.push(s);
    out.set(key, g);
  }
  return [...out.values()].sort((a, b) =>
    a.key === 'own' ? -1 : b.key === 'own' ? 1 : a.title.localeCompare(b.title),
  );
}

const matches = (q: string, ...fields: string[]) => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = fields.join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
};

const slugOf = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const keyOf = (s: VaultSkill) => s.folder.split('/').pop()!;

/** What I've written and not saved, kept while I look at another page: edits by skill, and a new skill. */
const kept: { edits: Record<string, SkillDoc>; fresh: { name: string; description: string } } = {
  edits: {},
  fresh: { name: '', description: '' },
};
const freshStarted = () => Boolean(kept.fresh.name.trim() || kept.fresh.description.trim());

type Pick = { kind: 'vault'; folder: string } | { kind: 'claude'; name: string } | { kind: 'new' };

interface Props {
  projects: Project[];
  onOpenNote(path: string): void;
  onOpenChat(chatId: number): void;
  onError(message: string): void;
}

// ---------- A model drafting a skill ----------

type Draft =
  | { state: 'idle' }
  | { state: 'writing'; chatId: number; modelName: string }
  | { state: 'done'; text: string; modelName: string }
  | { state: 'failed'; message: string };

/** Asks a model for a draft and follows it until it is written; a draft left running is thrown away. */
function useSkillDraft(onError: (m: string) => void) {
  const [draft, setDraft] = useState<Draft>({ state: 'idle' });
  const chatRef = useRef<number | null>(null);
  // Bumped by every stop, discard, new ask or leaving the page: a draft whose chat is made after
  // that is ended at once instead of running on unseen.
  const gen = useRef(0);
  const end = useCallback(() => {
    gen.current++;
    const id = chatRef.current;
    chatRef.current = null;
    if (id !== null) void unwrap(api.skills.draftEnd({ chatId: id })).catch(() => undefined);
  }, []);
  useEffect(() => end, [end]);

  useEffect(() => {
    // -1: asked, and its chat not made yet.
    if (draft.state !== 'writing' || draft.chatId < 0) return;
    const { chatId, modelName } = draft;
    let live = true;
    const tick = () => {
      // Nothing to show while Nightport is out of sight: ask again when it's back.
      if (document.hidden) {
        timer = window.setTimeout(tick, DRAFT_POLL_MS);
        return;
      }
      void unwrap(api.skills.draftStatus({ chatId }))
        .then((s) => {
          if (!live || chatRef.current !== chatId) return;
          if (s.busy) {
            timer = window.setTimeout(tick, DRAFT_POLL_MS);
            return;
          }
          end();
          setDraft(
            s.text
              ? { state: 'done', text: s.text, modelName }
              : { state: 'failed', message: s.failed ?? 'The model stopped without a draft.' },
          );
        })
        .catch((e: unknown) => {
          if (!live) return;
          end();
          setDraft({ state: 'failed', message: e instanceof Error ? e.message : String(e) });
        });
    };
    let timer = window.setTimeout(tick, DRAFT_POLL_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [draft, end]);

  const start = useCallback(
    (input: { name: string | null; request: string; current: string | null }) => {
      end();
      const mine = gen.current;
      setDraft({ state: 'writing', chatId: -1, modelName: '' });
      unwrap(api.skills.draft(input))
        .then((r) => {
          if (gen.current !== mine) {
            void unwrap(api.skills.draftEnd({ chatId: r.chatId })).catch(() => undefined);
            return;
          }
          chatRef.current = r.chatId;
          setDraft({ state: 'writing', chatId: r.chatId, modelName: r.modelName });
        })
        .catch((e: unknown) => {
          if (gen.current !== mine) return;
          setDraft({ state: 'idle' });
          onError(e instanceof Error ? e.message : String(e));
        });
    },
    [end, onError],
  );
  const reset = useCallback(() => {
    end();
    setDraft({ state: 'idle' });
  }, [end]);
  return { draft, start, reset };
}

/** The model that drafts, as Ask Nightport uses it. */
function useWriterName(): string {
  const [name, setName] = useState('');
  useEffect(() => {
    let live = true;
    void unwrap(api.assistant.get())
      .then((s) => live && setName(s.modelName))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return name;
}

/** A draft against the skill as it is: what it adds and takes away, with unchanged runs folded. */
function DiffView({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => lineDiff(before, after), [before, after]);
  const [openRuns, setOpenRuns] = useState<Set<number>>(new Set());
  // Unchanged runs longer than this are folded to their first and last lines.
  const KEEP = 2;
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i]!.op !== 'same') {
      const l = lines[i]!;
      out.push(
        <div key={i} className={`skill-diff-line ${l.op}`}>
          <span className="skill-diff-mark" aria-hidden="true">
            {l.op === 'add' ? '+' : '-'}
          </span>
          <span className="visually-hidden">{l.op === 'add' ? 'Added: ' : 'Removed: '}</span>
          <span>{l.text || ' '}</span>
        </div>,
      );
      i++;
      continue;
    }
    let j = i;
    while (j < lines.length && lines[j]!.op === 'same') j++;
    const run = lines.slice(i, j);
    const start = i;
    const fold = run.length > KEEP * 2 + 1 && !openRuns.has(start);
    const shown = fold
      ? run.slice(0, start === 0 ? 0 : KEEP).map((l, k) => [start + k, l] as const)
      : run.map((l, k) => [start + k, l] as const);
    for (const [k, l] of shown)
      out.push(
        <div key={k} className="skill-diff-line same">
          <span className="skill-diff-mark" aria-hidden="true" />
          <span>{l.text || ' '}</span>
        </div>,
      );
    if (fold) {
      const hidden = run.length - (start === 0 ? 0 : KEEP) - (j === lines.length ? 0 : KEEP);
      out.push(
        <button
          key={`fold-${start}`}
          type="button"
          className="skill-diff-fold"
          onClick={() => setOpenRuns((s) => new Set(s).add(start))}
        >
          Show {hidden} unchanged {hidden === 1 ? 'line' : 'lines'}
        </button>,
      );
      if (j !== lines.length)
        for (const [k, l] of run.slice(run.length - KEEP).map((l, k) => [j - KEEP + k, l] as const))
          out.push(
            <div key={k} className="skill-diff-line same">
              <span className="skill-diff-mark" aria-hidden="true" />
              <span>{l.text || ' '}</span>
            </div>,
          );
    }
    i = j;
  }
  return (
    <div className="skill-diff" data-testid="skill-diff">
      {out}
    </div>
  );
}

/** Where I ask a model for a change, and where its draft comes back for me to use or discard. */
function DraftPanel({
  draft,
  writerName,
  before,
  placeholder,
  askLabel,
  onAsk,
  onUse,
  onDiscard,
  useLabel,
  testId,
}: {
  draft: Draft;
  writerName: string;
  before: string | null;
  placeholder: string;
  askLabel: string;
  onAsk(request: string): void;
  onUse(text: string): void;
  onDiscard(): void;
  useLabel: string;
  testId: string;
}) {
  const [request, setRequest] = useState('');
  const ask = () => {
    const r = request.trim();
    if (!r || draft.state === 'writing') return;
    onAsk(r);
  };
  const who = (draft.state === 'writing' || draft.state === 'done' ? draft.modelName : '') || writerName || 'The model';
  return (
    <section className="skill-ai" aria-label="Write with a model" data-testid={testId}>
      {draft.state === 'done' ? (
        <div className="skill-ai-review">
          <div className="skill-ai-review-head">
            <Icon name="sparkle" size={14} />
            <strong>{who}&apos;s draft</strong>
            {before !== null &&
              (() => {
                const c = diffCounts(lineDiff(before, draft.text));
                return (
                  <span className="skill-ai-count">
                    {c.added} {c.added === 1 ? 'line' : 'lines'} added, {c.removed} removed
                  </span>
                );
              })()}
            <span className="spacer" />
            <button type="button" className="secondary small" onClick={onDiscard} data-testid="skill-draft-discard">
              Discard
            </button>
            <button type="button" className="small" onClick={() => onUse(draft.text)} data-testid="skill-draft-use">
              {useLabel}
            </button>
          </div>
          {before !== null ? (
            <DiffView before={before} after={draft.text} />
          ) : (
            <div className="skill-ai-preview">
              <Markdown text={parseSkill(draft.text).body} />
            </div>
          )}
        </div>
      ) : (
        <>
          <label className="skill-ai-ask">
            <Icon name="sparkle" size={15} />
            <span className="visually-hidden">{askLabel}</span>
            <textarea
              rows={1}
              value={request}
              placeholder={placeholder}
              disabled={draft.state === 'writing'}
              onChange={(e) => {
                setRequest(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  ask();
                }
              }}
              data-testid={`${testId}-input`}
            />
            <button
              type="button"
              className="small"
              disabled={!request.trim() || draft.state === 'writing'}
              onClick={ask}
              data-testid={`${testId}-go`}
            >
              {draft.state === 'writing' ? 'Drafting' : askLabel}
            </button>
          </label>
          <p className="skill-ai-note" role="status">
            {draft.state === 'writing' ? (
              <>
                <span className="skill-ai-pulse" aria-hidden="true" />
                {who} is writing the draft. You&apos;ll see it here before anything changes.
                <button type="button" className="link-button inline" onClick={onDiscard}>
                  Stop
                </button>
              </>
            ) : draft.state === 'failed' ? (
              <span className="skill-ai-failed" data-testid="skill-draft-failed">
                {draft.message}
              </span>
            ) : (
              <>
                {who} drafts it, using the model you picked for Ask Nightport. You review every change before it is
                saved.
              </>
            )}
          </p>
        </>
      )}
    </section>
  );
}

// ---------- The page ----------

/** Every skill a chat can use (11.5): the vault's own, and what Claude Code loaded. */
export function SkillsPane({ projects, onOpenChat, onError }: Props) {
  const rec = useRedactor();
  const [report, setReport] = useState<SkillsReport | null>(null);
  const [query, setQuery] = useState('');
  const [checking, setChecking] = useState(false);
  const [pick, setPick] = useState<Pick | null>(() => (freshStarted() ? { kind: 'new' } : null));
  const [failed, setFailed] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  /** Bumped by New skill: the form opens again, with its name field focused. */
  const [newForm, setNewForm] = useState(0);
  /** Edits not saved yet, per skill folder: switching skills or pages keeps them. */
  const [unsaved, setUnsavedState] = useState<Record<string, SkillDoc>>(kept.edits);
  const setUnsaved = (next: Record<string, SkillDoc>) => {
    kept.edits = next;
    setUnsavedState(next);
  };
  /** Groups I've opened or closed myself; the rest follow their size (and open while I search). */
  const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>({});
  const fail = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  const load = useCallback(
    () =>
      unwrap(api.skills.list())
        .then((r) => {
          setReport(r);
          setFailed(false);
        })
        .catch((e: unknown) => {
          setFailed(true);
          fail(e);
        }),
    [fail],
  );
  useEffect(() => {
    void load();
  }, [load]);

  // The first skill is open from the start, so the page is never an empty half.
  useEffect(() => {
    if (pick || !report) return;
    const first = report.vault[0];
    setPick(first ? { kind: 'vault', folder: first.folder } : { kind: 'new' });
  }, [report, pick]);

  const check = () => {
    setChecking(true);
    unwrap(api.skills.refreshClaude())
      .then(() => load())
      .catch(fail)
      .finally(() => setChecking(false));
  };

  const vault = useMemo(
    () => (report?.vault ?? []).filter((s) => matches(query, s.name, s.description)),
    [report, query],
  );
  // The vault's own skills show above; Claude Code's copy of them isn't listed twice.
  const claude = useMemo(
    () =>
      (report?.claude?.skills ?? [])
        .filter((s) => s.source !== 'vault')
        .filter((s) => matches(query, s.name, s.description)),
    [report, query],
  );
  const loadedNames = useMemo(
    () =>
      new Set((report?.claude?.skills ?? []).filter((s) => s.source === 'vault').map((s) => s.name.split(':').pop())),
    [report],
  );

  if (!report)
    return (
      <section className="settings" data-testid="skills-pane">
        {failed && <LoadFailed what="your skills" onRetry={() => void load()} />}
      </section>
    );
  const catalog = report.claude;
  const projectName = catalog?.projectId ? projects.find((p) => p.id === catalog.projectId)?.name : undefined;
  const isLoaded = (s: VaultSkill) => loadedNames.has(keyOf(s)) || loadedNames.has(s.name);
  const picked =
    pick?.kind === 'vault'
      ? report.vault.find((s) => s.folder === pick.folder)
      : pick?.kind === 'claude'
        ? report.claude?.skills.find((s) => s.name === pick.name)
        : undefined;

  return (
    <section className="settings skills-frame" data-testid="skills-pane">
      <div className="page skills-page">
        <div className="skills-split">
          <nav className="skills-list" aria-label="Skills" data-testid="skills-list">
            {/* The page's title sits at the top of the list, so the detail starts at the top of the page. */}
            <header className="skills-top">
              <div className="skills-top-row">
                <h1>Skills</h1>
                <button
                  type="button"
                  className="small"
                  onClick={() => {
                    setMade(null);
                    setNewForm((n) => n + 1);
                    setPick({ kind: 'new' });
                  }}
                  data-testid="new-skill"
                >
                  <Icon name="plus" size={14} />
                  New skill
                </button>
              </div>
              <p className="page-intro">
                A skill teaches your models how you want one kind of task done. Claude loads them on its own; the other
                models are told which skills exist and read one when a task matches.
              </p>
            </header>

            <label className="search-field">
              <Icon name="search" size={14} />
              <span className="visually-hidden">Search skills</span>
              <input
                type="search"
                className="text-input"
                placeholder="Search skills"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                data-testid="skills-search"
              />
            </label>

            <div className="skills-list-head">
              <h2>
                Your skills <span className="count">{report.vault.length}</span>
              </h2>
              <button
                type="button"
                className="ghost small"
                onClick={() => void unwrap(api.vault.openSkillsFolder()).catch(fail)}
                title="Open the skills folder"
                data-testid="open-skills-folder"
              >
                <Icon name="folder" size={13} />
                Open folder
              </button>
            </div>
            <ul className="skill-list" data-testid="vault-skills">
              {vault.map((s) => {
                const on = pick?.kind === 'vault' && pick.folder === s.folder;
                const loaded = isLoaded(s);
                return (
                  <li key={s.folder} className={`skill-row ${on ? 'on' : ''}`} data-testid={`vault-skill-${keyOf(s)}`}>
                    <button
                      type="button"
                      className="skill-pick"
                      aria-current={on ? 'true' : undefined}
                      onClick={() => {
                        setMade(null);
                        setPick({ kind: 'vault', folder: s.folder });
                      }}
                    >
                      <span className="skill-pick-top">
                        <span className="skill-name">{s.name}</span>
                        {unsaved[s.folder] && (
                          <span className="skill-unsaved" title="Changed, not saved yet">
                            Unsaved
                          </span>
                        )}
                        <span className="spacer" />
                        <span
                          className={`skill-dot ${loaded ? 'on' : ''}`}
                          title={loaded ? 'Claude has it loaded' : 'Claude loads it in new chats'}
                          aria-hidden="true"
                        />
                        <span className="visually-hidden">
                          {loaded ? 'Claude has it loaded' : 'Claude loads it in new chats'}
                        </span>
                      </span>
                      <span className="skill-desc clamp-2">{s.description || 'No description yet.'}</span>
                      <span className="skill-meta">
                        {s.lastUsedAt ? `Last used ${formatWhen(s.lastUsedAt).toLowerCase()}` : 'Not used yet'}
                      </span>
                    </button>
                  </li>
                );
              })}
              {vault.length === 0 && (
                <li className="skills-empty muted">
                  {report.vault.length
                    ? 'No skill of yours matches that search.'
                    : 'None yet. Make one with New skill, or put a folder with a SKILL.md in the skills folder.'}
                </li>
              )}
            </ul>

            <div className="skills-list-head">
              <h2>
                From Claude Code <span className="count">{claude.length}</span>
              </h2>
              <button
                type="button"
                className="ghost small"
                onClick={check}
                disabled={checking}
                data-testid="skills-check"
              >
                <Icon name="refresh" size={13} />
                {checking ? 'Asking' : 'Check now'}
              </button>
            </div>
            <p className="skills-source" data-testid="claude-skills-source">
              {catalog
                ? `As Claude Code reported them${projectName ? ` in ${rec.name(projectName)}` : ''}, ${checkedWords(catalog.checkedAt)}. Nightport asks Claude Code and never reads its files.`
                : 'Claude Code reports these when a Claude chat starts. Check now asks it directly.'}
            </p>
            {catalog && (
              <div className="skill-groups" data-testid="claude-skills">
                {groupsOf(claude).map((g) => {
                  const open = query.trim() ? true : (groupOpen[g.key] ?? g.skills.length <= OPEN_UP_TO);
                  return (
                    <section key={g.key} className="skill-group" data-testid={`skill-group-${g.key}`}>
                      <button
                        type="button"
                        className="skill-group-head"
                        aria-expanded={open}
                        onClick={() => setGroupOpen((cur) => ({ ...cur, [g.key]: !open }))}
                        title={`${g.note}. Claude only.`}
                      >
                        <Icon name="chevronRight" size={13} className={open ? 'skill-group-open' : ''} />
                        <span className="skill-group-name">{g.title}</span>
                        <span className="count">{g.skills.length}</span>
                        <span className="visually-hidden">{g.note}</span>
                      </button>
                      {open && (
                        <ul className="skill-list compact">
                          {g.skills.map((s) => {
                            const on = pick?.kind === 'claude' && pick.name === s.name;
                            return (
                              <li
                                key={s.name}
                                className={`skill-row ${on ? 'on' : ''}`}
                                data-testid={`claude-skill-${s.name}`}
                              >
                                <button
                                  type="button"
                                  className="skill-pick"
                                  aria-current={on ? 'true' : undefined}
                                  onClick={() => setPick({ kind: 'claude', name: s.name })}
                                >
                                  <span className="skill-name">
                                    /{s.name}
                                    {s.argumentHint && <span className="skill-hint"> {s.argumentHint}</span>}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </section>
                  );
                })}
                {claude.length === 0 && (
                  <p className="skills-empty muted">
                    {catalog.skills.some((s) => s.source !== 'vault')
                      ? 'Nothing from Claude Code matches that search.'
                      : 'Claude Code loaded no skills of its own beyond yours.'}
                  </p>
                )}
              </div>
            )}
          </nav>

          <div className="skills-detail">
            {made && (
              <p className="note-banner" role="status" data-testid="skill-made">
                <Icon name="check" size={14} />
                <span>
                  Made <span className="mono">{made}</span>. The next Claude chat loads it.
                </span>
              </p>
            )}
            {pick?.kind === 'new' ? (
              <NewSkill
                key={newForm}
                onMade={(path, folder) => {
                  setMade(path);
                  void load().then(() => setPick({ kind: 'vault', folder }));
                }}
                onCancel={() => {
                  const first = report.vault[0];
                  setPick(first ? { kind: 'vault', folder: first.folder } : null);
                }}
                onError={onError}
              />
            ) : pick?.kind === 'vault' && picked ? (
              <SkillWorkspace
                key={pick.folder}
                skill={picked as VaultSkill}
                loaded={isLoaded(picked as VaultSkill)}
                unsaved={unsaved[pick.folder] ?? null}
                onUnsaved={(doc) => {
                  const next = { ...kept.edits };
                  if (doc) next[pick.folder] = doc;
                  else delete next[pick.folder];
                  setUnsaved(next);
                }}
                onSaved={() => void load()}
                onOpenChat={onOpenChat}
                onError={onError}
              />
            ) : pick?.kind === 'claude' && picked ? (
              <ClaudeSkillDetail skill={picked as ClaudeSkill} />
            ) : (
              <p className="skills-empty muted">Pick a skill on the left.</p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

// ---------- One of my skills ----------

function SkillWorkspace({
  skill,
  loaded,
  unsaved,
  onUnsaved,
  onSaved,
  onOpenChat,
  onError,
}: {
  skill: VaultSkill;
  loaded: boolean;
  /** Edits from an earlier visit, not saved yet. */
  unsaved: SkillDoc | null;
  onUnsaved(doc: SkillDoc | null): void;
  onSaved(): void;
  onOpenChat(chatId: number): void;
  onError(message: string): void;
}) {
  const path = `${skill.folder}/SKILL.md`;
  const [saved, setSaved] = useState<string | null>(null);
  const [editable, setEditable] = useState(true);
  const [doc, setDocState] = useState<SkillDoc | null>(unsaved);
  const [view, setView] = useState<'edit' | 'preview'>('edit');
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState(false);
  const writerName = useWriterName();
  const { draft, start, reset } = useSkillDraft(onError);
  const fail = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  useEffect(() => {
    let live = true;
    unwrap(api.vault.source({ path }))
      .then((s) => {
        if (!live) return;
        setSaved(s.text);
        setEditable(s.editable);
        setDocState((cur) => cur ?? parseSkill(s.text));
      })
      .catch(fail);
    return () => {
      live = false;
    };
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  const savedDoc = useMemo(() => (saved === null ? null : parseSkill(saved)), [saved]);
  const current = doc ? serializeSkill(doc) : null;
  const dirty = !!doc && !!savedDoc && current !== serializeSkill(savedDoc);
  const setDoc = (next: SkillDoc) => {
    setDocState(next);
    setSavedNote(false);
    onUnsaved(savedDoc && serializeSkill(next) !== serializeSkill(savedDoc) ? next : null);
  };

  const save = async () => {
    if (!doc || !dirty) return;
    setSaving(true);
    try {
      const text = serializeSkill(doc);
      await unwrap(api.vault.save({ path, text }));
      setSaved(text);
      setSavedNote(true);
      onUnsaved(null);
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  };
  const revert = () => {
    if (!savedDoc) return;
    setDocState(savedDoc);
    onUnsaved(null);
  };

  if (!doc || saved === null) return <div className="skill-work" data-testid="skill-workspace" aria-busy="true" />;

  return (
    <article
      className="skill-work"
      data-testid="skill-workspace"
      onKeyDown={(e) => {
        if (e.key.toLowerCase() === 's' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          void save();
        }
      }}
    >
      <header className="skill-work-head">
        <div className="skill-work-title">
          <h2 data-testid="skill-title">{skill.name}</h2>
          <p className="skill-work-meta">
            <span className={`skill-state ${loaded ? 'on' : ''}`}>
              {loaded ? 'Loaded in Claude' : 'Claude loads it in new chats'}
            </span>
            <span aria-hidden="true">·</span>
            {skill.lastUsedAt && skill.lastChatId ? (
              <button type="button" className="link-button inline" onClick={() => onOpenChat(skill.lastChatId!)}>
                Last used {formatWhen(skill.lastUsedAt).toLowerCase()}
              </button>
            ) : (
              <span>Not used yet</span>
            )}
          </p>
        </div>
        <button
          type="button"
          className="secondary small"
          onClick={() => void unwrap(api.vault.reveal({ path })).catch(fail)}
        >
          <Icon name="folder" size={13} />
          Show in folder
        </button>
      </header>

      {editable && (
        <DraftPanel
          draft={draft}
          writerName={writerName}
          before={current}
          placeholder="Describe a change, like: add a step that runs the tests before anything ships"
          askLabel="Draft change"
          useLabel="Use this version"
          onAsk={(request) => start({ name: doc.name || skill.name, request, current })}
          onUse={(text) => {
            setDoc(parseSkill(text));
            setView('edit');
            reset();
          }}
          onDiscard={reset}
          testId="skill-ai"
        />
      )}

      <label className="skill-field">
        <span className="skill-field-label">When to use it</span>
        <span className="skill-field-hint">Models read only this to decide whether the skill applies.</span>
        <textarea
          className="text-input skill-when"
          value={doc.description}
          readOnly={!editable}
          rows={2}
          onChange={(e) => setDoc({ ...doc, description: e.target.value })}
          data-testid="skill-description"
        />
      </label>

      <div className="skill-field">
        <div className="skill-field-row">
          <span className="skill-field-label" id="skill-instructions-label">
            Instructions
          </span>
          <span className="spacer" />
          <div className="segmented" role="group" aria-label="Instructions view">
            <button
              type="button"
              aria-pressed={view === 'edit'}
              onClick={() => setView('edit')}
              data-testid="skill-view-edit"
            >
              Edit
            </button>
            <button
              type="button"
              aria-pressed={view === 'preview'}
              onClick={() => setView('preview')}
              data-testid="skill-view-preview"
            >
              Preview
            </button>
          </div>
        </div>
        {view === 'edit' ? (
          <textarea
            className="text-input skill-body"
            value={doc.body}
            readOnly={!editable}
            spellCheck
            aria-labelledby="skill-instructions-label"
            onChange={(e) => setDoc({ ...doc, body: e.target.value })}
            data-testid="skill-body"
          />
        ) : (
          <div className="skill-preview" data-testid="skill-preview">
            <LinkFromContext.Provider value={path}>
              <Markdown text={doc.body} />
            </LinkFromContext.Provider>
          </div>
        )}
      </div>

      <footer className={`skill-save-bar ${dirty ? 'dirty' : ''}`} data-testid="skill-save-bar">
        <span className="skill-save-state" role="status">
          {dirty
            ? 'Changed, not saved yet'
            : savedNote
              ? 'Saved. The version before is kept in .history.'
              : editable
                ? 'Every save keeps the version before it in .history.'
                : 'Read-only here.'}
        </span>
        <span className="spacer" />
        {dirty && (
          <button type="button" className="secondary" onClick={revert} data-testid="skill-revert">
            Discard changes
          </button>
        )}
        <button
          type="button"
          disabled={!dirty || saving}
          onClick={() => void save()}
          title="Save (Ctrl+S)"
          data-testid="skill-save"
        >
          {saving ? 'Saving' : 'Save skill'}
        </button>
      </footer>
    </article>
  );
}

// ---------- One of Claude Code's ----------

function ClaudeSkillDetail({ skill }: { skill: ClaudeSkill }) {
  const [copied, setCopied] = useState(false);
  const command = `/${skill.name}`;
  return (
    <article className="skill-work" data-testid="claude-skill-detail">
      <header className="skill-work-head">
        <div className="skill-work-title">
          <h2 className="skill-command">
            {command}
            {skill.argumentHint && <span className="skill-hint"> {skill.argumentHint}</span>}
          </h2>
          <p className="skill-work-meta">
            {skill.source === 'plugin' ? 'From a plugin' : 'Your own Claude Code skill or command'} · Claude only
          </p>
        </div>
        <button
          type="button"
          className="secondary small"
          onClick={() =>
            void navigator.clipboard.writeText(command).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1400);
            })
          }
        >
          <Icon name={copied ? 'check' : 'copy'} size={13} />
          {copied ? 'Copied' : 'Copy command'}
        </button>
      </header>
      <p className="skill-claude-desc">{skill.description || 'No description.'}</p>
      <p className="skills-source">
        Claude Code loads this one itself, so it is changed where it lives, not here. To have a skill every model uses,
        make one of your own with New skill.
      </p>
    </article>
  );
}

// ---------- A new skill ----------

function NewSkill({
  onMade,
  onCancel,
  onError,
}: {
  onMade(path: string, folder: string): void;
  onCancel(): void;
  onError(message: string): void;
}) {
  const [name, setName] = useState(kept.fresh.name);
  const [description, setDescription] = useState(kept.fresh.description);
  useEffect(() => {
    kept.fresh = { name, description };
  }, [name, description]);
  const cancel = async () => {
    if ((freshStarted() || draft.state === 'done') && !(await confirmDiscard('this new skill'))) return;
    kept.fresh = { name: '', description: '' };
    onCancel();
  };
  const [saving, setSaving] = useState(false);
  const writerName = useWriterName();
  const { draft, start, reset } = useSkillDraft(onError);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const slug = slugOf(name);
  const fail = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  /** Makes the skill folder from the template, then writes the full file when there is one. */
  const make = async (fullText: string | null) => {
    const fromDraft = fullText ? parseSkill(fullText) : null;
    const finalName = slug || slugOf(fromDraft?.name ?? '');
    const finalDesc = description.trim() || fromDraft?.description.trim() || '';
    if (!finalName || !finalDesc) {
      onError('Give the skill a name and say when a model should use it.');
      return;
    }
    setSaving(true);
    try {
      const r = await unwrap(api.skills.create({ name: finalName, description: finalDesc }));
      if (fromDraft)
        await unwrap(
          api.vault.save({
            path: r.path,
            text: serializeSkill({ ...fromDraft, name: finalName, description: finalDesc }),
          }),
        );
      kept.fresh = { name: '', description: '' };
      onMade(r.path, r.path.replace(/\/SKILL\.md$/, ''));
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="skill-work skill-new"
      aria-labelledby="new-skill-title"
      onSubmit={(e) => {
        e.preventDefault();
        void make(null);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || draft.state === 'writing') return;
        e.preventDefault();
        void cancel();
      }}
      data-testid="new-skill-form"
    >
      <header className="skill-work-head">
        <div className="skill-work-title">
          <h2 id="new-skill-title">New skill</h2>
          <p className="skill-work-meta">
            Name it and say when to use it. Then describe what it should do and a model drafts it, or start with a blank
            one.
          </p>
        </div>
      </header>

      <label className="skill-field">
        <span className="skill-field-label">Name</span>
        <input
          ref={first}
          className="text-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="weekly-report"
          maxLength={64}
          data-testid="new-skill-name"
        />
        {name && slug !== name.trim() && <span className="skill-field-hint">Saved as {slug || '(nothing yet)'}</span>}
      </label>
      <label className="skill-field">
        <span className="skill-field-label">When should a model use it?</span>
        <input
          className="text-input"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Writes my Friday report: wins, risks and next steps"
          maxLength={500}
          data-testid="new-skill-description"
        />
      </label>

      <div className="skill-field">
        <span className="skill-field-label">What should it do?</span>
        <DraftPanel
          draft={draft}
          writerName={writerName}
          before={null}
          placeholder="Describe it in your own words: the steps, the rules, what good looks like"
          askLabel="Draft with AI"
          useLabel={saving ? 'Making it' : 'Make this skill'}
          onAsk={(request) =>
            start({
              name: slug || null,
              request: description.trim() ? `${request}\n\nWhen to use it: ${description.trim()}` : request,
              current: null,
            })
          }
          onUse={(text) => void make(text)}
          onDiscard={reset}
          testId="new-skill-ai"
        />
      </div>

      <footer className="skill-save-bar">
        <span className="skill-save-state">Nothing is saved until you make it.</span>
        <span className="spacer" />
        <button type="button" className="secondary" onClick={() => void cancel()}>
          Cancel
        </button>
        <button
          type="submit"
          className="secondary"
          disabled={saving || !slug || !description.trim() || draft.state === 'writing'}
          data-testid="new-skill-save"
        >
          Start blank
        </button>
      </footer>
    </form>
  );
}

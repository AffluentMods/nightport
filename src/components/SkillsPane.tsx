// Skills: every skill a chat can use, all at a glance (SkillsOverview.tsx), and a place to write them.
// The one I pick opens on its own: to read, or, when it is mine, with its description and its
// instructions to edit, and a model to draft a change or a whole new skill. A model's draft is
// shown against the skill as it is, line by line, and nothing is saved until I keep it.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRedactor } from '../recording';
import { isRemote } from '../remote/bridge';
import type {
  ClaudeSkill,
  Project,
  SkillCardUse,
  SkillMode,
  SkillsReport,
  VaultSkill,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { formatWhen } from '../format';
import { checkedWords } from '../words';
import { diffCounts, lineDiff, parseSkill, serializeSkill, type SkillDoc } from '../skills/skillDoc';
import { confirmDiscard } from './ConfirmDialog';
import { Icon } from './Icon';
import { LoadFailed } from './LoadFailed';
import { Markdown } from './Markdown';
import { ModeSelect, SkillsOverview } from './SkillsOverview';
import { LinkFromContext } from './snippetContext';
import './skills.css';

/** How often a running draft is asked how it's going. */
const DRAFT_POLL_MS = 700;

const slugOf = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** What I've written and not saved, kept while I look at another page: edits by skill, and a new skill. */
const kept: { edits: Record<string, SkillDoc>; fresh: { name: string; description: string } } = {
  edits: {},
  fresh: { name: '', description: '' },
};
const freshStarted = () => Boolean(kept.fresh.name.trim() || kept.fresh.description.trim());

type Pick = { kind: 'skill'; name: string } | { kind: 'claude'; name: string } | { kind: 'new' };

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
    // A phone's page has no drafting, and the PC doesn't tell it this.
    if (isRemote) return;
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
  /** Edits not saved yet, per skill folder: switching skills or pages keeps them. */
  const [unsaved, setUnsavedState] = useState<Record<string, SkillDoc>>(kept.edits);
  const setUnsaved = (next: Record<string, SkillDoc>) => {
    kept.edits = next;
    setUnsavedState(next);
  };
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
    // Back from the file manager, where I may have put a skill in the folder.
    const back = () => void load();
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, [load]);

  const check = () => {
    setChecking(true);
    unwrap(api.skills.refreshClaude())
      .then(() => load())
      .catch(fail)
      .finally(() => setChecking(false));
  };
  const setMode = (card: SkillCardUse, mode: SkillMode) => {
    // Shown at once; the list is read again either way, so a refusal puts it back.
    setReport((r) => r && { ...r, cards: r.cards.map((c) => (c.name === card.name ? { ...c, mode } : c)) });
    unwrap(api.skills.setMode({ name: card.name, mode }))
      .catch(fail)
      .finally(() => void load());
  };
  const makeMine = (card: SkillCardUse) =>
    unwrap(api.skills.makeMine({ name: card.name }))
      .then(load)
      .catch(fail);

  // What only Claude chats have: not the vault's copies, and not what every AI here can use already.
  const claudeOnly = useMemo(() => {
    const shared = new Set((report?.cards ?? []).filter((c) => c.source !== 'nightport').map((c) => c.name));
    return (report?.claude?.skills ?? []).filter((s) => s.source !== 'vault' && !shared.has(s.name));
  }, [report]);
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
  const card = pick?.kind === 'skill' ? report.cards.find((c) => c.name === pick.name) : undefined;
  const mine = card?.source === 'yours' ? report.vault.find((s) => s.folder === card.folder) : undefined;
  const claudeSkill = pick?.kind === 'claude' ? catalog?.skills.find((s) => s.name === pick.name) : undefined;
  const back = () => {
    setMade(null);
    setPick(null);
  };

  return (
    <section className="settings skills-frame" data-testid="skills-pane">
      <div className="page skills-page">
        {pick?.kind === 'new' && isRemote ? (
          <NewSkillOnPc onBack={back} />
        ) : pick?.kind === 'new' ? (
          <NewSkill
            onMade={(path, folder) => {
              setMade(path);
              void load().then(() => setPick({ kind: 'skill', name: folder.split('/').pop()! }));
            }}
            onCancel={back}
            onError={onError}
          />
        ) : card || claudeSkill ? (
          <div className="skills-detail">
            <button type="button" className="ghost skills-back" onClick={back} data-testid="skills-back">
              <Icon name="chevronLeft" size={14} />
              All skills
            </button>
            {made && (
              <p className="note-banner" role="status" data-testid="skill-made">
                <Icon name="check" size={14} />
                <span>
                  Made <span className="mono">{made}</span>. New chats can use it.
                </span>
              </p>
            )}
            {card && mine ? (
              <SkillWorkspace
                key={mine.folder}
                skill={mine}
                mode={<ModeSelect skill={card} onMode={(m) => setMode(card, m)} />}
                loaded={loadedNames.has(card.name) || loadedNames.has(mine.name)}
                unsaved={unsaved[mine.folder] ?? null}
                onUnsaved={(doc) => {
                  const next = { ...kept.edits };
                  if (doc) next[mine.folder] = doc;
                  else delete next[mine.folder];
                  setUnsaved(next);
                }}
                onSaved={() => void load()}
                onOpenChat={onOpenChat}
                onError={onError}
              />
            ) : card ? (
              <SkillReader
                key={card.name}
                card={card}
                onMode={(m) => setMode(card, m)}
                onMakeMine={() => makeMine(card)}
                onOpenChat={onOpenChat}
                onError={onError}
              />
            ) : (
              <ClaudeSkillDetail skill={claudeSkill!} />
            )}
          </div>
        ) : (
          <SkillsOverview
            cards={report.cards}
            claudeOnly={claudeOnly}
            claudeSource={
              catalog
                ? `Plugins and commands as Claude Code reported them${projectName ? ` in ${rec.name(projectName)}` : ''}, ${checkedWords(catalog.checkedAt)}.`
                : 'Claude Code reports these when a Claude chat starts. Check now asks it directly.'
            }
            checking={checking}
            listTokens={report.listTokens}
            query={query}
            unsaved={(c) => Boolean(c.folder && unsaved[c.folder])}
            onQuery={setQuery}
            onPick={(c) => setPick({ kind: 'skill', name: c.name })}
            onPickClaude={(s) => setPick({ kind: 'claude', name: s.name })}
            onMode={setMode}
            onNew={() => {
              setMade(null);
              setPick({ kind: 'new' });
            }}
            onOpenFolder={() => void unwrap(api.vault.openSkillsFolder()).catch(fail)}
            onCheck={check}
          />
        )}
      </div>
    </section>
  );
}

// ---------- One that came with Nightport, or is Claude Code's: to read ----------

function SkillReader({
  card,
  onMode,
  onMakeMine,
  onOpenChat,
  onError,
}: {
  card: SkillCardUse;
  onMode(mode: SkillMode): void;
  onMakeMine(): Promise<void>;
  onOpenChat(chatId: number): void;
  onError(message: string): void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  useEffect(() => {
    let live = true;
    unwrap(api.skills.read({ name: card.name }))
      .then((r) => live && setText(r.text))
      .catch((e: unknown) => live && onError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [card.name, onError]);
  return (
    <article className="skill-work" data-testid="skill-reader">
      <header className="skill-work-head">
        <div className="skill-work-title">
          <h2 data-testid="skill-title">{card.title}</h2>
          <p className="skill-work-meta">
            <span>{card.source === 'nightport' ? 'Came with Nightport' : "Claude Code's own, for every AI here"}</span>
            <span aria-hidden="true">·</span>
            {card.lastUsedAt && card.lastChatId ? (
              <button type="button" className="link-button inline" onClick={() => onOpenChat(card.lastChatId!)}>
                Last used {formatWhen(card.lastUsedAt).toLowerCase()}
              </button>
            ) : (
              <span>Not used yet</span>
            )}
          </p>
        </div>
        <div className="skill-work-actions">
          {card.source === 'nightport' && !isRemote && (
            <button
              type="button"
              className="secondary"
              disabled={copying}
              title="Makes a copy in your skills folder that you can change"
              onClick={() => {
                setCopying(true);
                void onMakeMine().finally(() => setCopying(false));
              }}
              data-testid="skill-make-mine"
            >
              <Icon name="pencil" size={13} />
              Change it
            </button>
          )}
          <ModeSelect skill={card} onMode={onMode} />
        </div>
      </header>
      {isRemote && card.source === 'nightport' && (
        <OnPcNote>
          To change this skill, open Nightport on your PC. Here you can read it and choose when it runs.
        </OnPcNote>
      )}
      <dl className="skill-facts">
        <div>
          <dt>What it does</dt>
          <dd>{card.does || 'No description.'}</dd>
        </div>
        {card.when && (
          <div>
            <dt>When it runs</dt>
            <dd>{card.when}</dd>
          </div>
        )}
        <div>
          <dt>Ask for it</dt>
          <dd>
            {card.asks.length > 0 && <>Say {card.asks.map((a) => `"${a}"`).join(', ')}, or type </>}
            {card.asks.length === 0 && 'Type '}
            <span className="mono">/{card.name}</span> {card.projects ? 'in a chat of that project' : 'in any chat'}.
          </dd>
        </div>
      </dl>
      <div className="skill-reading" data-testid="skill-reading" aria-busy={text === null}>
        <Markdown text={text ?? ''} />
      </div>
    </article>
  );
}

// ---------- In a phone's browser: skills are written on the PC ----------

/** The save bar is what ends the card on the PC: without it, the card needs its own room below. */
const NO_SAVE_BAR = { paddingBottom: 24 };

function OnPcNote({ children }: { children: ReactNode }) {
  return (
    <p className="skills-source" role="note" data-testid="skill-on-pc">
      {children}
    </p>
  );
}

/** In place of the New skill form: nothing is asked of the PC, so no half-made skill is left there. */
function NewSkillOnPc({ onBack }: { onBack(): void }) {
  return (
    <div className="skills-detail">
      <button type="button" className="ghost skills-back" onClick={onBack} data-testid="skills-back">
        <Icon name="chevronLeft" size={14} />
        All skills
      </button>
      <article className="skill-work" style={NO_SAVE_BAR} data-testid="new-skill-on-pc">
        <header className="skill-work-head">
          <div className="skill-work-title">
            <h2>New skill</h2>
          </div>
        </header>
        <OnPcNote>
          Skills are made on the PC. Open Skills in Nightport there to write one or have a model draft it. This phone
          can use it as soon as it is saved.
        </OnPcNote>
      </article>
    </div>
  );
}

// ---------- One of my skills ----------

function SkillWorkspace({
  skill,
  mode,
  loaded,
  unsaved,
  onUnsaved,
  onSaved,
  onOpenChat,
  onError,
}: {
  skill: VaultSkill;
  /** When it is used: the control. */
  mode: ReactNode;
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
  const [mayEdit, setEditable] = useState(true);
  /** A phone reads a skill; it is changed on the PC. */
  const editable = mayEdit && !isRemote;
  const [doc, setDocState] = useState<SkillDoc | null>(unsaved);
  const [view, setView] = useState<'edit' | 'preview'>(isRemote ? 'preview' : 'edit');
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
    if (!doc || !dirty || !editable) return;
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
      style={isRemote ? NO_SAVE_BAR : undefined}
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
        <div className="skill-work-actions">
          {!isRemote && (
            <button type="button" className="ghost" onClick={() => void unwrap(api.vault.reveal({ path })).catch(fail)}>
              <Icon name="folder" size={13} />
              Show in folder
            </button>
          )}
          {mode}
        </div>
      </header>
      {isRemote && (
        <OnPcNote>
          To change this skill, open Nightport on your PC. Here you can read it and choose when it runs.
        </OnPcNote>
      )}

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
          {!isRemote && (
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
          )}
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

      {!isRemote && (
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
      )}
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

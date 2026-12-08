import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClaudeSkill, Project, SkillsReport, VaultSkill } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { formatWhen } from '../format';
import { checkedWords } from '../words';
import { Icon } from './Icon';

/** A description longer than this is cut to a few lines until I open it. */
const LONG = 150;
/** A group with more skills than this starts closed, so 50 plugin skills aren't a wall of text. */
const OPEN_UP_TO = 8;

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

/** A description, cut to a few lines with More when it's long. */
function Description({ text, lines }: { text: string; lines: 1 | 2 }) {
  const [open, setOpen] = useState(false);
  const long = text.length > (lines === 1 ? LONG / 2 : LONG);
  return (
    <span className="skill-desc-wrap">
      <span className={`skill-desc ${open ? '' : `clamp-${lines}`}`}>{text}</span>
      {long && (
        <button
          type="button"
          className="link-button inline skill-more"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Less' : 'More'}
        </button>
      )}
    </span>
  );
}

const matches = (q: string, ...fields: string[]) => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = fields.join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
};

interface Props {
  projects: Project[];
  onOpenNote(path: string): void;
  onOpenChat(chatId: number): void;
  onError(message: string): void;
}

/** Every skill a chat can use (11.5): the vault's own, and what Claude Code loaded. */
export function SkillsPane({ projects, onOpenNote, onOpenChat, onError }: Props) {
  const [report, setReport] = useState<SkillsReport | null>(null);
  const [query, setQuery] = useState('');
  const [making, setMaking] = useState(false);
  const [checking, setChecking] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  /** Groups I've opened or closed myself; the rest follow their size (and open while I search). */
  const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>({});
  const fail = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  const load = useCallback(() => {
    unwrap(api.skills.list()).then(setReport).catch(fail);
  }, [fail]);
  useEffect(load, [load]);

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
  const loadedNames = new Set(
    (report?.claude?.skills ?? []).filter((s) => s.source === 'vault').map((s) => s.name.split(':').pop()),
  );

  if (!report) return <section className="settings" data-testid="skills-pane" />;
  const catalog = report.claude;
  const projectName = catalog?.projectId ? projects.find((p) => p.id === catalog.projectId)?.name : undefined;

  const vaultRow = (s: VaultSkill) => {
    const key = s.folder.split('/').pop()!;
    const loaded = loadedNames.has(key) || loadedNames.has(s.name);
    return (
      <li key={s.folder} className="skill-row" data-testid={`vault-skill-${key}`}>
        <div className="skill-head">
          <button
            type="button"
            className="skill-main"
            onClick={() => onOpenNote(`${s.folder}/SKILL.md`)}
            title={`Read ${s.folder}/SKILL.md`}
          >
            <span className="skill-name">{s.name}</span>
          </button>
          <span
            className={`skill-chip ${loaded ? 'on' : ''}`}
            title={
              loaded
                ? 'Claude has it loaded. The other models are told about it.'
                : 'Claude loads it in new chats. The other models are told about it.'
            }
          >
            {loaded ? 'Loaded' : 'In new chats'}
          </span>
          <span className="spacer" />
          <span className="skill-meta">
            {s.lastUsedAt && s.lastChatId ? (
              <button
                type="button"
                className="link-button inline"
                onClick={() => onOpenChat(s.lastChatId!)}
                title="Open the chat that used it last"
              >
                Last used {formatWhen(s.lastUsedAt).toLowerCase()}
              </button>
            ) : (
              <span>Not used yet</span>
            )}
          </span>
        </div>
        <Description text={s.description || 'No description yet.'} lines={2} />
      </li>
    );
  };

  return (
    <section className="settings" data-testid="skills-pane">
      <div className="page skills-page">
        <h1>Skills</h1>
        <p className="page-intro">
          A skill is a set of instructions for one kind of task. Claude loads them on its own; the other models are told
          which skills exist and read one when a task matches.
        </p>

        <div className="skills-tools">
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
          <button type="button" onClick={() => setMaking(true)} disabled={making} data-testid="new-skill">
            <Icon name="plus" size={14} />
            New skill
          </button>
        </div>

        {making && (
          <NewSkillForm
            onCancel={() => setMaking(false)}
            onMade={(path) => {
              setMaking(false);
              setMade(path);
              load();
            }}
            onError={onError}
          />
        )}
        {made && (
          <p className="note-banner" role="status" data-testid="skill-made">
            <Icon name="check" size={14} />
            <span>
              Made <span className="mono">{made.replace(/\//g, '\\')}</span>. The next Claude chat loads it.
            </span>
            <button type="button" className="ghost small" onClick={() => onOpenNote(made)}>
              Read it
            </button>
          </p>
        )}

        <div className="section-head">
          <h2>
            In your vault <span className="count">{report.vault.length}</span>
          </h2>
          <button
            type="button"
            className="ghost small"
            onClick={() => void unwrap(api.vault.openSkillsFolder()).catch(fail)}
            data-testid="open-skills-folder"
          >
            <Icon name="folder" size={13} />
            Open the skills folder
          </button>
        </div>
        <ul className="skill-list" data-testid="vault-skills">
          {vault.map(vaultRow)}
          {vault.length === 0 && (
            <li className="muted">
              {report.vault.length
                ? 'No vault skill matches that search.'
                : 'No skills in the vault yet. Make one with New skill, or put a folder with a SKILL.md in the skills folder.'}
            </li>
          )}
        </ul>

        <div className="section-head">
          <h2>
            Loaded by Claude Code <span className="count">{claude.length}</span>
          </h2>
          <button type="button" className="ghost small" onClick={check} disabled={checking} data-testid="skills-check">
            <Icon name="refresh" size={13} />
            {checking ? 'Asking Claude Code' : 'Check now'}
          </button>
        </div>
        <p className="muted" data-testid="claude-skills-source">
          {catalog
            ? `As Claude Code reported them${projectName ? ` in ${projectName}` : ''}, ${checkedWords(catalog.checkedAt)}. Nightport asks Claude Code and never reads its files.`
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
                  >
                    <Icon name="chevronRight" size={13} className={open ? 'skill-group-open' : ''} />
                    <span className={g.key === 'own' ? 'skill-group-name' : 'skill-group-name mono'}>{g.title}</span>
                    <span className="count">{g.skills.length}</span>
                    <span className="spacer" />
                    <span className="skill-meta">{g.note} · Claude only</span>
                  </button>
                  {open && (
                    <ul className="skill-list compact">
                      {g.skills.map((s) => (
                        <li key={s.name} className="skill-row" data-testid={`claude-skill-${s.name}`}>
                          <span className="skill-name mono">
                            /{s.name}
                            {s.argumentHint && <span className="skill-hint"> {s.argumentHint}</span>}
                          </span>
                          <Description text={s.description || 'No description.'} lines={1} />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
            {claude.length === 0 && (
              <p className="muted">
                {catalog.skills.some((s) => s.source !== 'vault')
                  ? 'Nothing from Claude Code matches that search.'
                  : 'Claude Code loaded no skills of its own beyond the vault.'}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function NewSkillForm({
  onCancel,
  onMade,
  onError,
}: {
  onCancel(): void;
  onMade(path: string): void;
  onError(message: string): void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return (
    <form
      className="panel new-skill"
      aria-labelledby="new-skill-title"
      onSubmit={(e) => {
        e.preventDefault();
        setSaving(true);
        unwrap(api.skills.create({ name: slug, description }))
          .then((r) => onMade(r.path))
          .catch((err: unknown) => onError(err instanceof Error ? err.message : String(err)))
          .finally(() => setSaving(false));
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
      }}
      data-testid="new-skill-form"
    >
      <h3 id="new-skill-title">New skill</h3>
      <label className="field">
        <span>Name</span>
        <input
          ref={first}
          className="text-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="weekly-report"
          maxLength={64}
          required
          data-testid="new-skill-name"
        />
        {name && slug !== name.trim() && <span className="field-hint">Saved as {slug || '(nothing yet)'}</span>}
      </label>
      <label className="field">
        <span>When should a model use it?</span>
        <input
          className="text-input"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Writes my Friday report: wins, risks and next steps"
          maxLength={500}
          required
          data-testid="new-skill-description"
        />
      </label>
      <div className="row-actions">
        <button type="submit" disabled={saving || !slug || !description.trim()} data-testid="new-skill-save">
          Make the skill
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

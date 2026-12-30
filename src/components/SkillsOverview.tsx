// Every skill at a glance: what each one does, when it runs, how often it was used, and whether it is
// on. Grouped by the kind of work, mine first. Picking one opens it (SkillsPane.tsx).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClaudeSkill, SkillCardUse, SkillMode, SkillPick } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { formatWhen } from '../format';
import { Select } from './Select';
import { Icon } from './Icon';

export const MODE_WORDS: Record<SkillMode, string> = {
  always: 'Always ready',
  fits: 'When it fits',
  off: 'Off',
};
export const MODE_HELP: Record<SkillMode, string> = {
  always: 'Every new chat is told about it from the start.',
  fits: 'Costs nothing until a task asks for it. Then your AI finds it.',
  off: 'Your AIs never use it on their own.',
};

const GROUPS: readonly { key: SkillCardUse['group']; title: string; note: string }[] = [
  { key: 'Yours', title: 'Yours', note: 'Made by you, in your skills folder' },
  { key: 'Plan', title: 'Plan', note: 'Before the work starts' },
  { key: 'Build', title: 'Build', note: 'Writing and fixing' },
  { key: 'Check', title: 'Check', note: 'Finding what is wrong' },
  { key: 'Design', title: 'Design', note: 'How it looks and reads' },
  { key: 'Ship', title: 'Ship', note: 'Getting it out' },
  { key: 'Research', title: 'Research', note: 'Finding out, and teaching your AIs' },
  { key: 'Games', title: 'Games', note: 'Suggested only in a game project' },
  { key: 'Claude Code', title: 'From Claude Code', note: "Claude Code's own on this PC, for every AI here" },
];

type Show = 'all' | 'ready' | 'yours' | 'used';
const SHOWS: readonly { key: Show; label: string; has(s: SkillCardUse): boolean }[] = [
  { key: 'all', label: 'All', has: () => true },
  { key: 'ready', label: 'Always ready', has: (s) => s.mode === 'always' },
  { key: 'yours', label: 'Yours', has: (s) => s.source === 'yours' },
  { key: 'used', label: 'Used', has: (s) => s.uses > 0 },
];

export function ModeSelect({
  skill,
  onMode,
}: {
  skill: Pick<SkillCardUse, 'name' | 'title' | 'mode'>;
  onMode(mode: SkillMode): void;
}) {
  return (
    <Select
      className={`skill-mode ${skill.mode}`}
      value={skill.mode}
      onChange={(e) => onMode(e.target.value as SkillMode)}
      aria-label={`When ${skill.title} is used`}
      title={MODE_HELP[skill.mode]}
      data-testid={`skill-mode-${skill.name}`}
    >
      {(Object.keys(MODE_WORDS) as SkillMode[]).map((m) => (
        <option key={m} value={m}>
          {MODE_WORDS[m]}
        </option>
      ))}
    </Select>
  );
}

const usedWords = (s: SkillCardUse) =>
  s.uses && s.lastUsedAt
    ? `Used ${s.uses === 1 ? 'once' : `${s.uses} times`}, last ${formatWhen(s.lastUsedAt).toLowerCase()}`
    : null;

interface Props {
  cards: SkillCardUse[];
  /** What only Claude chats have: plugins and commands Claude Code reported. */
  claudeOnly: ClaudeSkill[];
  claudeSource: string;
  checking: boolean;
  listTokens: number;
  query: string;
  unsaved(card: SkillCardUse): boolean;
  onQuery(q: string): void;
  onPick(card: SkillCardUse): void;
  onPickClaude(skill: ClaudeSkill): void;
  onMode(card: SkillCardUse, mode: SkillMode): void;
  onNew(): void;
  onOpenFolder(): void;
  onCheck(): void;
}

const finds = (q: string, ...fields: string[]) => {
  const hay = fields.join(' ').toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
};

/** Type a request, see which skill it would set off: the same search every chat uses, so it costs nothing. */
function TryRequest({ cards, onPick }: { cards: SkillCardUse[]; onPick(card: SkillCardUse): void }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<{ text: string; pick: SkillPick } | null>(null);
  useEffect(() => {
    const asked = text.trim();
    if (!asked) return;
    let live = true;
    const wait = setTimeout(() => {
      unwrap(api.skills.which({ text: asked })).then(
        (pick) => live && setFound({ text: asked, pick }),
        () => undefined,
      );
    }, 200);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [text, cards]);
  const pick = text.trim() && found ? found.pick : null;
  const named = (name: string) => cards.find((c) => c.name === name);
  const hit = pick?.name ? named(pick.name) : undefined;
  const near = (pick?.near ?? []).flatMap((n) => named(n) ?? []);
  const link = (c: SkillCardUse) => (
    <button key={c.name} type="button" className="secondary small" onClick={() => onPick(c)}>
      {c.title}
    </button>
  );
  return (
    <section className="skill-try" aria-label="Try a request" data-testid="skill-try">
      <label htmlFor="skill-try-text">What would you ask?</label>
      <input
        id="skill-try-text"
        className="text-input"
        value={text}
        maxLength={2000}
        autoFocus
        placeholder="For example: the login page crashes when I press back"
        onChange={(e) => setText(e.target.value)}
        data-testid="skill-try-text"
      />
      <div className="skill-try-said" role="status" data-testid="skill-try-said">
        {!pick ? (
          <span className="muted">See which skill it would set off. Nothing is sent and it costs nothing.</span>
        ) : hit?.mode === 'off' && !text.trim().startsWith('/') ? (
          <>
            <span>This fits, but it is off, so nothing would run:</span>
            {link(hit)}
            {hit.does && <p className="skill-try-does">{hit.does}</p>}
          </>
        ) : hit ? (
          <>
            <span>Your AI would be pointed to:</span>
            {link(hit)}
            {hit.does && <p className="skill-try-does">{hit.does}</p>}
          </>
        ) : near.length ? (
          <>
            <span>None for certain. Your AI may still choose one of these:</span>
            {near.map(link)}
          </>
        ) : (
          <span>No skill fits this. Your AI just answers.</span>
        )}
      </div>
    </section>
  );
}

export function SkillsOverview(p: Props) {
  const [trying, setTrying] = useState(false);
  const [show, setShow] = useState<Show>('all');
  const [claudeOpen, setClaudeOpen] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const searching = p.query.trim() !== '';
  const shown = useMemo(() => {
    const has = SHOWS.find((s) => s.key === show)!.has;
    return p.cards.filter((c) => has(c) && finds(p.query, c.name, c.title, c.description, c.group));
  }, [p.cards, p.query, show]);
  const claudeShown = show === 'all' ? p.claudeOnly.filter((s) => finds(p.query, s.name, s.description)) : [];
  const found = shown.length + claudeShown.length;
  const narrowed = searching || show !== 'all';
  const clear = () => {
    p.onQuery('');
    setShow('all');
    search.current?.focus();
  };
  const ready = p.cards.filter((c) => c.mode === 'always').length;
  const waiting = p.cards.filter((c) => c.mode === 'fits').length;

  return (
    <div className="skills-overview" data-testid="skills-overview">
      <header className="skills-head">
        <div>
          <h1>Skills</h1>
          <p className="page-intro" data-testid="skills-cost">
            A skill teaches your AIs how to do one kind of work well. {ready} {ready === 1 ? 'is' : 'are'} always ready
            and add about {p.listTokens.toLocaleString()} tokens to a new chat. The other {waiting} cost nothing until a
            task asks for one.
          </p>
        </div>
        <div className="skills-head-actions">
          <button type="button" className="ghost" onClick={p.onOpenFolder} data-testid="open-skills-folder">
            <Icon name="folder" size={14} />
            Open folder
          </button>
          <button
            type="button"
            className="secondary"
            aria-expanded={trying}
            onClick={() => setTrying((t) => !t)}
            data-testid="skill-try-toggle"
          >
            <Icon name="play" size={14} />
            Try a request
          </button>
          <button type="button" onClick={p.onNew} data-testid="new-skill">
            <Icon name="plus" size={14} />
            New skill
          </button>
        </div>
      </header>

      {trying && <TryRequest cards={p.cards} onPick={p.onPick} />}

      <div className="skills-tools">
        <label className="search-field">
          <Icon name="search" size={14} />
          <span className="visually-hidden">Search skills</span>
          <input
            ref={search}
            type="search"
            className="text-input"
            placeholder="Search by name or what it does"
            value={p.query}
            onChange={(e) => p.onQuery(e.target.value)}
            data-testid="skills-search"
          />
        </label>
        <div className="segmented" role="group" aria-label="Which skills to show">
          {SHOWS.map((s) => (
            <button key={s.key} type="button" aria-pressed={show === s.key} onClick={() => setShow(s.key)}>
              {s.label}
            </button>
          ))}
        </div>
        <p className="skills-found" role="status" data-testid="skills-found">
          {narrowed && (found === 1 ? '1 skill' : `${found} skills`)}
        </p>
        {narrowed && (
          <button type="button" className="ghost small" onClick={clear} data-testid="skills-clear">
            Show every skill
          </button>
        )}
      </div>

      {GROUPS.map((g) => {
        const list = shown.filter((c) => c.group === g.key);
        if (!list.length) return null;
        return (
          <section key={g.key} className="skills-section" aria-label={g.title}>
            <h2>
              {g.title} <span className="skills-section-note">{g.note}</span>
            </h2>
            <ul className="skill-cards">
              {list.map((c) => (
                <li
                  key={c.name}
                  className={`skill-card ${c.mode === 'off' ? 'off' : ''}`}
                  data-testid={`skill-card-${c.name}`}
                >
                  <button type="button" className="skill-card-open" onClick={() => p.onPick(c)}>
                    <span className="skill-card-title">
                      {c.title}
                      {p.unsaved(c) && <span className="skill-unsaved">Unsaved</span>}
                    </span>
                    <span className="skill-card-does">{c.does || 'No description yet.'}</span>
                    {c.when && <span className="skill-card-when">{c.when}</span>}
                    {usedWords(c) && <span className="skill-card-used">{usedWords(c)}</span>}
                  </button>
                  <div className="skill-card-mode">
                    <ModeSelect skill={c} onMode={(m) => p.onMode(c, m)} />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {shown.length === 0 && claudeShown.length === 0 && (
        <p className="skills-empty muted" data-testid="skills-none">
          {searching ? 'No skill matches that. Try another word, or make one with New skill.' : 'None here yet.'}
        </p>
      )}

      {(show === 'all' && !searching) || claudeShown.length > 0 ? (
        <section className="skills-section" aria-label="Only in Claude chats">
          <div className="skills-section-row">
            <button
              type="button"
              className="skill-group-head"
              aria-expanded={claudeOpen || searching}
              onClick={() => setClaudeOpen((o) => !o)}
              data-testid="claude-only-toggle"
            >
              <Icon name="chevronRight" size={13} className={claudeOpen || searching ? 'skill-group-open' : ''} />
              <span className="skill-group-name">Only in Claude chats</span>
              <span className="count">{claudeShown.length}</span>
            </button>
            <button
              type="button"
              className="ghost small"
              onClick={p.onCheck}
              disabled={p.checking}
              data-testid="skills-check"
            >
              <Icon name="refresh" size={13} />
              {p.checking ? 'Asking' : 'Check now'}
            </button>
          </div>
          <p className="skills-source" data-testid="claude-skills-source">
            {p.claudeSource}
          </p>
          {(claudeOpen || searching) && (
            <ul className="skill-cards" data-testid="claude-skills">
              {claudeShown.map((s) => (
                <li key={s.name} className="skill-card" data-testid={`claude-skill-${s.name}`}>
                  <button type="button" className="skill-card-open" onClick={() => p.onPickClaude(s)}>
                    <span className="skill-card-title">
                      /{s.name}
                      {s.argumentHint && <span className="skill-hint">{s.argumentHint}</span>}
                    </span>
                    <span className="skill-card-does clamp-2">{s.description || 'No description.'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}

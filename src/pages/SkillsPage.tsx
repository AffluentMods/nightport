// Skills (d-skills): the few that are always ready first, each with a switch, then the rest by job. Picking one
// opens it to read or change (components/SkillsPane.tsx).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClaudeSkill, SkillCardUse, SkillMode, SkillPick } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { formatWhen } from '../format';
import {
  Button,
  Card,
  Field,
  Fold,
  Notice,
  Page,
  SearchField,
  Section,
  Switch,
  Tag,
  TextInput,
  type IconName,
} from '../ui';
import { Chips, type ChipItem } from './library/Chips';
import { ModeSelect } from './library/ModeSelect';
import { OpenRow } from './library/OpenRow';
import { bestOf } from './library/match';
import { jobOf, jobsOf, type JobId } from './library/skillJobs';
import './SkillsPage.css';

type JobPick = JobId | 'all' | 'used';

/** The job I looked at and the words I searched for, while the app is open. */
const kept: { job: JobPick | null; query: string } = { job: null, query: '' };

const ICONS: Record<string, IconName> = {
  'prove-it-works': 'check',
  'plan-first': 'pencil',
  'security-check': 'shield',
  'write-tests': 'fit',
  'fix-a-bug': 'terminal',
  'review-my-changes': 'search',
};

const usedWords = (s: SkillCardUse) =>
  s.uses && s.lastUsedAt
    ? `Used ${s.uses === 1 ? 'once' : `${s.uses} times`}, last ${formatWhen(s.lastUsedAt).toLowerCase()}`
    : null;
const textOf = (c: SkillCardUse) => ({ name: `${c.title} ${c.name}`, rest: `${c.description} ${c.group}` });

export interface SkillsPageProps {
  cards: SkillCardUse[];
  /** What only Claude chats have: plugins and commands Claude Code reported. */
  claudeOnly: ClaudeSkill[];
  claudeSource: string;
  checking: boolean;
  listTokens: number;
  /** The skill I come back from: its row gets the keyboard again. */
  from: string | null;
  unsaved(card: SkillCardUse): boolean;
  onPick(card: SkillCardUse): void;
  onPickClaude(skill: ClaudeSkill): void;
  onMode(card: SkillCardUse, mode: SkillMode): void;
  onNew(): void;
  onOpenFolder(): void;
  onCheck(): void;
}

export function SkillsPage(p: SkillsPageProps) {
  const [job, setJobState] = useState(kept.job);
  const [query, setQueryState] = useState(kept.query);
  const setJob = (next: JobPick | null) => setJobState((kept.job = next));
  const setQuery = (next: string) => setQueryState((kept.query = next));
  /** Switched off on this visit: the row stays where it is, so the switch can go back on. */
  const [stays, setStays] = useState<ReadonlySet<string>>(new Set());
  const [turnedOff, setTurnedOff] = useState<SkillCardUse | null>(null);
  const page = useRef<HTMLDivElement>(null);

  const ready = p.cards.filter((c) => c.mode === 'always' || stays.has(c.name));
  const always = p.cards.filter((c) => c.mode === 'always').length;
  const waiting = p.cards.filter((c) => c.mode === 'fits').length;
  const jobs = jobsOf(p.cards);
  const used = p.cards.filter((c) => c.uses > 0);
  const chips: ChipItem<JobPick>[] = [
    ...jobs.map((j) => ({ id: j.id, label: j.title, count: j.count, title: j.note, testId: `skills-job-${j.id}` })),
    ...(used.length ? [{ id: 'used' as const, label: 'Used', count: used.length, testId: 'skills-job-used' }] : []),
    { id: 'all', label: 'All', count: p.cards.length, testId: 'skills-job-all' },
  ];
  const asked = query.trim();
  const shown = useMemo(() => {
    if (asked) return bestOf(p.cards, asked, textOf);
    if (job === 'all') return p.cards;
    if (job === 'used') return p.cards.filter((c) => c.uses > 0);
    return job ? p.cards.filter((c) => jobOf(c) === job) : [];
  }, [p.cards, asked, job]);
  const claudeShown = asked ? bestOf(p.claudeOnly, asked, (s) => ({ name: s.name, rest: s.description })) : [];
  const found = shown.length + claudeShown.length;
  const note = asked ? undefined : jobs.find((j) => j.id === job)?.note;

  const from = useRef(p.from);
  useEffect(() => {
    if (!from.current) return;
    const name = CSS.escape(from.current);
    from.current = null;
    page.current
      ?.querySelector<HTMLElement>(
        `[data-testid="skill-card-${name}"] button, [data-testid="skill-ready-${name}"] button`,
      )
      ?.focus();
  }, []);

  const setReady = (c: SkillCardUse, on: boolean) => {
    p.onMode(c, on ? 'always' : 'fits');
    setStays((s) => new Set(s).add(c.name));
    setTurnedOff(on ? null : c);
  };
  const titleOf = (c: SkillCardUse) => (
    <>
      {c.title}
      {p.unsaved(c) && (
        <Tag tone="warn" className="skl-unsaved">
          Unsaved
        </Tag>
      )}
    </>
  );
  const claudeRows = (list: ClaudeSkill[]) =>
    list.map((s) => (
      <OpenRow
        key={`claude:${s.name}`}
        title={
          <>
            /{s.name}
            {s.argumentHint && <span className="skl-hint"> {s.argumentHint}</span>}
          </>
        }
        sub={<span className="skl-cut">{s.description || 'No description.'}</span>}
        onOpen={() => p.onPickClaude(s)}
        testId={`claude-skill-${s.name}`}
      />
    ));

  return (
    <Page
      title="Skills"
      subtitle="A skill teaches an AI how to do one job well. It picks the right one by itself."
      actions={
        <Button kind="main" icon="plus" onClick={p.onNew} testId="new-skill">
          Make a skill
        </Button>
      }
      testId="skills-pane"
    >
      <div className="skl" ref={page} data-testid="skills-overview">
        <Section title="Always ready" testId="skills-ready">
          {ready.length > 0 ? (
            <Card>
              <ul className="lib-rows">
                {ready.map((c) => (
                  <OpenRow
                    key={c.name}
                    icon={ICONS[c.name] ?? 'sparkle'}
                    title={titleOf(c)}
                    sub={c.does || 'No description yet.'}
                    dim={c.mode !== 'always'}
                    onOpen={() => p.onPick(c)}
                    controls={
                      <Switch
                        checked={c.mode === 'always'}
                        label={`Keep ${c.title} always ready`}
                        onChange={(on) => setReady(c, on)}
                        testId={`skill-switch-${c.name}`}
                      />
                    }
                    testId={`skill-ready-${c.name}`}
                  />
                ))}
              </ul>
            </Card>
          ) : (
            <p className="lib-empty">None. An AI still finds the ones below when a task asks for one.</p>
          )}
          {turnedOff && (
            <Notice
              message={`${turnedOff.title} now waits until a task asks for it.`}
              onUndo={() => setReady(turnedOff, true)}
              onDismiss={() => setTurnedOff(null)}
              className="skl-notice"
              testId="skill-turned-off"
            />
          )}
          <p className="lib-line" data-testid="skills-cost">
            {always === 1 ? 'The one that is always ready adds' : `The ${always} that are always ready add`} about{' '}
            {p.listTokens.toLocaleString('en-US')} tokens to a new chat. The other {waiting} cost nothing until a task
            asks for one.
          </p>
        </Section>

        <Section title="More, by job" testId="skills-more">
          <Chips
            label="Skills by job"
            items={chips}
            value={asked ? null : job}
            onPick={(id) => {
              setQuery('');
              setJob(!asked && id === job ? null : id);
            }}
          />
          <SearchField
            value={query}
            onChange={setQuery}
            label="Search skills"
            placeholder="Search by name or what it does"
            testId="skills-search"
          />
          <p className={asked || note ? 'lib-line' : 'visually-hidden'} role="status" data-testid="skills-found">
            {asked ? (found === 1 ? '1 skill' : `${found} skills`) : (note ?? '')}
          </p>
          {found > 0 && (
            <Card>
              <ul className="lib-rows" aria-label="Skills" data-testid="skills-list">
                {shown.map((c) => (
                  <OpenRow
                    key={c.name}
                    title={titleOf(c)}
                    sub={
                      <>
                        {c.does || 'No description yet.'}
                        {/* When it is used is on the skill itself; that only some projects have it is said here. */}
                        {c.projects && c.when && <span className="skl-used">{c.when}</span>}
                        {usedWords(c) && <span className="skl-used">{usedWords(c)}</span>}
                      </>
                    }
                    dim={c.mode === 'off'}
                    onOpen={() => p.onPick(c)}
                    controls={<ModeSelect skill={c} onMode={(m) => p.onMode(c, m)} />}
                    testId={`skill-card-${c.name}`}
                  />
                ))}
                {claudeRows(claudeShown)}
              </ul>
            </Card>
          )}
          {asked && found === 0 && (
            <div className="skl-none" data-testid="skills-none">
              <p className="lib-empty">No skill matches "{asked}". Try another word, or make one.</p>
              <Button size="sm" onClick={() => setQuery('')} testId="skills-clear">
                Show the jobs again
              </Button>
            </div>
          )}
        </Section>

        <div className="skl-folds">
          <Fold summary="Try a request: see which skill it would use" testId="skill-try-toggle">
            <TryRequest cards={p.cards} onPick={p.onPick} />
          </Fold>
          <Fold summary={`Only in Claude chats (${p.claudeOnly.length})`} testId="claude-only-toggle">
            <p className="lib-line" data-testid="claude-skills-source">
              {p.claudeSource}
            </p>
            <div>
              <Button size="sm" icon="refresh" onClick={p.onCheck} disabled={p.checking} testId="skills-check">
                {p.checking ? 'Asking' : 'Check now'}
              </Button>
            </div>
            {p.claudeOnly.length > 0 && (
              <Card>
                <ul className="lib-rows" data-testid="claude-skills">
                  {claudeRows(p.claudeOnly)}
                </ul>
              </Card>
            )}
          </Fold>
          <div>
            <Button kind="quiet" size="sm" icon="folder" onClick={p.onOpenFolder} testId="open-skills-folder">
              Open the skills folder
            </Button>
          </div>
        </div>
      </div>
    </Page>
  );
}

/** Type a request, see which skill it would set off: the same search every chat uses, so it costs nothing. */
function TryRequest({ cards, onPick }: { cards: SkillCardUse[]; onPick(card: SkillCardUse): void }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<SkillPick | null>(null);
  useEffect(() => {
    const asked = text.trim();
    if (!asked) return;
    let live = true;
    const wait = setTimeout(() => {
      unwrap(api.skills.which({ text: asked })).then(
        (pick) => live && setFound(pick),
        () => undefined,
      );
    }, 200);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [text, cards]);
  const pick = text.trim() ? found : null;
  const named = (name: string) => cards.find((c) => c.name === name);
  const hit = pick?.name ? named(pick.name) : undefined;
  const near = (pick?.near ?? []).flatMap((n) => named(n) ?? []);
  const link = (c: SkillCardUse) => (
    <Button key={c.name} size="sm" onClick={() => onPick(c)}>
      {c.title}
    </Button>
  );
  return (
    <section className="skl-try" aria-label="Try a request" data-testid="skill-try">
      <Field label="What would you ask?" htmlFor="skill-try-text">
        <TextInput
          id="skill-try-text"
          value={text}
          maxLength={2000}
          placeholder="For example: the login page crashes when I press back"
          onChange={(e) => setText(e.target.value)}
          testId="skill-try-text"
        />
      </Field>
      <div className="skl-try-said" role="status" data-testid="skill-try-said">
        {!pick ? (
          <span>See which skill it would set off. Nothing is sent and it costs nothing.</span>
        ) : hit ? (
          <>
            <span>
              {hit.mode === 'off' && !text.trim().startsWith('/')
                ? 'This fits, but it is off, so nothing would run:'
                : 'Your AI would be pointed to:'}
            </span>
            {link(hit)}
            {hit.does && <p className="lib-line">{hit.does}</p>}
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

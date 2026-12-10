// Home: the logo's night harbor, alive, with what I need to start. Every project is a building on
// the waterfront and every chat a block of floors in it; over it sit a greeting, a way to start a
// chat, today's tokens, what's waiting for me, and the chats I was last in.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CityApprovals, CityWork, CityWorkChat, Project, ProviderId } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import NightCity, { type CitySelection, WINDOW_LIGHT } from '../nightcity/NightCity';
import { BrandMark, Icon } from './Icon';
import '../nightcity/nightcity.css';

interface Props {
  projects: Project[];
  /** Where "New chat" starts one: the project I'm in, or null for Chats. */
  newChatProject: Project | null;
  /** Changes when a chat is made, renamed, archived or deleted, so Home looks again. */
  chatsKey: string;
  /** Tokens used today, in and out; null until it's known. */
  todayTokens: number | null;
  busyChatIds: number[];
  waitingChatIds: number[];
  /** null: in Chats, for a chat that isn't about a project. */
  onNewChat(projectId: number | null): void;
  onNewHivemind?(): void;
  onOpenConnectAIs?(): void;
  onAddProject(): void;
  onSearch(): void;
  onOpenChat(id: number): void;
  onOpenNotes(): void;
  onOpenApprovals(): void;
  onError(message: string): void;
}

const MODEL_ORDER: ProviderId[] = ['claude', 'claude-api', 'codex', 'gemini', 'ollama'];
const MODEL_NAMES: Record<ProviderId, string> = {
  claude: 'Claude',
  'claude-api': 'Claude (API)',
  codex: 'Codex',
  gemini: 'Gemini',
  ollama: 'Ollama',
  api: 'Model profiles',
};

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

declare global {
  interface Window {
    /** For the tests: pretend these chats are working or waiting for my OK. */
    __nightcity?: { setLive(busy: number[], waiting: number[]): void };
  }
}

/** "3 days ago". */
function ago(then: number, now = Date.now()): string {
  const s = Math.round((then - now) / 1000);
  if (Math.abs(s) < 45) return 'just now';
  const fmt = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [unit, size] of units) if (Math.abs(s) >= size) return fmt.format(Math.round(s / size), unit);
  return fmt.format(s, 'second');
}

/** "1.2 million". */
function big(n: number): string {
  return new Intl.NumberFormat('en', { notation: 'compact', compactDisplay: 'long', maximumFractionDigits: 1 }).format(
    n,
  );
}

function Light({ provider }: { provider: ProviderId }) {
  return <span className="nc-light" style={{ background: WINDOW_LIGHT[provider] }} aria-hidden="true" />;
}

function greeting(hour: number): string {
  return hour < 5 ? 'Up late' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

const NOTHING_HIDDEN = () => false;

export default function HomePane({
  projects,
  newChatProject,
  chatsKey,
  todayTokens,
  busyChatIds,
  waitingChatIds,
  onNewChat,
  onNewHivemind,
  onOpenConnectAIs,
  onAddProject,
  onSearch,
  onOpenChat,
  onOpenNotes,
  onOpenApprovals,
  onError,
}: Props) {
  const body = useRef<HTMLDivElement>(null);
  const [work, setWork] = useState<CityWork | null>(null);
  const [approvals, setApprovals] = useState<CityApprovals>({ handoffs: 0, permissions: 0, notes: 0 });
  const [selection, setSelection] = useState<CitySelection | null>(null);
  const [hover, setHover] = useState<{ sel: CitySelection; x: number; y: number; flip: boolean } | null>(null);
  const [showKey, setShowKey] = useState(false);
  const reduced = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false, []);

  const load = useCallback(() => {
    const fail = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
    unwrap(api.city.work()).then(setWork).catch(fail);
    unwrap(api.city.approvals()).then(setApprovals).catch(fail);
  }, [onError]);
  // Again whenever my projects change (one added or removed), or my chats do.
  const projectsKey = projects.map((p) => p.id).join(',');
  useEffect(load, [load, projectsKey, chatsKey]);

  // A chat that finishes a turn has grown, and may have asked for something: look again.
  const liveKey = `${busyChatIds.join(',')}|${waitingChatIds.join(',')}`;
  const lastLive = useRef(liveKey);
  useEffect(() => {
    if (lastLive.current === liveKey) return;
    lastLive.current = liveKey;
    const t = window.setTimeout(load, 900);
    return () => window.clearTimeout(t);
  }, [liveKey, load]);

  const chats = useMemo(() => work?.chats ?? [], [work]);
  const byId = useMemo(() => new Map(chats.map((c) => [c.id, c])), [chats]);
  const projectName = useCallback((id: number) => work?.projects.find((p) => p.id === id)?.name ?? 'Project', [work]);
  const [pretend, setPretend] = useState<{ busy: number[]; waiting: number[] } | null>(null);
  useEffect(() => {
    window.__nightcity = { setLive: (b, w) => setPretend({ busy: b, waiting: w }) };
    return () => {
      delete window.__nightcity;
    };
  }, []);
  const busy = useMemo(() => new Set(pretend?.busy ?? busyChatIds), [busyChatIds, pretend]);
  const waiting = useMemo(() => new Set(pretend?.waiting ?? waitingChatIds), [waitingChatIds, pretend]);
  const withChats = new Set(chats.map((c) => c.projectId)).size;
  const working = [...busy].filter((id) => byId.has(id)).length;
  // Everything that wants my OK: chats asking, handoffs to send, notes to approve.
  const asking =
    Math.max([...waiting].filter((id) => byId.has(id)).length, approvals.permissions) +
    approvals.handoffs +
    approvals.notes;
  const recent = useMemo(() => [...chats].sort((a, b) => b.lastAt - a.lastAt).slice(0, 4), [chats]);
  // "New chat" starts in the project I was last in, if I've been anywhere.
  const startIn = projects.find((p) => p.id === recent[0]?.projectId) ?? newChatProject;

  const onKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') setSelection(null);
  };

  return (
    <section className="nc-pane nc-home" data-testid="home" aria-label="Home" onKeyDown={onKey}>
      <div className="nc-body" ref={body}>
        {work && (
          <NightCity
            work={work}
            horizonAt={0.62}
            moonAt={0.56}
            busy={busy}
            waiting={waiting}
            approvals={asking}
            hidden={NOTHING_HIDDEN}
            selection={selection}
            reducedMotion={reduced}
            onSelect={setSelection}
            onHover={(sel, at) =>
              // Near the right edge, the tooltip opens to the left of the cursor.
              setHover(sel && at ? { sel, ...at, flip: at.x > (body.current?.clientWidth ?? 0) - 340 } : null)
            }
            onOpenChat={onOpenChat}
            onOpenApprovals={onOpenApprovals}
          />
        )}

        <div className="nc-hero">
          <BrandMark size={34} />
          {projects.length === 0 ? (
            <>
              <h1>Start a chat, or add a project</h1>
              <p>
                Chat with Claude, Codex, Gemini or your local model right away. To work on code, add a project: a git
                repository on this PC. Everything stays in one local database.
              </p>
              <div className="nc-hero-actions">
                <button type="button" onClick={() => onNewChat(null)} data-testid="home-new-chat">
                  <Icon name="plus" />
                  New chat
                </button>
                {onNewHivemind && (
                  <button
                    type="button"
                    className="nc-hero-quiet"
                    onClick={onNewHivemind}
                    data-testid="home-new-hivemind"
                  >
                    <Icon name="sparkle" />
                    New Hivemind
                  </button>
                )}
                <button type="button" className="nc-hero-quiet" onClick={onAddProject} data-testid="home-add-project">
                  <Icon name="folder" />
                  Add project
                </button>
                {onOpenConnectAIs && (
                  <button type="button" className="nc-hero-quiet" onClick={onOpenConnectAIs}>
                    <Icon name="plug" />
                    Connect AIs
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <h1>{greeting(new Date().getHours())}</h1>
              <p data-testid="home-summary">
                {chats.length === 0 ? (
                  'Every project becomes a building here, and every chat a block of floors in it.'
                ) : (
                  <>
                    {plural(chats.length, 'chat')} in {plural(withChats, 'project')}.
                    {working > 0 && <> {working} working now.</>}
                  </>
                )}
              </p>
              <div className="nc-hero-actions">
                <button type="button" onClick={() => onNewChat(startIn?.id ?? null)} data-testid="home-new-chat">
                  <Icon name="plus" />
                  {startIn ? `New chat in ${startIn.name}` : 'New chat'}
                </button>
                {onNewHivemind && (
                  <button
                    type="button"
                    className="nc-hero-quiet"
                    onClick={onNewHivemind}
                    data-testid="home-new-hivemind"
                  >
                    <Icon name="sparkle" />
                    New Hivemind
                  </button>
                )}
                <button type="button" className="nc-hero-quiet" onClick={onSearch}>
                  <Icon name="search" />
                  Search all chats
                </button>
              </div>
              {todayTokens !== null && (
                <p className="nc-hero-stat" data-testid="home-tokens">
                  <strong>{todayTokens.toLocaleString()}</strong> {todayTokens === 1 ? 'token' : 'tokens'} today
                </p>
              )}
            </>
          )}
        </div>

        <button
          type="button"
          className="nc-key-toggle"
          aria-pressed={showKey}
          onClick={() => setShowKey((s) => !s)}
          data-testid="home-key-toggle"
        >
          <Icon name="info" size={14} />
          How to read this
        </button>

        {recent.length > 0 && (
          <nav className="nc-recent" aria-label="Jump back in">
            <h2>Jump back in</h2>
            <ul>
              {recent.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => onOpenChat(c.id)} data-testid={`home-recent-${c.id}`}>
                    <span className="nc-recent-title">
                      <Light provider={c.provider} />
                      {c.title}
                    </span>
                    <span className="nc-recent-meta">
                      {projectName(c.projectId)} · {ago(c.lastAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}

        {hover && work && <Tooltip hover={hover} work={work} projectName={projectName} />}

        {selection && work && (
          <Card
            sel={selection}
            work={work}
            byId={byId}
            projectName={projectName}
            busy={busy}
            waiting={waiting}
            onChoose={setSelection}
            onOpenChat={onOpenChat}
            onOpenNotes={onOpenNotes}
          />
        )}

        {showKey && <Key onClose={() => setShowKey(false)} />}
      </div>
    </section>
  );
}

function Tooltip({
  hover,
  work,
  projectName,
}: {
  hover: { sel: CitySelection; x: number; y: number; flip: boolean };
  work: CityWork;
  projectName(id: number): string;
}) {
  let title = '';
  let meta = '';
  if (hover.sel.kind === 'chat') {
    const id = hover.sel.id;
    const c = work.chats.find((x) => x.id === id);
    if (!c) return null;
    title = c.title;
    meta = `${MODEL_NAMES[c.provider]} · ${projectName(c.projectId)} · ${plural(c.words, 'word')} · ${ago(c.lastAt)}`;
  } else if (hover.sel.kind === 'project') {
    const pid = hover.sel.projectId;
    title = projectName(pid);
    meta = plural(work.chats.filter((c) => c.projectId === pid).length, 'chat');
  } else {
    title = 'Memory';
    meta = `${plural(work.memory.approved, 'note')} every model can read`;
  }
  return (
    <div
      className="nc-tooltip"
      style={{
        transform: hover.flip
          ? `translate(${hover.x - 14}px, ${hover.y + 16}px) translateX(-100%)`
          : `translate(${hover.x + 14}px, ${hover.y + 16}px)`,
      }}
      role="presentation"
    >
      <strong>{title}</strong>
      <span>{meta}</span>
    </div>
  );
}

function Card({
  sel,
  work,
  byId,
  projectName,
  busy,
  waiting,
  onChoose,
  onOpenChat,
  onOpenNotes,
}: {
  sel: CitySelection;
  work: CityWork;
  byId: Map<number, CityWorkChat>;
  projectName(id: number): string;
  busy: ReadonlySet<number>;
  waiting: ReadonlySet<number>;
  onChoose(sel: CitySelection | null): void;
  onOpenChat(id: number): void;
  onOpenNotes(): void;
}) {
  const close = (
    <button type="button" className="ghost small icon-only" aria-label="Close" onClick={() => onChoose(null)}>
      <Icon name="x" size={13} />
    </button>
  );
  if (sel.kind === 'chat') {
    const c = byId.get(sel.id);
    if (!c) return null;
    const linked = work.links
      .filter((l) => l.from === c.id || l.to === c.id)
      .map((l) => {
        const other = byId.get(l.from === c.id ? l.to : l.from);
        const what = l.kind === 'compare' ? 'Same prompt as' : l.from === c.id ? 'Handed off to' : 'Handed off from';
        return other ? { what, other } : null;
      })
      .filter((x): x is { what: string; other: CityWorkChat } => x !== null);
    return (
      <aside className="nc-card" data-testid="city-card" aria-label={`Chat: ${c.title}`}>
        <div className="nc-card-head">
          <span className="nc-card-kicker">
            <Light provider={c.provider} />
            {MODEL_NAMES[c.provider]}
            {c.model && <span className="nc-card-model">{c.model}</span>}
          </span>
          {close}
        </div>
        <h3>{c.title}</h3>
        <button
          type="button"
          className="nc-card-project"
          onClick={() => onChoose({ kind: 'project', projectId: c.projectId })}
        >
          in {projectName(c.projectId)}
        </button>
        {(busy.has(c.id) || waiting.has(c.id)) && (
          <p className="nc-card-status">
            {busy.has(c.id) && <span className="is-busy">Working now</span>}
            {waiting.has(c.id) && <span className="is-waiting">Waiting for your OK</span>}
          </p>
        )}
        <dl className="nc-card-facts">
          <dt>Said</dt>
          <dd>
            {plural(c.words, 'word')} in {plural(c.messages, 'message')}
          </dd>
          <dt>Started</dt>
          <dd>{ago(c.createdAt)}</dd>
          <dt>Last active</dt>
          <dd>{ago(c.lastAt)}</dd>
          {c.tokens > 0 && (
            <>
              <dt>Tokens</dt>
              <dd>{big(c.tokens)}</dd>
            </>
          )}
          {c.memories > 0 && (
            <>
              <dt>Memory</dt>
              <dd>Taught {plural(c.memories, 'note')} every model can read</dd>
            </>
          )}
        </dl>
        {linked.length > 0 && (
          <ul className="nc-card-links" aria-label="Linked chats">
            {linked.map(({ what, other }) => (
              <li key={`${what}-${other.id}`}>
                <span>{what}</span>
                <button type="button" onClick={() => onChoose({ kind: 'chat', id: other.id })}>
                  <Light provider={other.provider} />
                  {other.title}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="nc-card-actions">
          <button type="button" className="small" onClick={() => onOpenChat(c.id)} data-testid="city-open-chat">
            Open chat
          </button>
        </div>
      </aside>
    );
  }
  if (sel.kind === 'project') {
    const pid = sel.projectId;
    const mine = work.chats.filter((c) => c.projectId === pid).sort((a, b) => b.lastAt - a.lastAt);
    const words = mine.reduce((n, c) => n + c.words, 0);
    const byModel = MODEL_ORDER.map((p) => [p, mine.filter((c) => c.provider === p).length] as const).filter(
      ([, n]) => n,
    );
    return (
      <aside className="nc-card" data-testid="city-card" aria-label={`Project: ${projectName(pid)}`}>
        <div className="nc-card-head">
          <span className="nc-card-kicker">Project</span>
          {close}
        </div>
        <h3>{projectName(pid)}</h3>
        <p className="nc-card-line">
          {plural(mine.length, 'chat')}, {plural(words, 'word')}
          {mine[0] && <>, last active {ago(mine[0].lastAt)}</>}
        </p>
        <p className="nc-card-chips">
          {byModel.map(([p, n]) => (
            <span key={p} className="nc-chip">
              <Light provider={p} />
              {MODEL_NAMES[p]} {n}
            </span>
          ))}
        </p>
        <ul className="nc-card-chats" aria-label="Its chats, most recent first">
          {mine.slice(0, 8).map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onChoose({ kind: 'chat', id: c.id })}>
                <Light provider={c.provider} />
                <span className="nc-card-chat-title">{c.title}</span>
                <span className="nc-card-chat-when">{ago(c.lastAt)}</span>
              </button>
            </li>
          ))}
        </ul>
        {mine.length > 8 && <p className="nc-card-more">and {plural(mine.length - 8, 'more chat')}</p>}
      </aside>
    );
  }
  const m = work.memory;
  const teachers = work.chats.filter((c) => c.memories > 0).length;
  return (
    <aside className="nc-card" data-testid="city-card" aria-label="Memory">
      <div className="nc-card-head">
        <span className="nc-card-kicker">Memory</span>
        {close}
      </div>
      <h3>What every model knows</h3>
      <p className="nc-card-line">
        {plural(m.approved, 'note')} the models can read
        {m.approved === 0
          ? '.'
          : m.global === m.approved
            ? ', all of them in every project.'
            : m.global === 0
              ? ', each in one project.'
              : `: ${m.global.toLocaleString()} in every project, ${(m.approved - m.global).toLocaleString()} in one.`}
      </p>
      {teachers > 0 && <p className="nc-card-line">{plural(teachers, 'chat')} taught them.</p>}
      {m.pending > 0 && (
        <p className="nc-card-status">
          <span className="is-waiting">{plural(m.pending, 'note')} waiting for your OK</span>
        </p>
      )}
      <div className="nc-card-actions">
        <button type="button" className="small" onClick={onOpenNotes}>
          Open notes
        </button>
      </div>
    </aside>
  );
}

function Key({ onClose }: { onClose(): void }) {
  return (
    <aside className="nc-key" aria-label="How to read the city" data-testid="city-key">
      <div className="nc-card-head">
        <h3>How to read the city</h3>
        <button type="button" className="ghost small icon-only" aria-label="Close the key" onClick={onClose}>
          <Icon name="x" size={13} />
        </button>
      </div>
      <dl>
        <dt>A building</dt>
        <dd>One project. Its name is on the water under it.</dd>
        <dt>A block of floors</dt>
        <dd>One chat, the oldest at the bottom. The more was said in it, the more floors it has.</dd>
        <dt>Lit windows</dt>
        <dd>How recently the chat spoke: bright this week, a light or two last month, dark after about two months.</dd>
        <dt>The color of the light</dt>
        <dd className="nc-key-lights">
          {MODEL_ORDER.map((p) => (
            <span key={p}>
              <Light provider={p} />
              {MODEL_NAMES[p]}
            </span>
          ))}
        </dd>
        <dt>Every window lit, shimmering</dt>
        <dd>The model is working there now.</dd>
        <dt>The lighthouse</dt>
        <dd>Its beam points at a chat waiting for your OK, and says how many things are waiting.</dd>
        <dt>Stars</dt>
        <dd>Your memory: one for each note every model can read. Amber ones wait for your OK.</dd>
      </dl>
      <p className="nc-key-hint">
        Click a block for its chat, double-click to open it. Click a building's name for the project. Ctrl+K finds a
        chat or runs a command, Ctrl+N starts a chat, Ctrl+Shift+F searches every chat, Ctrl+B hides the sidebar.
      </p>
    </aside>
  );
}

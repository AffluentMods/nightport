// A project's Overview in project mode: mission control for one game or app. On the left, a live
// view (the connected phone for a mobile app, else the newest picture in its assets) and how far
// it is (its Ship / Store checklist, or what changed and isn't committed yet). On the right, what
// each agent is doing right now, what they changed lately, and what is waiting on me in this
// project, so I don't have to leave it for Needs you.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AndroidStatus,
  Chat,
  Deliverable,
  DiffStat,
  Handoff,
  HuddleSummary,
  Project,
  ProjectAssetEntry,
  RunningTurn,
  SavePoint,
  SkillCardUse,
} from '../../electron/shared/types';
import type { KnowledgeMap } from '../../electron/knowledge/catalog';
import type { ProjectProfileId } from '../../electron/shared/project-profiles';
import type { GameStatus } from '../../electron/shared/game';
import { menuLabelForProject } from '../gameStudio/model';
import type { StudioStatus } from '../gameStudio/types';
import { api, unwrap } from '../api';
import { agentLabel } from '../agentLabel';
import { useProfilesStore } from '../public-ui/profilesStore';
import { useRedactor } from '../recording';
import { Rested } from '../rested';
import { formatWhen } from '../format';
import { activityWords } from '../words';
import { confirmDialog } from './ConfirmDialog';
import { ChatMark } from './ChatMark';
import { Icon } from './Icon';
import { checksWords } from './ChecksPane';
import { huddlesOf } from './project-waiting';
import { shipProgress } from './ShipPane';
import './project-overview.css';

interface Activity {
  busy: boolean;
  waiting: number;
}

interface Change {
  chatId: number;
  provider: string;
  target: string;
  timestamp: number;
}

const POLL_MS = 2500;
/** How often what changes slowly is read again while I look at the page. */
const SLOW_POLL_MS = 30_000;

/** "2:05" for a turn that has run two minutes and five seconds. */
function elapsed(ms: number, now: number): string {
  const s = Math.max(0, Math.floor((now - ms) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "4 minutes ago", from a time in milliseconds. */
const ago = (ms: number) => formatWhen(new Date(ms).toISOString().slice(0, 19)).replace(/^Just/, 'just');

/** At most this many chats on their own copy are asked for their checkpoints, and this many are shown. */
const COPIES_READ = 12;
const POINTS_SHOWN = 4;

/** Idle chats shown before the rest are asked for. The ones at work or waiting always show. */
const IDLE_SHOWN = 5;
/** What an upgrade brings, at most this many lines: the review has all of it. */
const NEWS_SHOWN = 3;

const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** Projects whose offer of a workspace I put away. The button beside "Add agent" stays. */
const NUDGE_OFF_KEY = 'nightport.workspaceOfferOff';
const nudgesOff = (): number[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(NUDGE_OFF_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((id): id is number => typeof id === 'number') : [];
  } catch {
    return [];
  }
};

export function ProjectOverviewPane({
  project,
  profile,
  chats,
  folderNames,
  activity,
  huddles,
  onOpenChat,
  onOpenHuddle,
  onOpenShip,
  game,
  onOpenChecks,
  onOpenAssets,
  onOpenNeeds,
  onOpenSkills,
  onOpenKnowledge,
  onNewChat,
  studioStatus,
  onOpenGameStudio,
  onDismissStudioUpgrade,
  onError,
}: {
  project: Project;
  profile: ProjectProfileId | null;
  chats: Chat[];
  folderNames: string[];
  activity: Record<number, Activity>;
  /** The huddles whose rounds are over and that wait for me, in every project. */
  huddles: HuddleSummary[];
  onOpenChat(chatId: number): void;
  onOpenHuddle(huddle: HuddleSummary): void;
  onOpenShip(): void;
  /** The checks of a game project; null for any other. */
  game: GameStatus | null;
  onOpenChecks(): void;
  onOpenAssets(): void;
  onOpenNeeds(): void;
  onOpenSkills(): void;
  /** The built-in development knowledge; left out on the phone's page. */
  onOpenKnowledge?(): void;
  onNewChat(): void;
  studioStatus?: StudioStatus | null;
  onOpenGameStudio?(): void;
  onDismissStudioUpgrade?(): void;
  onError(message: string): void;
}) {
  const r = useRedactor();
  const [nudgeOff, setNudgeOff] = useState(nudgesOff);
  /** The project whose idle chats all show: another one starts short again. */
  const [allIdleOf, setAllIdleOf] = useState<number | null>(null);
  const { profileById } = useProfilesStore();
  const [now, setNow] = useState(() => Date.now());
  const [turns, setTurns] = useState<RunningTurn[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [assets, setAssets] = useState<ProjectAssetEntry[] | null>(null);
  const [picture, setPicture] = useState<{ url: string; name: string } | null>(null);
  /** undefined: not read yet; null: no Git history to compare with. */
  const [diff, setDiff] = useState<DiffStat | null | undefined>(undefined);
  const [deliverables, setDeliverables] = useState<Deliverable[]>([]);
  const [handoffs, setHandoffs] = useState<Handoff[]>([]);
  const [android, setAndroid] = useState<AndroidStatus | null | 'failed'>(null);
  const [capture, setCapture] = useState<{ url: string; at: number } | null>(null);
  const [capturing, setCapturing] = useState(false);

  const [points, setPoints] = useState<{ chat: Chat; point: SavePoint }[]>([]);
  const [skills, setSkills] = useState<SkillCardUse[]>([]);
  /** What the built-in knowledge has for this project; null until it is read. */
  const [knowledge, setKnowledge] = useState<KnowledgeMap | null>(null);

  const ids = useMemo(() => new Set(chats.map((c) => c.id)), [chats]);
  const names = useMemo(() => [project.name, ...folderNames], [project.name, folderNames]);
  const labelOf = useCallback(
    (c: Chat) =>
      agentLabel(c, names, c.provider === 'api' && c.profileId ? profileById.get(c.profileId)?.name : null).text,
    [names, profileById],
  );

  /** Counts the times a turn here ended: only then can there be new files. */
  const [ended, setEnded] = useState(0);
  const running = useRef<RunningTurn[]>([]);

  // What's live: running turns and the files they changed, read every few seconds while visible.
  useEffect(() => {
    let alive = true;
    // An answer that fails is asked for again at the next tick.
    const live = new Rested(async () => {
      const [t, w] = await Promise.all([unwrap(api.tasks.list()), unwrap(api.graph.watchActivity())]);
      if (!alive) return;
      const mine = t.turns.filter((x) => ids.has(x.chatId));
      const on = (x: RunningTurn) => mine.some((y) => y.chatId === x.chatId && y.startedAt === x.startedAt);
      if (running.current.some((x) => !on(x))) setEnded((n) => n + 1);
      running.current = mine;
      setTurns(mine);
      setChanges(
        w
          .filter((e) => e.kind === 'write' && e.projectId === project.id)
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, 8),
      );
    }, POLL_MS);
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setNow(Date.now());
      live.soon();
    };
    const onVisibility = () => tick();
    tick();
    const t = window.setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      alive = false;
      live.stop();
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [ids, project.id]);

  // Another project: nothing of the last one's stays on screen.
  useEffect(() => {
    setAssets(null);
    setPicture(null);
    setCapture(null);
    setDiff(undefined);
    setKnowledge(null);
    running.current = [];
  }, [project.id]);

  // What changes slowly: assets, uncommitted work, things waiting on me, the phone. Read when the page
  // opens, when I come back to the window, and now and then; and as agents work (below).
  const [again, setAgain] = useState(0);
  const working = turns.length;
  const projectNow = useRef(project.id);
  projectNow.current = project.id;
  useEffect(() => {
    const more = () => {
      if (!document.hidden) setAgain((n) => n + 1);
    };
    const t = window.setInterval(more, SLOW_POLL_MS);
    window.addEventListener('focus', more);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('focus', more);
    };
  }, []);
  // These two go through the project's folder, seconds on a busy PC: one reading of each at a time.
  const folder = useMemo(() => {
    const projectId = project.id;
    const same = () => projectNow.current === projectId;
    return [
      new Rested(
        () =>
          unwrap(api.artworkVault.listProjectAssets({ projectId }))
            .then((list) => same() && setAssets([...list].sort((a, b) => b.mtimeMs - a.mtimeMs)))
            .catch(() => same() && setAssets((cur) => cur ?? [])),
        POLL_MS,
      ),
      new Rested(
        () =>
          unwrap(api.git.projectDiffStat({ projectId }))
            .then((d) => same() && setDiff(d))
            .catch(() => same() && setDiff(null)),
        POLL_MS,
      ),
    ];
  }, [project.id]);
  useEffect(() => () => folder.forEach((f) => f.stop()), [folder]);
  useEffect(() => folder.forEach((f) => f.soon()), [folder, again]);
  // Once an agent finished; what the last one left shows at once.
  useEffect(() => {
    if (!ended) return;
    for (const f of folder)
      if (running.current.length) f.soon();
      else void f.now();
  }, [ended]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let alive = true;
    void unwrap(api.deliverables.list({ projectId: project.id, status: 'pending' }))
      .then((d) => alive && setDeliverables(d))
      .catch(() => alive && setDeliverables([]));
    void unwrap(api.handoffs.list({ status: 'draft' }))
      .then((h) => alive && setHandoffs(h.filter((x) => x.projectId === project.id)))
      .catch(() => alive && setHandoffs([]));
    return () => {
      alive = false;
    };
  }, [project.id, working, again]);
  useEffect(() => {
    let alive = true;
    void unwrap(api.skills.list())
      .then((s) => alive && setSkills(s.cards))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  // Its kinds of work can change in the setup, and Roblox support in Checks: read again with the rest.
  const hasKnowledge = !!onOpenKnowledge;
  useEffect(() => {
    if (!hasKnowledge) return;
    let alive = true;
    void unwrap(api.knowledge.map({ projectId: project.id }))
      .then((m) => alive && setKnowledge(m))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [hasKnowledge, project.id, studioStatus, again]);
  // What the files of chats on their own copy can go back to, one chat after the other.
  const copies = chats.filter((c) => c.worktreePath && c.branch).slice(0, COPIES_READ);
  const copyKey = copies.map((c) => c.id).join(',');
  const [restored, setRestored] = useState(0);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const all: { chat: Chat; point: SavePoint }[] = [];
      for (const chat of copies) {
        const list = await unwrap(api.git.checkpoints({ chatId: chat.id })).catch(() => []);
        if (!alive) return;
        all.push(...list.map((point) => ({ chat, point })));
      }
      setPoints(all.sort((a, b) => b.point.id - a.point.id).slice(0, POINTS_SHOWN));
    })();
    return () => {
      alive = false;
    };
  }, [copyKey, ended, restored]); // eslint-disable-line react-hooks/exhaustive-deps
  const goBack = async (chat: Chat, point: SavePoint) => {
    const ok = await confirmDialog({
      title: 'Put the files back from this checkpoint?',
      body: `The copy "${r.name(labelOf(chat))}" works in goes back to how it was ${ago(point.id)}. How it is now is saved as a checkpoint first.`,
      confirm: 'Put the files back',
    });
    if (!ok) return;
    try {
      await unwrap(api.git.restorePoint({ chatId: chat.id, id: point.id }));
      setRestored((n) => n + 1);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };
  // Asked for here: nothing else has looked for a phone since Nightport started, or since it was unplugged.
  useEffect(() => {
    if (profile !== 'mobile') return;
    let alive = true;
    void unwrap(api.android.refresh())
      .then((s) => alive && setAndroid(s))
      .catch(() => alive && setAndroid('failed'));
    return () => {
      alive = false;
    };
  }, [profile, again]);

  // The newest picture in the project's assets, for the live view when there's no phone.
  const newestImage = assets?.find((a) => a.kind === 'image') ?? null;
  useEffect(() => {
    if (!newestImage) return;
    let alive = true;
    void unwrap(api.artworkVault.projectMedia({ projectId: newestImage.projectId, relPath: newestImage.relPath }))
      .then((url) => alive && url && setPicture({ url, name: newestImage.name }))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [newestImage?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const device = (android && android !== 'failed' && android.devices.find((d) => d.state === 'device')) || null;
  const captureScreen = async () => {
    if (!device) return;
    setCapturing(true);
    try {
      const shot = await unwrap(api.android.screenshot({ serial: device.serial }));
      setCapture({ url: shot.dataUrl, at: Date.now() });
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setCapturing(false);
    }
  };

  const setPaused = (chatId: number, paused: boolean) =>
    void unwrap(api.chats.setPaused({ chatId, paused })).catch((e: unknown) =>
      onError(e instanceof Error ? e.message : String(e)),
    );

  const turnOf = new Map(turns.map((t) => [t.chatId, t]));
  const agents = [...chats].sort((a, b) => {
    const rank = (c: Chat) => (activity[c.id]?.waiting ? 0 : turnOf.has(c.id) || activity[c.id]?.busy ? 1 : 2);
    return rank(a) - rank(b);
  });
  const idle = agents.filter((c) => !activity[c.id]?.waiting && !activity[c.id]?.busy && !turnOf.has(c.id));
  // One more than fits is shown too: a button that brings a single row takes as much room as the row.
  const short = allIdleOf !== project.id && idle.length > IDLE_SHOWN + 1;
  const listed = short ? agents.slice(0, agents.length - idle.length + IDLE_SHOWN) : agents;
  const waitingChats = chats.filter((c) => activity[c.id]?.waiting);
  const ship = profile === 'mobile' || profile === 'game' ? shipProgress(project.id, profile) : null;
  const chatById = new Map(chats.map((c) => [c.id, c]));
  const talkedOut = huddlesOf(huddles, chats);
  const approvals = waitingChats.length + deliverables.length + handoffs.length + talkedOut.length;
  const here = skills.filter((x) => !x.projects || x.projects.includes(project.id));
  const always = here.filter((x) => x.mode === 'always');
  const fits = here.filter((x) => x.mode === 'fits').length;
  const recentAssets = (assets ?? []).slice(0, 4);
  const ownKnowledge = knowledge?.workspaces.filter((w) => w.own) ?? [];
  const ownGuides = ownKnowledge.reduce((n, w) => n + w.entries, 0);
  /** What the page offers about the workspace. While it does, the header doesn't say it a second time. */
  const offer = !onOpenGameStudio
    ? null
    : studioStatus?.state === 'upgrade'
      ? 'upgrade'
      : (studioStatus?.version ?? null) === null && !nudgeOff.includes(project.id)
        ? 'setup'
        : null;
  const news = studioStatus?.news ?? [];
  const setup = menuLabelForProject(studioStatus);
  const putOff = () => {
    const off = [...nudgeOff, project.id];
    setNudgeOff(off);
    localStorage.setItem(NUDGE_OFF_KEY, JSON.stringify(off));
  };

  return (
    <section className="ov-pane" data-testid="project-overview" aria-label={`${r.name(project.name)} overview`}>
      <header className="ov-head">
        <div>
          <h1>{r.name(project.name)}</h1>
          <p className="ov-lead">
            {turns.length > 0
              ? `${turns.length} ${turns.length === 1 ? 'agent is' : 'agents are'} working now`
              : chats.length > 0
                ? 'Every agent is idle'
                : 'No agents yet'}
            .
          </p>
        </div>
        <div className="ov-head-actions">
          {onOpenGameStudio && !offer && (
            <button
              type="button"
              className="secondary small"
              onClick={onOpenGameStudio}
              title={setup.hint}
              data-testid="ov-game-studio"
            >
              <Icon name="sparkle" size={14} />
              {setup.label}
            </button>
          )}
          <button type="button" className="small" onClick={onNewChat} data-testid="ov-new-agent">
            <Icon name="plus" size={14} />
            Add agent
          </button>
        </div>
      </header>

      {offer === 'upgrade' && (
        <section
          className="ov-offer is-upgrade"
          aria-labelledby="ov-offer-title"
          data-testid="ov-studio-upgrade-banner"
        >
          <div className="ov-offer-main">
            <h2 id="ov-offer-title">Workspace upgrade available</h2>
            {news.length > 0 && (
              <ul className="ov-offer-news">
                {news.slice(0, NEWS_SHOWN).map((line) => (
                  <li key={line}>{line}</li>
                ))}
                {news.length > NEWS_SHOWN && <li>{news.length - NEWS_SHOWN} more in the review</li>}
              </ul>
            )}
            <p>You see every change first and pick the ones you want.</p>
          </div>
          <div className="ov-offer-actions">
            {onDismissStudioUpgrade && (
              <button
                type="button"
                className="ghost small"
                onClick={onDismissStudioUpgrade}
                data-testid="ov-studio-upgrade-later"
              >
                Later
              </button>
            )}
            <button
              type="button"
              className="secondary small"
              onClick={onOpenGameStudio}
              data-testid="ov-studio-upgrade-review"
            >
              Review upgrade
            </button>
          </div>
        </section>
      )}

      {offer === 'setup' && (
        <section className="ov-offer" aria-labelledby="ov-offer-title" data-testid="ov-workspace-setup-nudge">
          <div className="ov-offer-main">
            <h2 id="ov-offer-title">Set up a workspace for {r.name(project.name)}</h2>
            <p>
              Nightport looks at what kind of work this is and suggests chats with the right jobs and knowledge. You see
              every change first and pick the ones you want.
            </p>
          </div>
          <div className="ov-offer-actions">
            <button type="button" className="ghost small" onClick={putOff} data-testid="ov-workspace-setup-later">
              Not now
            </button>
            <button
              type="button"
              className="secondary small"
              onClick={onOpenGameStudio}
              data-testid="ov-workspace-setup"
            >
              Set up workspace
            </button>
          </div>
        </section>
      )}

      <div className="ov-strip">
        <button type="button" className="ov-stat" onClick={onOpenNeeds} data-testid="ov-needs">
          <span className="ov-stat-name">Needs you</span>
          <span className={`ov-stat-words${approvals ? ' is-waiting' : ''}`}>
            {approvals === 0
              ? 'Nothing is waiting here'
              : `${approvals} ${approvals === 1 ? 'thing is' : 'things are'} waiting`}
          </span>
          <Icon name="chevronRight" size={16} />
        </button>
        <div className="ov-stat">
          <span className="ov-stat-name">Not committed yet</span>
          <span className="ov-stat-words" data-testid="ov-diff">
            {diff && diff.files > 0
              ? `${diff.files} ${diff.files === 1 ? 'file' : 'files'} changed, +${diff.added} -${diff.removed} lines`
              : diff === undefined
                ? 'Checking what changed...'
                : diff === null
                  ? 'No Git history here yet'
                  : 'Nothing changed since the last commit'}
          </span>
        </div>
        {game?.info && (
          <button type="button" className="ov-stat" onClick={onOpenChecks} data-testid="ov-checks">
            <span className="ov-stat-name">Game checks</span>
            <span className={`ov-stat-words${checksWords(game).tone === 'bad' ? ' is-waiting' : ''}`}>
              {checksWords(game).text}
            </span>
            <Icon name="chevronRight" size={16} />
          </button>
        )}
        {ship && (
          <button type="button" className="ov-stat" onClick={onOpenShip} data-testid="ov-progress">
            <span className="ov-stat-name">{profile === 'game' ? 'Ship to Steam' : 'Ship to the stores'}</span>
            <span className="ov-stat-words" data-testid="ov-ship-count">
              {ship.done} of {ship.total} done{ship.next ? `. Next: ${ship.next}` : '. Ready to ship'}
            </span>
            <Icon name="chevronRight" size={16} />
          </button>
        )}
      </div>

      <div className="ov-grid">
        <div className="ov-col">
          {/* What waits for me comes before what runs by itself. */}
          {approvals > 0 && (
            <section className="ov-card" data-testid="ov-approvals">
              <div className="ov-card-head">
                <h2>Waiting for you</h2>
              </div>
              <ul className="ov-rows">
                {waitingChats.map((c) => (
                  <li key={`w${c.id}`} className="ov-row">
                    <span className="ov-row-main">
                      <span className="ov-row-title">{r.name(labelOf(c))}</span>
                      <span className="ov-row-sub is-waiting">Waiting for your OK on a tool</span>
                    </span>
                    <button type="button" className="secondary small" onClick={() => onOpenChat(c.id)}>
                      Open chat
                    </button>
                  </li>
                ))}
                {deliverables.map((d) => (
                  <li key={`d${d.id}`} className="ov-row">
                    <span className="ov-row-main">
                      <span className="ov-row-title">{r.text(d.title)}</span>
                      <span className="ov-row-sub">Handed in for review by {r.name(d.chatTitle)}</span>
                    </span>
                    <button type="button" className="secondary small" onClick={onOpenNeeds}>
                      Review
                    </button>
                  </li>
                ))}
                {handoffs.map((h) => (
                  <li key={`h${h.id}`} className="ov-row">
                    <span className="ov-row-main">
                      <span className="ov-row-title">{r.text(h.summary)}</span>
                      <span className="ov-row-sub">A handoff from {r.name(h.chatTitle)}</span>
                    </span>
                    <button type="button" className="secondary small" onClick={onOpenNeeds}>
                      Review
                    </button>
                  </li>
                ))}
                {talkedOut.map((h) => (
                  <li key={`t${h.id}`} className="ov-row" data-testid={`ov-huddle-${h.id}`}>
                    <span className="ov-row-main">
                      <span className="ov-row-title">{r.text(h.topic)}</span>
                      <span className="ov-row-sub is-waiting">A huddle is done talking and waits for you</span>
                    </span>
                    <button type="button" className="secondary small" onClick={() => onOpenHuddle(h)}>
                      Open huddle
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="ov-card" data-testid="ov-agents">
            <div className="ov-card-head">
              <h2>Agents right now</h2>
            </div>
            {agents.length === 0 ? (
              <p className="ov-empty">No agents in this project yet. Add agent starts one.</p>
            ) : (
              <ul className="ov-rows">
                {listed.map((c) => {
                  const t = turnOf.get(c.id);
                  const waiting = activity[c.id]?.waiting;
                  const state = c.pausedAt ? 'Paused' : waiting ? 'Needs you' : t ? activityWords(t.activity) : 'Idle';
                  return (
                    <li key={c.id} className="ov-row" data-testid={`ov-agent-${c.id}`}>
                      <ChatMark chat={c} />
                      <span className="ov-row-main">
                        <span className="ov-row-title">{r.name(labelOf(c))}</span>
                        <span className={`ov-row-sub ${waiting ? 'is-waiting' : t ? 'is-working' : ''}`}>
                          {state}
                          {t && !waiting ? ` · ${elapsed(t.startedAt, now)}` : ''}
                        </span>
                      </span>
                      {t && !c.pausedAt && (
                        <button type="button" className="ghost small" onClick={() => setPaused(c.id, true)}>
                          Pause
                        </button>
                      )}
                      {c.pausedAt && (
                        <button type="button" className="ghost small" onClick={() => setPaused(c.id, false)}>
                          Resume
                        </button>
                      )}
                      <button type="button" className="ghost small" onClick={() => onOpenChat(c.id)}>
                        Open chat
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {short && (
              <button
                type="button"
                className="ghost small ov-more"
                onClick={() => setAllIdleOf(project.id)}
                data-testid="ov-agents-more"
              >
                Show {agents.length - listed.length} more idle agents
              </button>
            )}
          </section>

          <section className="ov-card" data-testid="ov-changes">
            <div className="ov-card-head">
              <h2>Recent changes</h2>
            </div>
            {changes.length === 0 && recentAssets.length === 0 ? (
              <p className="ov-empty">No changes yet this session. Files your agents write show here as they happen.</p>
            ) : (
              <>
                {changes.length > 0 && (
                  <ul className="ov-rows ov-changes">
                    {changes.map((e) => {
                      const c = chatById.get(e.chatId);
                      return (
                        <li key={`${e.chatId}-${e.timestamp}-${e.target}`} className="ov-row">
                          <Icon name="pencil" size={13} />
                          <span className="ov-row-main">
                            <span className="ov-row-title mono" title={r.text(e.target)}>
                              {r.text(base(e.target))}
                            </span>
                            <span className="ov-row-sub">
                              {c ? r.name(labelOf(c)) : e.provider}, {ago(e.timestamp)}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {recentAssets.length > 0 && (
                  <p className="ov-sub ov-assets-line" data-testid="ov-recent-assets">
                    Newest assets:{' '}
                    {recentAssets.map((a, i) => (
                      <span key={a.id}>
                        {i > 0 ? ', ' : ''}
                        {r.name(a.name)}
                      </span>
                    ))}
                  </p>
                )}
              </>
            )}
          </section>
        </div>

        <div className="ov-col">
          {/* Its room is kept while a picture may still come; with none to show it takes only its line. */}
          <section
            className={`ov-card ov-live${profile !== 'mobile' && assets !== null && !newestImage ? ' is-empty' : ''}`}
            data-testid="ov-live"
          >
            <div className="ov-card-head">
              <h2>{profile === 'mobile' ? 'Live device' : 'Latest picture'}</h2>
              {profile === 'mobile' && device && (
                <button
                  type="button"
                  className="secondary small"
                  disabled={capturing}
                  onClick={() => void captureScreen()}
                  data-testid="ov-capture"
                >
                  <Icon name="image" size={13} />
                  {capturing ? 'Capturing...' : 'Capture screen'}
                </button>
              )}
              {profile !== 'mobile' && (
                <button type="button" className="ghost small" onClick={onOpenAssets} data-testid="ov-open-assets">
                  Open Assets
                </button>
              )}
            </div>
            {profile === 'mobile' ? (
              capture ? (
                <figure className="ov-frame ov-frame-phone">
                  <img src={capture.url} alt={`The screen of ${device?.model ?? 'the device'}`} />
                  <figcaption>
                    {r.text(device?.model ?? device?.serial ?? 'Device')}, captured {ago(capture.at)}
                  </figcaption>
                </figure>
              ) : (
                <p className="ov-empty" data-testid="ov-device-state">
                  {android === null
                    ? 'Checking for a phone or emulator...'
                    : android === 'failed'
                      ? "Couldn't check for a phone or emulator. It is tried again in a moment."
                      : device
                        ? `${r.text(device.model ?? device.serial)} is connected${device.isEmulator ? ' (emulator)' : ''}. Capture its screen to see where the app is.`
                        : android.adbFound
                          ? "No phone or emulator is connected. Start one from a chat's Device panel."
                          : 'Android tools were not found on this PC, so there is no live device view.'}
                </p>
              )
            ) : picture ? (
              <figure className="ov-frame">
                <img src={picture.url} alt={r.name(picture.name)} />
                <figcaption>{r.name(picture.name)}</figcaption>
              </figure>
            ) : (
              <p className="ov-empty" data-testid="ov-no-picture">
                {assets === null
                  ? 'Looking for pictures...'
                  : "Nothing to show yet. Pictures saved in the project's assets folder show here."}
              </p>
            )}
          </section>

          <section className="ov-card" data-testid="ov-skills">
            <div className="ov-card-head">
              <h2>Skills</h2>
              <button type="button" className="ghost small" onClick={onOpenSkills}>
                Manage skills
              </button>
            </div>
            <p className="ov-sub">
              {always.length > 0
                ? `Always ready in new chats here${fits > 0 ? `. ${fits} more ${fits === 1 ? 'is' : 'are'} read when what you ask fits` : ''}.`
                : fits > 0
                  ? `${fits} ${fits === 1 ? 'skill is' : 'skills are'} read when what you ask fits.`
                  : 'No skill is on.'}
            </p>
            {always.length > 0 && (
              <ul className="ov-tags">
                {always.map((x) => (
                  <li key={x.name} title={x.does || x.description}>
                    {x.title}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {onOpenKnowledge && knowledge && knowledge.entries > 0 && (
            <section className="ov-card" data-testid="ov-knowledge">
              <div className="ov-card-head">
                <h2>Knowledge</h2>
                <button type="button" className="ghost small" onClick={onOpenKnowledge} data-testid="ov-open-knowledge">
                  Open Knowledge
                </button>
              </div>
              <p className="ov-sub">
                {ownGuides > 0
                  ? `${ownGuides} built-in ${ownGuides === 1 ? 'guide fits' : 'guides fit'} this kind of project.`
                  : `${knowledge.entries} built-in guides on building software.`}
              </p>
              {ownKnowledge.length > 0 && (
                <ul className="ov-tags">
                  {ownKnowledge.map((w) => (
                    <li key={w.id}>{w.title}</li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {points.length > 0 && (
            <section className="ov-card" data-testid="ov-checkpoints">
              <div className="ov-card-head">
                <h2>Checkpoints</h2>
              </div>
              <ul className="ov-rows">
                {points.map(({ chat, point }) => (
                  <li key={`${chat.id}-${point.id}`} className="ov-row">
                    <span className="ov-row-main">
                      <span className="ov-row-title">{r.text(point.label)}</span>
                      <span className="ov-row-sub">
                        {r.name(labelOf(chat))}, {ago(point.id)}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="secondary small"
                      disabled={activity[chat.id]?.busy}
                      title={activity[chat.id]?.busy ? 'Wait for the chat to finish' : undefined}
                      onClick={() => void goBack(chat, point)}
                    >
                      Put back
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </section>
  );
}

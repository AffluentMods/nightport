// Home: calm overview of what is running, what needs you, one place to start a chat, and the
// chats you were last in. Restrained and flat, using only the app's own tokens from src/styles.css.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  AppInfo,
  UsageSummary,
  CityApprovals,
  CityWork,
  CityWorkChat,
  Deliverable,
  Handoff,
  HuddleSummary,
  NoteItem,
  PendingCards,
  Project,
  ProviderId,
} from '../../electron/shared/types';
import { RELEASE_NOTES, whatsNewAfterUpdate } from '../../electron/shared/release-notes';
import { api, unwrap } from '../api';
import { atMostEvery } from '../atMostEvery';
import { appendToDraft, chatDraftKey, useDraft } from './useDraft';
import { isRemote } from '../remote/bridge';
import { useRedactor } from '../recording';
import { useProfilesStore } from '../public-ui/profilesStore';
import { getStartedDone, markGetStartedDone } from './GetStartedPane';
import { HomeSide } from './HomeSide';
import { Icon } from './Icon';
import { WhatsNewCard, WhatsNewDialog } from './WhatsNewDialog';
import './home.css';

interface Props {
  projects: Project[];
  /** Where "Start chat" opens one: the project you are in, or null for Chats. */
  newChatProject: Project | null;
  /** Changes when a chat is made, renamed, archived or deleted, so Home reloads. */
  chatsKey: string;
  /** Tokens used today, in and out; null until known. */
  todayTokens: number | null;
  /** The plan's windows for Usage and limits (the open chat's account), or null. */
  usage?: UsageSummary | null;
  onOpenUsage?(): void;
  busyChatIds: number[];
  waitingChatIds: number[];
  onNewHivemind?(): void;
  onOpenConnectAIs?(): void;
  /** Opens Get Started; Home offers it on a first launch, before any chat. */
  onOpenGetStarted?(): void;
  onAddProject(): void;
  onSearch(): void;
  onOpenChat(id: number): void;
  onOpenNotes(): void;
  onOpenApprovals(): void;
  /** The huddles waiting for me, and the way into one. */
  huddles: readonly HuddleSummary[];
  onOpenHuddle(h: HuddleSummary): void;
  onError(message: string): void;
}

const MODEL_NAMES: Record<ProviderId, string> = {
  claude: 'Claude',
  'claude-api': 'Claude (API)',
  codex: 'Codex',
  gemini: 'Gemini',
  ollama: 'Ollama',
  api: 'Model profile',
};

const DELIVERABLE_LABELS: Record<Deliverable['kind'], string> = {
  design_doc: 'Design doc',
  build: 'Build',
  asset: 'Asset',
};

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

declare global {
  interface Window {
    /** For the tests: pretend these chats are working or waiting for your OK. */
    __nightcity?: { setLive(busy: number[], waiting: number[]): void };
  }
}

export function homeGreeting(hour: number): string {
  return hour < 5 ? 'Up late' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

/** "20 minutes ago", "yesterday", "2 days ago". */
export function homeAgo(then: number, now = Date.now()): string {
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

/** "waiting 12 minutes", "waiting 1 hour", "waiting just now". */
export function homeWaitingFor(then: number | null, now = Date.now()): string {
  if (then === null || !Number.isFinite(then)) return 'waiting';
  const secs = Math.max(0, Math.round((now - then) / 1000));
  if (secs < 45) return 'waiting just now';
  if (secs < 3600) {
    const m = Math.max(1, Math.round(secs / 60));
    return `waiting ${m} ${m === 1 ? 'minute' : 'minutes'}`;
  }
  if (secs < 86_400) {
    const h = Math.round(secs / 3600);
    return `waiting ${h} ${h === 1 ? 'hour' : 'hours'}`;
  }
  const d = Math.round(secs / 86_400);
  return `waiting ${d} ${d === 1 ? 'day' : 'days'}`;
}

function parseTimestamp(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const t = Date.parse(normalized);
  return Number.isFinite(t) ? t : null;
}

export interface HomeSummaryParts {
  needLink: string | null;
  tail: string;
}

/** One calm status sentence for the top of Home. */
export function homeSummaryParts(input: {
  asking: number;
  working: number;
  chatCount: number;
  projectCount: number;
}): HomeSummaryParts {
  const { asking, working, chatCount, projectCount } = input;
  if (asking > 0) {
    const needLink = `${plural(asking, 'thing')} ${asking === 1 ? 'needs' : 'need'} you.`;
    if (working > 0) {
      return {
        needLink,
        tail: `${plural(working, 'chat')} ${working === 1 ? 'is' : 'are'} working, the rest are idle.`,
      };
    }
    return {
      needLink,
      tail: chatCount > 0 ? 'All other chats are idle.' : 'Open Needs you to answer.',
    };
  }
  if (working > 0) {
    return {
      needLink: null,
      tail: `${plural(working, 'chat')} ${working === 1 ? 'is' : 'are'} working. Nothing needs you right now.`,
    };
  }
  if (chatCount > 0) {
    const scope =
      projectCount > 0
        ? `${plural(chatCount, 'chat')} in ${plural(projectCount, 'project')}, all idle.`
        : `${plural(chatCount, 'chat')}, all idle.`;
    return { needLink: null, tail: `All caught up. ${scope}` };
  }
  return {
    needLink: null,
    tail: 'Start a chat below, or add a project folder on this PC.',
  };
}

export interface HomeNeedItem {
  key: string;
  /** Whose dot it shows; a huddle is several models'. */
  provider: ProviderId | 'huddle';
  title: string;
  detail: string;
  sinceMs: number | null;
  target:
    | { kind: 'chat'; chatId: number }
    | { kind: 'approvals' }
    | { kind: 'notes' }
    | { kind: 'huddle'; huddle: HuddleSummary };
}

export function buildHomeNeeds(input: {
  cards: readonly PendingCards[];
  deliverables: readonly Deliverable[];
  handoffs: readonly Handoff[];
  notes: readonly NoteItem[];
  /** Huddles waiting for me: their rounds are over. */
  huddles?: readonly HuddleSummary[];
  waitingChatIds: ReadonlySet<number>;
  chatsById: ReadonlyMap<number, CityWorkChat>;
  projectName(id: number): string;
  maxItems?: number;
}): { items: HomeNeedItem[]; total: number; notes: number } {
  const items: HomeNeedItem[] = [];
  const cardChatIds = new Set<number>();

  for (const group of input.cards) {
    cardChatIds.add(group.chatId);
    for (const req of group.pending) {
      const toolLabel = req.tool === 'Bash' ? 'run a command' : `use ${req.tool}`;
      const cmd =
        req.input && typeof req.input === 'object' && typeof (req.input as { command?: unknown }).command === 'string'
          ? (req.input as { command: string }).command.trim().slice(0, 80)
          : '';
      const detailText = req.title || req.description || cmd || req.tool;
      items.push({
        key: `perm-${group.chatId}-${req.requestId}`,
        provider: group.provider,
        title: `${group.chatTitle} wants to ${toolLabel}`,
        detail: `${detailText}, in ${group.projectName}`,
        sinceMs: input.chatsById.get(group.chatId)?.lastAt ?? null,
        target: { kind: 'chat', chatId: group.chatId },
      });
    }
  }

  for (const chatId of input.waitingChatIds) {
    if (cardChatIds.has(chatId)) continue;
    const c = input.chatsById.get(chatId);
    if (!c) continue;
    items.push({
      key: `wait-${c.id}`,
      provider: c.provider,
      title: `${c.title} is waiting for your OK`,
      detail: `in ${input.projectName(c.projectId)}`,
      sinceMs: c.lastAt,
      target: { kind: 'chat', chatId: c.id },
    });
  }

  for (const h of input.huddles ?? []) {
    items.push({
      key: `huddle-${h.id}`,
      provider: 'huddle',
      title: 'A huddle is done talking',
      detail: `${h.topic.replace(/\s+/g, ' ').trim().slice(0, 80)}. End it for the write-up, or keep talking`,
      sinceMs: null,
      target: { kind: 'huddle', huddle: h },
    });
  }

  for (const h of input.handoffs) {
    if (h.status !== 'draft') continue;
    items.push({
      key: `handoff-${h.id}`,
      provider: h.proposer,
      title: `${h.chatTitle} asks for a stronger model`,
      detail: `${h.summary}, in ${input.projectName(h.projectId)}`,
      sinceMs: parseTimestamp(h.createdAt),
      target: { kind: 'approvals' },
    });
  }

  for (const d of input.deliverables) {
    if (d.status !== 'pending') continue;
    items.push({
      key: `deliv-${d.id}`,
      provider: d.provider,
      title: `${DELIVERABLE_LABELS[d.kind]} to review: ${d.title}`,
      detail: `${d.summary || d.chatTitle}, in ${d.projectName}`,
      sinceMs: parseTimestamp(d.updatedAt) ?? parseTimestamp(d.createdAt),
      target: { kind: 'approvals' },
    });
  }

  for (const n of input.notes) {
    if (n.status !== 'pending') continue;
    const quote = n.text.length > 80 ? `${n.text.slice(0, 77)}...` : n.text;
    items.push({
      key: `note-${n.id}`,
      provider: 'claude',
      title: 'A note to approve',
      detail: n.projectName ? `"${quote}", in ${n.projectName}` : `"${quote}"`,
      sinceMs: parseTimestamp(n.createdAt),
      target: { kind: 'notes' },
    });
  }

  const max = input.maxItems ?? 4;
  return {
    items: items.slice(0, max),
    total: items.length,
    notes: items.filter((i) => i.target.kind === 'notes').length,
  };
}

function dotClass(provider: ProviderId | 'huddle'): string {
  return `hm-dot ${provider}`;
}

export default function HomePane({
  projects,
  newChatProject,
  chatsKey,
  todayTokens,
  usage,
  onOpenUsage,
  busyChatIds,
  waitingChatIds,
  onAddProject,
  onOpenChat,
  onOpenNotes,
  onOpenApprovals,
  huddles,
  onOpenHuddle,
  onOpenGetStarted,
  onError,
}: Props) {
  const promptId = useId();
  const store = useProfilesStore();
  const r = useRedactor();
  const [work, setWork] = useState<CityWork | null>(null);
  const [approvals, setApprovals] = useState<CityApprovals>({ handoffs: 0, permissions: 0, notes: 0 });
  const [cards, setCards] = useState<PendingCards[]>([]);
  const [deliverables, setDeliverables] = useState<Deliverable[]>([]);
  const [handoffs, setHandoffs] = useState<Handoff[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  // What I typed here and didn't send is still here when I come back (useDraft.ts).
  const [prompt, setPrompt] = useDraft('nightport:draft:home');
  const [getStartedHidden, setGetStartedHidden] = useState(getStartedDone);
  const [starting, setStarting] = useState(false);
  const [pickedProject, setPickedProject] = useState<string | null>(null);
  const [pickedModel, setPickedModel] = useState<string>('');
  const [pretend, setPretend] = useState<{ busy: number[]; waiting: number[] } | null>(null);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [whatsNewDismissed, setWhatsNewDismissed] = useState(false);
  const [whatsNewDialogOpen, setWhatsNewDialogOpen] = useState(false);

  useEffect(() => {
    if (isRemote) return;
    let alive = true;
    void unwrap(api.app.info())
      .then((info) => {
        if (alive) setAppInfo(info);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const whatsNewEntry = useMemo(
    () => (whatsNewDismissed ? null : whatsNewAfterUpdate(appInfo?.lastSeenVersion, appInfo?.version, RELEASE_NOTES)),
    [appInfo?.lastSeenVersion, appInfo?.version, whatsNewDismissed],
  );

  const dismissWhatsNew = useCallback(() => {
    setWhatsNewDismissed(true);
    void unwrap(api.app.markVersionSeen()).catch(() => undefined);
  }, []);

  useEffect(() => {
    window.__nightcity = { setLive: (b, w) => setPretend({ busy: b, waiting: w }) };
    return () => {
      delete window.__nightcity;
    };
  }, []);

  const load = useCallback(() => {
    const fail = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
    unwrap(api.city.work()).then(setWork).catch(fail);
    unwrap(api.city.approvals()).then(setApprovals).catch(fail);
    unwrap(api.deliverables.pendingCards())
      .then(setCards)
      .catch(() => undefined);
    unwrap(api.deliverables.list({ status: 'pending' }))
      .then(setDeliverables)
      .catch(() => undefined);
    unwrap(api.handoffs.list({ status: 'draft' }))
      .then(setHandoffs)
      .catch(() => undefined);
    unwrap(api.notes.list({ status: 'pending' }))
      .then(setNotes)
      .catch(() => undefined);
  }, [onError]);

  const loads = useMemo(() => atMostEvery(2000, load), [load]);
  useEffect(() => loads.stop, [loads]);

  const projectsKey = projects.map((p) => p.id).join(',');
  useEffect(() => loads.ask(), [loads, projectsKey, chatsKey]);

  useEffect(() => {
    return api.chats.onEvent(({ event }) => {
      if (
        event.kind === 'permission' ||
        event.kind === 'permission-resolved' ||
        event.kind === 'deliverables' ||
        event.kind === 'busy'
      ) {
        loads.ask();
      }
    });
  }, [loads]);

  const liveKey = `${busyChatIds.join(',')}|${waitingChatIds.join(',')}`;
  const lastLive = useRef(liveKey);
  useEffect(() => {
    if (lastLive.current === liveKey) return;
    lastLive.current = liveKey;
    const t = window.setTimeout(loads.ask, 900);
    return () => window.clearTimeout(t);
  }, [liveKey, loads]);

  const chats = useMemo(() => work?.chats ?? [], [work]);
  const byId = useMemo(() => new Map(chats.map((c) => [c.id, c])), [chats]);
  const projectName = useCallback(
    (id: number) =>
      work?.projects.find((p) => p.id === id)?.name ?? projects.find((p) => p.id === id)?.name ?? 'Project',
    [work, projects],
  );

  const busy = useMemo(() => new Set(pretend?.busy ?? busyChatIds), [busyChatIds, pretend]);
  const waiting = useMemo(() => new Set(pretend?.waiting ?? waitingChatIds), [waitingChatIds, pretend]);
  const withChats = useMemo(() => new Set(chats.map((c) => c.projectId)).size, [chats]);
  const working = useMemo(() => [...busy].filter((id) => byId.has(id)).length, [busy, byId]);
  const recent = useMemo(() => [...chats].sort((a, b) => b.lastAt - a.lastAt).slice(0, 6), [chats]);

  const needs = useMemo(
    () =>
      buildHomeNeeds({
        cards,
        deliverables,
        handoffs,
        notes,
        waitingChatIds: waiting,
        chatsById: byId,
        projectName,
        maxItems: 4,
      }),
    [cards, deliverables, handoffs, notes, huddles, waiting, byId, projectName],
  );

  // What waits on me in Needs you, the same count as its sidebar badge: notes to approve are
  // listed below too, but they are answered in Notes, so they aren't part of this number.
  const asking = Math.max(
    needs.total - needs.notes,
    Math.max([...waiting].filter((id) => byId.has(id)).length, approvals.permissions) +
      approvals.handoffs +
      huddles.length,
  );

  const defaultProject = projects.find((p) => p.id === recent[0]?.projectId) ?? newChatProject ?? projects[0] ?? null;
  const activeProjectValue =
    pickedProject !== null && (pickedProject === '' || projects.some((p) => String(p.id) === pickedProject))
      ? pickedProject
      : defaultProject
        ? String(defaultProject.id)
        : '';
  const activeProjectId = activeProjectValue ? Number(activeProjectValue) : null;

  const modelOptions = useMemo(() => {
    const builtIn: { value: string; label: string; provider: ProviderId }[] = [
      { value: 'claude', label: 'Claude', provider: 'claude' },
      { value: 'codex', label: 'Codex', provider: 'codex' },
      { value: 'gemini', label: 'Gemini', provider: 'gemini' },
      { value: 'ollama', label: 'Ollama', provider: 'ollama' },
    ];
    const profiles = store.profiles.map((p) => ({
      value: `profile:${p.id}`,
      label: p.name,
      provider: 'api' as ProviderId,
    }));
    return [...builtIn, ...profiles];
  }, [store.profiles]);

  const activeModel = modelOptions.some((o) => o.value === pickedModel)
    ? pickedModel
    : (modelOptions[0]?.value ?? 'claude');
  const activeProvider: ProviderId =
    modelOptions.find((o) => o.value === activeModel)?.provider ??
    (activeModel.startsWith('profile:') ? 'api' : 'claude');

  const summary = homeSummaryParts({
    asking,
    working,
    chatCount: chats.length,
    projectCount: withChats,
  });

  /** False once I've gone to another page: a chat still being made then doesn't take me off it. */
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const startChat = async () => {
    if (starting) return;
    const text = prompt.trim();
    setStarting(true);
    let made: number | null = null;
    try {
      // Not about a project: the Chats one, made here the first time.
      const targetProjectId =
        activeProjectId ?? projects.find((p) => p.name === 'Chats')?.id ?? (await unwrap(api.projects.general())).id;
      const profileId = activeModel.startsWith('profile:') ? activeModel.slice(8) : undefined;
      const created = await unwrap(
        api.chats.create({
          projectId: targetProjectId,
          provider: activeProvider,
          ...(profileId ? { profileId } : {}),
        }),
      );
      made = created.id;
      setPrompt('');
      if (here.current) onOpenChat(created.id);
      if (text) await unwrap(api.chats.send({ chatId: created.id, text }));
    } catch (e) {
      // Refused after the chat opened: what I wrote waits in its message box.
      if (made !== null && text) appendToDraft(chatDraftKey(made), text);
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  };

  const openNeed = (item: HomeNeedItem) => {
    if (item.target.kind === 'chat') onOpenChat(item.target.chatId);
    else if (item.target.kind === 'notes') onOpenNotes();
    else if (item.target.kind === 'huddle') onOpenHuddle(item.target.huddle);
    else onOpenApprovals();
  };

  return (
    <section className="hm-pane" data-testid="home" aria-label="Home">
      <div className="hm-inner hm-grid">
        <div className="hm-main">
          <div className="hm-hero">
            <header className="hm-head">
              <h1>
                {projects.length === 0 && chats.length === 0
                  ? 'Start a chat, or add a project'
                  : homeGreeting(new Date().getHours())}
              </h1>
              <p className="hm-lead" data-testid="home-summary">
                {summary.needLink && (
                  <>
                    <button
                      type="button"
                      className="hm-lead-link"
                      onClick={onOpenApprovals}
                      data-testid="home-needs-link"
                    >
                      {summary.needLink}
                    </button>{' '}
                  </>
                )}
                {summary.tail}
              </p>
            </header>

            {onOpenGetStarted && work !== null && chats.length === 0 && !getStartedHidden && (
              <div className="hm-getstarted" data-testid="home-get-started">
                <Icon name="sparkle" size={16} />
                <span className="hm-getstarted-text">
                  <strong>New here? Get started in two minutes.</strong>
                  <span>Tell Nightport what you already have, and it sets up who does what.</span>
                </span>
                <button type="button" className="small" onClick={onOpenGetStarted} data-testid="home-get-started-open">
                  Get started
                </button>
                <button
                  type="button"
                  className="ghost icon-only"
                  aria-label="Hide Get started"
                  onClick={() => {
                    markGetStartedDone();
                    setGetStartedHidden(true);
                  }}
                  data-testid="home-get-started-hide"
                >
                  <Icon name="x" size={14} />
                </button>
              </div>
            )}

            {whatsNewEntry && (
              <WhatsNewCard
                entry={whatsNewEntry}
                onShowAll={() => setWhatsNewDialogOpen(true)}
                onDismiss={dismissWhatsNew}
              />
            )}

            <div className="hm-start" data-testid="home-start">
              <label htmlFor={promptId} className="visually-hidden">
                What do you want to work on?
              </label>
              <textarea
                id={promptId}
                value={prompt}
                placeholder="What do you want to work on?"
                disabled={starting}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && prompt.trim()) {
                    e.preventDefault();
                    void startChat();
                  }
                }}
                data-testid="home-prompt"
              />
              <div className="hm-start-bar">
                {projects.length > 0 ? (
                  <label className="hm-picker">
                    <Icon name="folder" size={14} />
                    <span className="visually-hidden">Project</span>
                    <select
                      value={activeProjectValue}
                      disabled={starting}
                      onChange={(e) => setPickedProject(e.target.value)}
                      data-testid="home-project-select"
                    >
                      <option value="">No project</option>
                      {projects.map((p) => (
                        <option key={p.id} value={String(p.id)}>
                          {r.name(p.name)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <button
                    type="button"
                    className="secondary small"
                    onClick={onAddProject}
                    data-testid="home-add-project"
                  >
                    <Icon name="folder" size={14} />
                    Add project
                  </button>
                )}

                {modelOptions.length > 0 && (
                  <label className="hm-picker">
                    <span className={dotClass(activeProvider)} aria-hidden="true" />
                    <span className="visually-hidden">Model</span>
                    <select
                      value={activeModel}
                      disabled={starting}
                      onChange={(e) => setPickedModel(e.target.value)}
                      data-testid="home-model-select"
                    >
                      {modelOptions.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <span className="hm-spacer" />

                <button
                  type="button"
                  className="primary"
                  disabled={starting}
                  onClick={() => void startChat()}
                  data-testid="home-new-chat"
                >
                  {starting ? 'Starting...' : 'Start chat'}
                </button>
              </div>
            </div>
          </div>

          {needs.items.length > 0 && (
            <section className="hm-section" aria-label="Needs you" data-testid="home-needs-you">
              <div className="hm-section-head">
                <h2>Needs you</h2>
                <button type="button" className="hm-link" onClick={onOpenApprovals} data-testid="home-needs-all">
                  {asking > 0 ? `See all ${asking}` : 'See all'}
                </button>
              </div>
              <div className="hm-card">
                <ul className="hm-list">
                  {needs.items.map((item) => (
                    <li key={item.key}>
                      <button
                        type="button"
                        className="hm-row"
                        onClick={() => openNeed(item)}
                        data-testid={`home-need-${item.key}`}
                      >
                        <span className={dotClass(item.provider)} aria-hidden="true" />
                        <span className="hm-row-text">
                          <span className="hm-row-title">
                            <strong>{r.text(item.title)}</strong>
                          </span>
                          <span className="hm-row-sub">{r.text(item.detail)}</span>
                        </span>
                        <span className="hm-when need">{homeWaitingFor(item.sinceMs)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}

          <section className="hm-section" aria-label="Pick up where you left off" data-testid="home-recent">
            <div className="hm-section-head">
              <h2>Pick up where you left off</h2>
            </div>
            <div className="hm-card">
              {recent.length === 0 ? (
                <p className="hm-empty" data-testid="home-recent-empty">
                  No chats yet. Write what you want to work on above, or press Start chat.
                </p>
              ) : (
                <ul className="hm-list">
                  {recent.map((c) => {
                    const isBusy = busy.has(c.id);
                    const isWaiting = waiting.has(c.id);
                    return (
                      <li key={c.id}>
                        <button
                          type="button"
                          className="hm-row"
                          onClick={() => onOpenChat(c.id)}
                          data-testid={`home-recent-${c.id}`}
                        >
                          <span className={dotClass(c.provider)} aria-hidden="true" />
                          <span className="hm-row-text">
                            <span className="hm-row-title">
                              <strong>{r.name(c.title)}</strong>
                              {isBusy && <span className="hm-pill busy">Working</span>}
                              {isWaiting && <span className="hm-pill waiting">Waiting</span>}
                            </span>
                            <span className="hm-row-sub">
                              {r.name(projectName(c.projectId))} · {MODEL_NAMES[c.provider]}
                              {c.messages > 0 && ` · ${plural(c.messages, 'message')}`}
                            </span>
                          </span>
                          <span className="hm-when">{homeAgo(c.lastAt)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>
        <HomeSide usage={usage ?? null} todayTokens={todayTokens} onOpenUsage={onOpenUsage} onError={onError} />
        {whatsNewDialogOpen && (
          <WhatsNewDialog
            open={whatsNewDialogOpen}
            currentVersion={appInfo?.version}
            onClose={() => setWhatsNewDialogOpen(false)}
          />
        )}
      </div>
    </section>
  );
}

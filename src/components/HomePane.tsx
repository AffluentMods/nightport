import { Harbor } from './Harbor';
// chats you were last in. Restrained and flat, using only the app's own tokens from src/styles.css.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentProps } from 'react';
import type {
  AppInfo,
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
  Schedule,
} from '../../electron/shared/types';
import { RELEASE_NOTES, whatsNewAfterUpdate } from '../../electron/shared/release-notes';
import { api, unwrap } from '../api';
import { atMostEvery } from '../atMostEvery';
import { STARTERS, startedWith } from '../starters';
import { appendToDraft, chatDraftKey, useDraft } from './useDraft';
import { isRemote } from '../remote/bridge';
import { useRedactor } from '../recording';
import { useProfilesStore } from '../public-ui/profilesStore';
import { getStartedDone, markGetStartedDone } from './GetStartedPane';
import { HomeSide } from './HomeSide';
import { useModelName } from './ChatMark';
import { Icon } from './Icon';
import { PermissionCard } from './PermissionCard';
import { topicLine } from './project-waiting';
import { useCardGuard } from './useCardGuard';
import { WhatsNewCard, WhatsNewDialog } from './WhatsNewDialog';
import './home.css';
import './workspace-map.css';
import { Select } from './Select';

interface Props {
  projects: Project[];
  /** Where "Start chat" opens one: the project you are in, or null for Chats. */
  newChatProject: Project | null;
  /** Changes when a chat is made, renamed, archived or deleted, so Home reloads. */
  chatsKey: string;
  /** What runs on its own later: the next ones show beside the page. */
  schedules: readonly Schedule[];
  onOpenSchedules(): void;
  onOpenSkills(): void;
  busyChatIds: number[];
  setups?: number;
  waitingChatIds: number[];
  onNewHivemind?(): void;
  onOpenConnectAIs?(): void;
  /** Opens Get Started; Home offers it on a first launch, before any chat. */
  onOpenGetStarted?(): void;
  /** Picks a folder and adds it as a project; tells which one it became. */
  onAddProject(added?: (projectId: number) => void): void;
  /** The one minute tour, while it hasn't been seen or put away. */
  onTour?(): void;
  onHideTour?(): void;
  onSearch(): void;
  onOpenChat(id: number): void;
  /** Opens the Workspace page: the teams, and what the chats tell each other. */
  onOpenWorkspace?(): void;
  onOpenNotes(): void;
  onOpenApprovals(): void;
  /** The huddles waiting for me, and the way into one. */
  huddles: readonly HuddleSummary[];
  /** The project a huddle is in, or null. */
  huddleProject(huddle: HuddleSummary): number | null;
  onOpenHuddle(h: HuddleSummary): void;
  onError(message: string): void;
}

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
  /** The tool request it is about, answered right here. */
  request?: { chatId: number; requestId: string };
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
  huddleProject?(huddle: HuddleSummary): number | null;
  waitingChatIds: ReadonlySet<number>;
  chatsById: ReadonlyMap<number, CityWorkChat>;
  projectName(id: number): string;
  /** Only what is about this project; null or absent for all of them. */
  projectId?: number | null;
  maxItems?: number;
}): { items: HomeNeedItem[]; total: number; notes: number } {
  const all: (HomeNeedItem & { projectId: number | null })[] = [];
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
      all.push({
        projectId: group.projectId,
        request: { chatId: group.chatId, requestId: req.requestId },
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
    all.push({
      projectId: c.projectId,
      key: `wait-${c.id}`,
      provider: c.provider,
      title: `${c.title} is waiting for your OK`,
      detail: `in ${input.projectName(c.projectId)}`,
      sinceMs: c.lastAt,
      target: { kind: 'chat', chatId: c.id },
    });
  }

  for (const h of input.huddles ?? []) {
    all.push({
      projectId: input.huddleProject?.(h) ?? null,
      key: `huddle-${h.id}`,
      provider: 'huddle',
      title: 'A huddle is done talking',
      detail: `${topicLine(h.topic)} End it for the write-up, or keep talking`,
      sinceMs: null,
      target: { kind: 'huddle', huddle: h },
    });
  }

  for (const h of input.handoffs) {
    if (h.status !== 'draft') continue;
    all.push({
      projectId: h.projectId,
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
    all.push({
      projectId: d.projectId,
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
    all.push({
      projectId: n.projectId,
      key: `note-${n.id}`,
      provider: 'claude',
      title: 'A note to approve',
      detail: n.projectName ? `"${quote}", in ${n.projectName}` : `"${quote}"`,
      sinceMs: parseTimestamp(n.createdAt),
      target: { kind: 'notes' },
    });
  }

  const only = input.projectId ?? null;
  const items = all.filter((i) => only === null || i.projectId === only);
  const max = input.maxItems ?? 4;
  return {
    items: items.slice(0, max),
    total: items.length,
    notes: items.filter((i) => i.target.kind === 'notes').length,
  };
}

/**
 * How many things Needs you has, as Home says it. The lists and the live counts load at different
 * moments, so the larger one is right.
 */
export function homeAsking(n: {
  listed: number;
  requests: number;
  handoffs: number;
  huddles: number;
  setups: number;
}): number {
  return Math.max(n.listed, n.requests + n.handoffs + n.huddles) + n.setups;
}

function dotClass(provider: ProviderId | 'huddle'): string {
  return `hm-dot ${provider}`;
}

const starterHints = new Map([
  ['/plan-first', 'What would you like to build? Include one thing it needs to do.'],
  ['/fix-a-bug', 'What happened? What did you expect instead?'],
  ['/review-my-changes', 'Which change should I review? What worries you most?'],
  ['/security-check', 'Which part should I check? Leave out passwords and keys.'],
]);

export default function HomePane({
  projects,
  newChatProject,
  chatsKey,
  schedules,
  onOpenSchedules,
  onOpenSkills,
  busyChatIds,
  setups = 0,
  waitingChatIds,
  onAddProject,
  onTour,
  onHideTour,
  onOpenChat,
  onOpenWorkspace,
  onOpenNotes,
  onOpenApprovals,
  huddles,
  huddleProject,
  onOpenHuddle,
  onOpenGetStarted,
  onError,
}: Props) {
  const promptId = useId();
  const store = useProfilesStore();
  const modelName = useModelName();
  const r = useRedactor();
  const [work, setWork] = useState<CityWork | null>(null);
  const [approvals, setApprovals] = useState<CityApprovals>({ handoffs: 0, permissions: 0, notes: 0 });
  const [cards, setCards] = useState<PendingCards[]>([]);
  const [deliverables, setDeliverables] = useState<Deliverable[]>([]);
  const [handoffs, setHandoffs] = useState<Handoff[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  /** Setup another AI proposed, waiting in Needs you. */

  // What I typed here and didn't send is still here when I come back (useDraft.ts).
  const [prompt, setPrompt] = useDraft('nightport:draft:home');
  const [getStartedHidden, setGetStartedHidden] = useState(getStartedDone);
  const [starting, setStarting] = useState(false);
  const [focus, setFocus] = useState(() => {
    try {
      return localStorage.getItem('nightport.home.focus') === '1';
    } catch {
      return false;
    }
  });
  const toggleFocus = () => {
    setOnly(null);
    setFocus(!focus);
    try {
      localStorage.setItem('nightport.home.focus', focus ? '0' : '1');
    } catch {
      /* Session only. */
    }
  };
  const [only, setOnly] = useState<number | null>(null);
  const promptBox = useRef<HTMLTextAreaElement>(null);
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
  const working = useMemo(
    () => [...busy].filter((id) => byId.has(id) && !waiting.has(id)).length,
    [busy, waiting, byId],
  );
  const latest = useMemo(() => [...chats].sort((a, b) => b.lastAt - a.lastAt), [chats]);
  // The projects I was in last, to look at one of them alone. One that is gone since shows all again.
  const lately = useMemo(() => [...new Set(latest.map((c) => c.projectId))].slice(0, 3), [latest]);
  const shownProject = only !== null && lately.includes(only) ? only : null;
  const inView = useCallback(
    (c: CityWorkChat) => shownProject === null || c.projectId === shownProject,
    [shownProject],
  );
  const recent = useMemo(() => latest.filter(inView).slice(0, 6), [latest, inView]);

  const needs = useMemo(
    () =>
      buildHomeNeeds({
        cards,
        deliverables,
        handoffs,
        notes,
        huddles,
        huddleProject,
        waitingChatIds: waiting,
        chatsById: byId,
        projectName,
        projectId: shownProject,
        maxItems: 4,
      }),
    [cards, deliverables, handoffs, notes, huddles, huddleProject, waiting, byId, projectName, shownProject],
  );

  // What waits on me in Needs you, the same count as on that page, whichever project shows here (its
  // link opens all of it). Notes to approve are listed below too, but they are answered in Notes, so
  // they aren't part of this number; setup another AI proposed is only there, and is.
  const everywhere = useMemo(
    () =>
      shownProject === null
        ? needs
        : buildHomeNeeds({
            cards,
            deliverables,
            handoffs,
            notes,
            huddles,
            waitingChatIds: waiting,
            chatsById: byId,
            projectName,
          }),
    [needs, shownProject, cards, deliverables, handoffs, notes, huddles, waiting, byId, projectName],
  );
  const asking = homeAsking({
    listed: everywhere.total - everywhere.notes,
    requests: Math.max([...waiting].filter((id) => byId.has(id)).length, approvals.permissions),
    handoffs: approvals.handoffs,
    huddles: huddles.length,
    setups,
  });

  const defaultProject = projects.find((p) => p.id === latest[0]?.projectId) ?? newChatProject ?? projects[0] ?? null;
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
    // The same first choice as New chat: with model profiles in the public edition, the first of them.
    return store.edition === 'public' ? [...profiles, ...builtIn] : [...builtIn, ...profiles];
  }, [store.profiles, store.edition]);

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

  const starterHint = starterHints.get(prompt.trim());
  /** Puts a skill's name at the start of what I am writing, in place of another one there. */
  const startWith = (skill: string) => {
    setPrompt(startedWith(skill, prompt));
    promptBox.current?.focus();
  };

  const answer = async (
    chatId: number,
    requestId: string,
    a: Parameters<ComponentProps<typeof PermissionCard>['onAnswer']>[0],
  ) => {
    try {
      await unwrap(api.chats.answerPermission({ chatId, requestId, ...a }));
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
    loads.ask();
  };
  const requestOf = (item: HomeNeedItem) => {
    const chat = item.request && cards.find((c) => c.chatId === item.request!.chatId);
    const request = chat?.pending.find((p) => p.requestId === item.request!.requestId);
    return chat && request ? { chat, request } : null;
  };

  const settling = useCardGuard(needs.items.map((item) => item.key));

  const openNeed = (item: HomeNeedItem) => {
    if (item.target.kind === 'chat') onOpenChat(item.target.chatId);
    else if (item.target.kind === 'notes') onOpenNotes();
    else if (item.target.kind === 'huddle') onOpenHuddle(item.target.huddle);
    else onOpenApprovals();
  };

  return (
    <section className={focus ? 'hm-pane hm-focus' : 'hm-pane'} data-testid="home" aria-label="Home">
      <div className="hm-inner hm-grid">
        <div className="hm-hero">
          <header className="hm-head">
            <Harbor working={working} asking={asking} />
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
            <button
              type="button"
              className="hm-mode"
              aria-pressed={focus}
              onClick={toggleFocus}
              data-testid="home-focus"
              title="Simplify Home to the prompt and decisions that need you"
            >
              {focus ? 'Show full Home' : 'Focus view'}
            </button>
            {onOpenWorkspace && chats.length > 0 && (
              <button
                type="button"
                className="hm-workspace"
                onClick={onOpenWorkspace}
                title="Your teams, who is working, and what the chats tell each other"
                data-testid="home-workspace"
              >
                <span>
                  <Icon name="users" size={14} /> Workspace
                </span>
              </button>
            )}
          </header>

          <div className="hm-start" data-testid="home-start">
            <label htmlFor={promptId} className="visually-hidden">
              What do you want to work on?
            </label>
            <textarea
              id={promptId}
              ref={promptBox}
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
                  <Select
                    value={activeProjectValue}
                    disabled={starting}
                    onChange={(e) => {
                      if (e.target.value !== 'add') return setPickedProject(e.target.value);
                      e.target.value = activeProjectValue;
                      onAddProject((id) => setPickedProject(String(id)));
                    }}
                    data-testid="home-project-select"
                  >
                    <option value="">No project</option>
                    {projects.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {r.name(p.name)}
                      </option>
                    ))}
                    <option value="add">Add a project folder...</option>
                  </Select>
                </label>
              ) : (
                <button
                  type="button"
                  className="secondary small"
                  onClick={() => onAddProject((id) => setPickedProject(String(id)))}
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
                  <Select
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
                  </Select>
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
          {starterHint && (
            <div role="status" className="muted">
              {starterHint}
            </div>
          )}
          <div className="hm-starters" role="group" aria-label="Start with a skill">
            {STARTERS.map((s) => (
              <button
                key={s.skill}
                type="button"
                className="hm-link"
                title={`Starts your message with /${s.skill}`}
                disabled={starting}
                onClick={() => startWith(s.skill)}
                data-testid={`home-skill-${s.skill}`}
              >
                {s.label}
              </button>
            ))}
            <button type="button" className="hm-link" onClick={onOpenSkills} data-testid="home-skills">
              All skills
            </button>
            {onTour && work !== null && (getStartedHidden || chats.length > 0) && (
              <div className="hm-tour" data-testid="home-tour">
                <button type="button" className="hm-link" onClick={onTour} data-testid="home-tour-start">
                  <Icon name="book" size={14} /> Take the tour
                </button>
                <button
                  type="button"
                  className="ghost icon-only"
                  aria-label="Hide the tour"
                  onClick={onHideTour}
                  data-testid="home-tour-hide"
                >
                  <Icon name="x" size={14} />
                </button>
              </div>
            )}
          </div>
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

          {lately.length > 1 && (
            <div className="hm-projects" role="group" aria-label="Show">
              {[null, ...lately].map((id) => (
                <button
                  key={id ?? 'all'}
                  type="button"
                  aria-pressed={shownProject === id}
                  onClick={() => setOnly(id)}
                  data-testid={`home-show-${id ?? 'all'}`}
                >
                  {id === null ? 'All projects' : r.name(projectName(id))}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="hm-main">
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
                  {needs.items.map((item) => {
                    const asked = requestOf(item);
                    return (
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
                        {/* The whole request, as in its chat and in Needs you: what would run is always on show. */}
                        {asked && (
                          <fieldset className="hm-ask" disabled={settling}>
                            <PermissionCard
                              request={asked.request}
                              providerName={modelName(asked.chat)}
                              cwd={asked.chat.cwd}
                              onAnswer={(a) => void answer(asked.chat.chatId, asked.request.requestId, a)}
                            />
                          </fieldset>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </section>
          )}

          <section className="hm-section hm-recent" aria-label="Pick up where you left off" data-testid="home-recent">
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
                              {r.name(projectName(c.projectId))} · {modelName(c)}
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
        <HomeSide
          working={latest.filter((c) => busy.has(c.id) && !waiting.has(c.id) && inView(c))}
          coming={schedules.filter((s) => {
            const chat = byId.get(s.chatId);
            return s.enabled && !s.waiting && (shownProject === null || chat?.projectId === shownProject);
          })}
          projectName={projectName}
          onOpenChat={onOpenChat}
          onOpenSchedules={onOpenSchedules}
        />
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

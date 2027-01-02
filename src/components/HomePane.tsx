import { Harbor } from './Harbor';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentProps } from 'react';
import type {
  AppInfo,
  ChatPermissionMode,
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
import { quietWords } from '../../electron/shared/activity-words';
import { RELEASE_NOTES, whatsNewAfterUpdate } from '../../electron/shared/release-notes';
import { api, unwrap } from '../api';
import { atMostEvery } from '../atMostEvery';
import { startedWith } from '../starters';
import { appendToDraft, chatDraftKey, useDraft } from './useDraft';
import { isRemote } from '../remote/bridge';
import { useRedactor } from '../recording';
import { anyReady, isReady, useReadiness, withReadiness } from '../aiReady';
import { keepAnswer, keptAnswer } from '../keptAnswer';
import { useProfilesStore } from '../public-ui/profilesStore';
import { useAccountGone, versionTarget } from '../answerers';
import { useAiName } from './needs/useAiName';
import { aiDisplayName, aiPermissionSpec } from './chat20/aiPermissions';
import { Icon, ModelIcon } from './Icon';
import { PermissionCard } from './PermissionCard';
import { needsYouTotal, type NeedsYouCounts } from './needsYouLogic';
import { topicLine } from './project-waiting';
import { useCardGuard } from './useCardGuard';
import { WhatsNewCard, WhatsNewDialog } from './WhatsNewDialog';
import { Button, Card, Row, StateMark } from '../ui';
import { Select } from './Select';
import './home.css';

interface Props {
  projects: Project[];
  /** Where "Start" opens a chat: the project you are in, or null for Chats. */
  newChatProject: Project | null;
  /** Changes when a chat is made, renamed, archived or deleted, so Home reloads. */
  chatsKey: string;
  busyChatIds: number[];
  /** Chats that give no sign of life any more, since when. */
  silentChats?: ReadonlyMap<number, number>;
  /** What waits for me, counted once for the whole window (needsYouLogic.ts). */
  needsCounts: NeedsYouCounts;
  /** The notes an AI wants to remember. */
  notes: readonly NoteItem[];
  waitingChatIds: number[];
  /** Opens First Start at Choose an AI (d-ai), carrying any draft goal the user typed. */
  onConnectAi?(draftGoal?: string): void;
  /** Opens the one-minute practice sandbox (d-practice). */
  onOpenPractice?(): void;
  /** Opens Settings at Phone pairing. */
  onOpenPhone?(): void;
  /** Picks a folder and adds it as a project; tells which one it became. */
  onAddProject(added?: (projectId: number) => void): void;
  onOpenChat(id: number): void;
  onOpenNotes(): void;
  onOpenApprovals(): void;
  /** Huddles waiting for you: their rounds are over. */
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

const DAY1_CHIPS = [
  { id: 'make-page', label: 'Make a small page', fill: 'Make me a birthday card page' },
  { id: 'explain', label: 'Explain something', fill: 'Explain to me how ' },
  { id: 'write', label: 'Write something', fill: 'Write a friendly message that ' },
] as const;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

declare global {
  interface Window {
    /** For tests: pretend these chats are working or waiting for your OK. */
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
  const { asking, working, chatCount } = input;
  if (asking > 0) {
    const needLink = `${plural(asking, 'thing')} ${asking === 1 ? 'needs' : 'need'} your answer.`;
    if (working > 0) {
      return {
        needLink,
        tail: `${plural(working, 'chat')} ${working === 1 ? 'is' : 'are'} working.`,
      };
    }
    return {
      needLink,
      tail: '',
    };
  }
  if (working > 0) {
    return {
      needLink: null,
      tail: `${plural(working, 'chat')} ${working === 1 ? 'is' : 'are'} working. Nothing needs you right now.`,
    };
  }
  if (chatCount > 0) {
    return {
      needLink: null,
      tail: 'Nothing is running. Write what you want, and it begins.',
    };
  }
  return {
    needLink: null,
    tail: 'Nothing is running. Write what you want, and it begins.',
  };
}

export interface HomeNeedItem {
  key: string;
  /** Whose mark it shows; a huddle is several models'. */
  provider: ProviderId | 'huddle' | 'setup';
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
  /** How many setups an AI proposed. */
  setups?: number;
  huddles?: readonly HuddleSummary[];
  huddleProject?(huddle: HuddleSummary): number | null;
  waitingChatIds: ReadonlySet<number>;
  /** Chats that give no sign any more, since when. */
  silentChats?: ReadonlyMap<number, number>;
  chatsById: ReadonlyMap<number, CityWorkChat>;
  projectName(id: number): string;
  /** Who asks, as the chat itself names it. */
  aiName(group: PendingCards): string;
  projectId?: number | null;
  maxItems?: number;
}): { items: HomeNeedItem[]; total: number } {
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
        title: `${input.aiName(group)} wants to ${toolLabel}`,
        detail: `${detailText}. ${group.chatTitle}, in ${group.projectName}`,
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

  for (const [chatId, since] of input.silentChats ?? []) {
    const c = input.chatsById.get(chatId);
    if (!c) continue;
    all.push({
      projectId: c.projectId,
      key: `quiet-${c.id}`,
      provider: c.provider,
      title: `${c.title}: ${quietWords(since).replace(/^N/, 'n')}`,
      detail: `It may hang. In ${input.projectName(c.projectId)}`,
      sinceMs: null,
      target: { kind: 'chat', chatId: c.id },
    });
  }

  for (const h of input.huddles ?? []) {
    all.push({
      projectId: input.huddleProject?.(h) ?? null,
      key: `huddle-${h.id}`,
      provider: 'huddle',
      title: 'They are done talking it over',
      detail: `${topicLine(h.topic)} Get the answer, or let them keep talking`,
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

  for (let i = 0; i < (input.setups ?? 0); i++)
    all.push({
      projectId: null,
      key: `setup-${i}`,
      provider: 'setup',
      title: 'An AI proposed a setup',
      detail: 'Read what it would make, then say yes or no',
      sinceMs: null,
      target: { kind: 'approvals' },
    });

  const only = input.projectId ?? null;
  const items = all.filter((i) => only === null || i.projectId === only);
  const max = input.maxItems ?? 4;
  return {
    items: items.slice(0, max),
    total: items.length,
  };
}

const HOME_STARTERS = [
  {
    id: 'fix-a-bug',
    label: 'Fix a problem',
    skill: 'fix-a-bug',
    hint: 'What went wrong? What did you expect instead?',
  },
  {
    id: 'plan-first',
    label: 'Plan it first',
    skill: 'plan-first',
    hint: 'What would you like to build? Include one thing it needs to do.',
  },
  {
    id: 'explain',
    label: 'Explain this project',
    prefix: 'Explain this project: ',
    hint: 'Which part should it explain, or press Start for an overview.',
  },
  {
    id: 'security-check',
    label: 'Check it is safe',
    skill: 'security-check',
    hint: 'Which part should I check? Leave out passwords and keys.',
  },
] as const;

const starterHints = new Map<string, string>([
  ['/fix-a-bug', HOME_STARTERS[0].hint],
  ['/plan-first', HOME_STARTERS[1].hint],
  ['Explain this project:', HOME_STARTERS[2].hint],
  ['/security-check', HOME_STARTERS[3].hint],
]);

function defaultPermFor(provider: ProviderId, saved: AppInfo['newChatMode'] | undefined): ChatPermissionMode {
  if (provider === 'ollama' || provider === 'api') return 'plan';
  if (provider === 'claude') return saved ?? 'default';
  if (saved === 'acceptEdits') return 'default';
  return saved ?? 'default';
}

function NeedIcon({ provider }: { provider: HomeNeedItem['provider'] }) {
  if (provider === 'setup') return <Icon name="settings" size={18} />;
  if (provider === 'huddle') return <Icon name="users" size={18} />;
  return <ModelIcon provider={provider} size={22} />;
}

export default function HomePane({
  projects,
  newChatProject,
  chatsKey,
  busyChatIds,
  silentChats,
  needsCounts,
  notes,
  waitingChatIds,
  onConnectAi,
  onOpenPractice,
  onOpenPhone,
  onAddProject,
  onOpenChat,
  onOpenNotes,
  onOpenApprovals,
  huddles,
  huddleProject,
  onOpenHuddle,
  onError,
}: Props) {
  const promptId = useId();
  const store = useProfilesStore();
  const aiName = useAiName();
  const r = useRedactor();
  const [work, setWork] = useState<CityWork | null>(null);
  const [cards, setCards] = useState<PendingCards[]>([]);
  const [deliverables, setDeliverables] = useState<Deliverable[]>([]);
  const [handoffs, setHandoffs] = useState<Handoff[]>([]);

  const [prompt, setPrompt] = useDraft('nightport:draft:home');
  const [starting, setStarting] = useState(false);
  const promptBox = useRef<HTMLTextAreaElement>(null);
  const [pickedProject, setPickedProject] = useState<string | null>(null);
  const [pickedModel, setPickedModel] = useState<string>('');
  const [pickedMode, setPickedMode] = useState<ChatPermissionMode | null>(null);
  const [pretend, setPretend] = useState<{ busy: number[]; waiting: number[] } | null>(null);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [whatsNewDismissed, setWhatsNewDismissed] = useState(false);
  const [whatsNewDialogOpen, setWhatsNewDialogOpen] = useState(false);
  const [openNeedKey, setOpenNeedKey] = useState<string | null>(null);

  useEffect(() => {
    if (isRemote) return;
    let alive = true;
    const fetchInfo = () =>
      void unwrap(api.app.info())
        .then((info) => {
          if (alive) setAppInfo(info);
        })
        .catch(() => undefined);
    fetchInfo();
    window.addEventListener('focus', fetchInfo);
    window.addEventListener('nightport:first-start-done', fetchInfo);
    return () => {
      alive = false;
      window.removeEventListener('focus', fetchInfo);
      window.removeEventListener('nightport:first-start-done', fetchInfo);
    };
  }, [chatsKey]);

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
    unwrap(api.deliverables.pendingCards())
      .then(setCards)
      .catch(() => undefined);
    unwrap(api.deliverables.list({ status: 'pending' }))
      .then(setDeliverables)
      .catch(() => undefined);
    unwrap(api.handoffs.list({ status: 'draft' }))
      .then(setHandoffs)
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
    () => [...busy].filter((id) => byId.has(id) && !waiting.has(id) && !silentChats?.has(id)).length,
    [busy, waiting, silentChats, byId],
  );
  const latest = useMemo(() => [...chats].sort((a, b) => b.lastAt - a.lastAt), [chats]);
  const recent = useMemo(() => latest.slice(0, 5), [latest]);

  const needs = useMemo(
    () =>
      buildHomeNeeds({
        cards,
        deliverables,
        handoffs,
        notes,
        setups: needsCounts.setupProposals,
        huddles,
        huddleProject,
        waitingChatIds: waiting,
        silentChats,
        chatsById: byId,
        projectName,
        aiName,
        maxItems: 4,
      }),
    [
      cards,
      deliverables,
      handoffs,
      notes,
      needsCounts.setupProposals,
      huddles,
      huddleProject,
      waiting,
      silentChats,
      byId,
      projectName,
      aiName,
    ],
  );

  const asking = needsYouTotal(pretend ? { ...needsCounts, goAheads: pretend.waiting.length } : needsCounts);

  const isDay1 = work !== null && chats.length === 0;
  const userProjects = useMemo(() => projects.filter((p) => !p.general), [projects]);
  const defaultProject =
    userProjects.find((p) => p.id === latest[0]?.projectId) ??
    (newChatProject && !newChatProject.general ? newChatProject : null) ??
    userProjects[0] ??
    null;
  const activeProjectValue =
    pickedProject !== null && (pickedProject === '' || userProjects.some((p) => String(p.id) === pickedProject))
      ? pickedProject
      : defaultProject
        ? String(defaultProject.id)
        : '';
  const activeProjectId = activeProjectValue ? Number(activeProjectValue) : null;

  const readiness = useReadiness();
  const accountGone = useAccountGone();
  const modelOptions = useMemo(() => {
    const builtIn: { value: string; label: string; provider: ProviderId; claudeAccount?: string | null }[] = [
      { value: 'claude', label: aiDisplayName('claude'), provider: 'claude' },
      { value: 'codex', label: aiDisplayName('codex'), provider: 'codex' },
      { value: 'gemini', label: aiDisplayName('gemini'), provider: 'gemini' },
      { value: 'ollama', label: aiDisplayName('ollama'), provider: 'ollama' },
    ];
    const profiles = store.profiles.map((p) => ({
      value: `profile:${p.id}`,
      label: p.name,
      provider: 'api' as ProviderId,
    }));
    // Last, so the one that is picked already stays the same when I make my first.
    const versions = store.versions
      .filter((v) => !accountGone(v))
      .map((v) => ({ value: `profile:${v.id}`, label: v.name, ...versionTarget(v) }));
    return [...builtIn, ...profiles, ...versions];
  }, [store.profiles, store.versions, accountGone]);

  // Until the check answers, what it said last time: "No AI connected yet" must not come and go at every start.
  const checked = useMemo(() => anyReady(readiness, modelOptions), [readiness, modelOptions]);
  // A no counts only once my own AIs are in the list too.
  const known = checked || store.loaded ? checked : undefined;
  const [lastKnown] = useState(() => keptAnswer('nightport:last-any-ai') ?? true);
  useEffect(() => {
    if (known !== undefined) keepAnswer('nightport:last-any-ai', known);
  }, [known]);
  const anyAiReady = known ?? lastKnown;

  const activeModel = useMemo(() => {
    if (modelOptions.some((o) => o.value === pickedModel)) return pickedModel;
    // The same one the New chat button takes: never a key by itself while another AI can answer.
    const ai = store.newChats?.ai;
    const forNew = ai && (ai.profileId ? `profile:${ai.profileId}` : ai.provider);
    if (forNew && modelOptions.some((o) => o.value === forNew)) return forNew;
    const firstReady = modelOptions.find((o) => isReady(readiness, o) === true);
    return firstReady?.value ?? modelOptions[0]?.value ?? 'claude';
  }, [modelOptions, pickedModel, readiness, store.newChats]);

  const activeProvider: ProviderId =
    modelOptions.find((o) => o.value === activeModel)?.provider ??
    (activeModel.startsWith('profile:') ? 'api' : 'claude');

  const permOptions = useMemo(() => {
    const spec = aiPermissionSpec(activeProvider);
    const base: { mode: ChatPermissionMode; label: string }[] = spec.options.map((o) => ({
      mode: o.mode,
      label: o.label,
    }));
    if (
      (activeProvider === 'claude' || activeProvider === 'codex' || activeProvider === 'gemini') &&
      appInfo?.newChatMode === 'auto' &&
      !base.some((o) => o.mode === 'auto')
    ) {
      base.push({ mode: 'auto', label: 'Auto' });
    }
    return base;
  }, [activeProvider, appInfo?.newChatMode]);

  const activePermMode: ChatPermissionMode = useMemo(() => {
    if (pickedMode && permOptions.some((o) => o.mode === pickedMode)) return pickedMode;
    const def = defaultPermFor(activeProvider, appInfo?.newChatMode);
    if (permOptions.some((o) => o.mode === def)) return def;
    return permOptions[0]?.mode ?? 'default';
  }, [pickedMode, permOptions, activeProvider, appInfo?.newChatMode]);

  const summary = homeSummaryParts({
    asking,
    working,
    chatCount: chats.length,
    projectCount: withChats,
  });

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
    // On Day 1 with no AI connected yet: keep what they wrote and open Connect an AI!
    if (!anyAiReady && onConnectAi) {
      onConnectAi(text);
      return;
    }
    setStarting(true);
    let made: number | null = null;
    try {
      const targetProjectId =
        activeProjectId ?? projects.find((p) => p.general)?.id ?? (await unwrap(api.projects.general())).id;
      // Sent before it is known which AIs can answer: that is waited for, so it doesn't go to one that can't.
      const ai = pickedModel || store.newChats ? null : await store.aiForNewChat().catch(() => null);
      const profileId = ai ? ai.profileId : activeModel.startsWith('profile:') ? activeModel.slice(8) : null;
      const created = await unwrap(
        api.chats.create({
          projectId: targetProjectId,
          provider: ai?.provider ?? activeProvider,
          ...(profileId ? { profileId } : {}),
        }),
      );
      made = created.id;
      if (
        created.permissionMode !== activePermMode &&
        (created.provider === 'claude' || created.provider === 'codex' || created.provider === 'gemini')
      ) {
        try {
          await unwrap(api.chats.setOptions({ chatId: created.id, permissionMode: activePermMode }));
        } catch (e) {
          if (text) appendToDraft(chatDraftKey(created.id), text);
          setPrompt('');
          if (here.current) onOpenChat(created.id);
          onError(
            `Could not set the permission level you chose (${e instanceof Error ? e.message : String(e)}). Choose the level below before sending.`,
          );
          return;
        }
      }
      setPrompt('');
      if (here.current) onOpenChat(created.id);
      if (text) await unwrap(api.chats.send({ chatId: created.id, text }));
    } catch (e) {
      if (made !== null && text) appendToDraft(chatDraftKey(made), text);
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  };

  const starterHint = starterHints.get(prompt.trim());
  const startWith = (starter: (typeof HOME_STARTERS)[number]) => {
    const rest = prompt.replace(/^\s*(?:\/[a-z0-9-]+|Explain this project:)\s*/i, '');
    if ('skill' in starter) {
      setPrompt(startedWith(starter.skill, rest));
    } else {
      setPrompt(`${starter.prefix}${rest}`);
    }
    promptBox.current?.focus();
  };

  const answer = async (
    chatId: number,
    requestId: string,
    a: Parameters<ComponentProps<typeof PermissionCard>['onAnswer']>[0],
  ) => {
    try {
      await unwrap(api.chats.answerPermission({ chatId, requestId, ...a }));
      setOpenNeedKey(null);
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
    <section className="hm-pane" data-testid="home" data-home-form={isDay1 ? 'day1' : 'active'} aria-label="Home">
      <div className="hm-inner">
        <header className="hm-banner">
          <Harbor working={working} asking={asking} />
          <div className="hm-banner-text">
            <h1>{homeGreeting(new Date().getHours())}</h1>
            <p className="hm-lead" data-testid="home-summary">
              {summary.tail ? `${summary.tail} ` : ''}
              {summary.needLink && (
                <button type="button" className="hm-lead-link" onClick={onOpenApprovals} data-testid="home-needs-link">
                  {summary.needLink}
                </button>
              )}
            </p>
          </div>
        </header>

        {!isRemote && !anyAiReady && onConnectAi && (
          <Card padded className="hm-no-ai" testId="home-no-ai-card">
            <Icon name="sparkle" size={18} />
            <div className="hm-no-ai-text">
              <strong>No AI connected yet</strong>
              <span>You need one before anything can answer. There is a free one</span>
            </div>
            <Button kind="main" onClick={() => onConnectAi(prompt.trim())} testId="home-connect-ai">
              Connect an AI
            </Button>
          </Card>
        )}

        <div className="hm-start" data-testid="home-start">
          <label htmlFor={promptId} className="visually-hidden">
            What do you want done?
          </label>
          <textarea
            id={promptId}
            ref={promptBox}
            value={prompt}
            placeholder={
              isDay1 ? 'What do you want done? For example: make me a birthday card page' : 'What do you want done?'
            }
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
                <option value="">{isDay1 ? 'No folder yet' : 'No project'}</option>
                {userProjects.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {r.name(p.name)}
                  </option>
                ))}
                <option value="add">Add a folder...</option>
              </Select>
            </label>

            {(anyAiReady || !isDay1) && modelOptions.length > 0 && (
              <label className="hm-picker">
                <ModelIcon provider={activeProvider} size={14} />
                <span className="visually-hidden">AI</span>
                <Select
                  value={activeModel}
                  disabled={starting}
                  onChange={(e) => setPickedModel(e.target.value)}
                  data-testid="home-model-select"
                >
                  {modelOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {withReadiness(o.value.startsWith('profile:') ? r.name(o.label) : o.label, isReady(readiness, o))}
                    </option>
                  ))}
                </Select>
              </label>
            )}

            {(anyAiReady || !isDay1) && (
              <label className="hm-picker">
                <Icon name="shield" size={14} />
                <span className="visually-hidden">What may it do</span>
                <Select
                  value={activePermMode}
                  disabled={starting || permOptions.length <= 1}
                  onChange={(e) => setPickedMode(e.target.value as ChatPermissionMode)}
                  data-testid="home-permission-select"
                >
                  {permOptions.map((o) => (
                    <option key={o.mode} value={o.mode}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </label>
            )}

            <span className="hm-spacer" />

            <Button
              kind={anyAiReady ? 'main' : 'plain'}
              size="sm"
              icon="send"
              disabled={starting}
              onClick={() => void startChat()}
              testId="home-new-chat"
            >
              {starting ? 'Starting...' : 'Start'}
            </Button>
          </div>
        </div>

        {starterHint && (
          <div role="status" className="hm-hint">
            {starterHint}
          </div>
        )}

        {isDay1 ? (
          <div className="hm-chips" role="group" aria-label="Examples to try">
            {DAY1_CHIPS.map((c) => (
              <button
                key={c.id}
                type="button"
                className="hm-chip"
                disabled={starting}
                onClick={() => {
                  setPrompt(c.fill);
                  promptBox.current?.focus();
                }}
                data-testid={`home-day1-chip-${c.id}`}
              >
                {c.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="hm-chips" role="group" aria-label="Start with a skill">
            {HOME_STARTERS.map((s) => (
              <button
                key={s.id}
                type="button"
                className="hm-chip"
                title={'skill' in s ? `Starts your message with /${s.skill}` : s.label}
                disabled={starting}
                onClick={() => startWith(s)}
                data-testid={`home-skill-${s.id}`}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}

        {whatsNewEntry && (
          <div className="hm-section">
            <WhatsNewCard
              entry={whatsNewEntry}
              onShowAll={() => setWhatsNewDialogOpen(true)}
              onDismiss={dismissWhatsNew}
            />
          </div>
        )}

        {isDay1 ? (
          <section className="hm-section" aria-label="Ways to begin" data-testid="home-day1-actions">
            <Card>
              {!isRemote && onOpenPractice && (
                <Row
                  icon="play"
                  title="Practice with made-up files"
                  subtitle="One minute. Nothing can go wrong"
                  chevron
                  onClick={onOpenPractice}
                  testId="home-day1-practice"
                />
              )}
              <Row
                icon="folder"
                title="Add a folder I already have"
                subtitle="So an AI can work on it"
                chevron
                onClick={() => onAddProject((id) => setPickedProject(String(id)))}
                testId="home-add-project"
              />
              {!isRemote && onOpenPhone && (
                <Row
                  icon="phone"
                  title="Put Nightport on my phone"
                  subtitle="Answer from the sofa"
                  chevron
                  onClick={onOpenPhone}
                  testId="home-day1-phone"
                />
              )}
            </Card>
          </section>
        ) : (
          <>
            {needs.items.length > 0 && (
              <section className="hm-section" aria-label="Needs you" data-testid="home-needs-you">
                <div className="hm-section-head">
                  <h2>Needs you</h2>
                  <button type="button" className="hm-see-all" onClick={onOpenApprovals} data-testid="home-needs-all">
                    {asking === 2 ? 'See both' : asking > 2 ? `See all ${asking}` : 'See all'}
                  </button>
                </div>
                <Card>
                  {needs.items.map((item) => {
                    const asked = requestOf(item);
                    const expanded = Boolean(asked && openNeedKey === item.key);
                    return (
                      <div key={item.key} className="hm-need-entry">
                        <Row
                          leading={<NeedIcon provider={item.provider} />}
                          title={r.text(item.title)}
                          subtitle={
                            item.sinceMs
                              ? `${r.text(item.detail)}, ${homeWaitingFor(item.sinceMs)}`
                              : r.text(item.detail)
                          }
                          trailing={
                            <Button
                              kind="plain"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (asked) setOpenNeedKey(expanded ? null : item.key);
                                else openNeed(item);
                              }}
                              testId={`home-need-look-${item.key}`}
                            >
                              {expanded ? 'Hide' : 'Look'}
                            </Button>
                          }
                          onClick={() => {
                            if (asked) setOpenNeedKey(expanded ? null : item.key);
                            else openNeed(item);
                          }}
                          testId={asked ? `needs-row-${item.key}` : `home-need-${item.key}`}
                        />
                        {asked && expanded && (
                          <fieldset className="hm-ask" disabled={settling}>
                            <PermissionCard
                              request={asked.request}
                              providerName={aiName(asked.chat)}
                              provider={asked.chat.provider}
                              chatId={asked.chat.chatId}
                              mode={asked.chat.permissionMode}
                              cwd={asked.chat.cwd}
                              onAnswer={(a) => void answer(asked.chat.chatId, asked.request.requestId, a)}
                            />
                          </fieldset>
                        )}
                      </div>
                    );
                  })}
                </Card>
              </section>
            )}

            <section className="hm-section" aria-label="Go on with" data-testid="home-recent">
              <div className="hm-section-head">
                <h2>Go on with</h2>
              </div>
              <Card>
                {recent.map((c) => {
                  const isBusy = busy.has(c.id);
                  const isWaiting = waiting.has(c.id);
                  const proj = projects.find((p) => p.id === c.projectId);
                  const projLabel = proj?.general ? 'No project' : r.name(projectName(c.projectId));
                  const stateText = isWaiting
                    ? 'Needs your answer'
                    : silentChats?.has(c.id)
                      ? quietWords(silentChats.get(c.id)!)
                      : isBusy
                        ? 'Working'
                        : `Finished ${homeAgo(c.lastAt)}`;
                  return (
                    <Row
                      key={c.id}
                      leading={<ModelIcon provider={c.provider} size={22} />}
                      title={r.name(c.title)}
                      subtitle={`${projLabel}. ${stateText}`}
                      trailing={
                        isWaiting ? (
                          <StateMark state="waiting" label="Needs you" compact />
                        ) : silentChats?.has(c.id) ? (
                          <StateMark state="silent" compact />
                        ) : isBusy ? (
                          <StateMark state="working" label="Working" compact />
                        ) : undefined
                      }
                      chevron
                      onClick={() => onOpenChat(c.id)}
                      testId={`home-recent-${c.id}`}
                    />
                  );
                })}
              </Card>
            </section>
          </>
        )}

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

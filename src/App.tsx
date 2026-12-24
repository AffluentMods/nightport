import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { ScheduleDialog, type SchedulePreset } from './components/ScheduleDialog';
import { RemindersPane } from './components/RemindersPane';
import { HuddleRoom } from './components/HuddleRoom';
import type {
  ArchiveCheck,
  Chat,
  Project,
  ProjectFolder,
  ProviderId,
  TasksSnapshot,
  PlanUsage,
  UsageSummary,
  Schedule,
  HuddleSummary,
  ClaudeAccount,
} from '../electron/shared/types';
import { buildChatCandidates, type ChatCandidate } from '../electron/shared/chat-resolver';
import type { BroadcastSnapshot } from '../electron/shared/broadcast';
import { BroadcastModal } from './components/BroadcastModal';
import { BroadcastStrip, applyBroadcastRevision } from './components/BroadcastStrip';
import { useToastTimer } from './components/toastTimer';
import { ChatPeekDrawer } from './components/ChatHotlink';
import { AppLinks } from './components/FileLinks';
import { api, unwrap } from './api';
import { useRecording, useRecordingNames } from './recording';
import type { Crew, ModelProfile } from '../electron/shared/profiles';
import { FirstRunOnboarding } from './components/FirstRunOnboarding';
import { GetStartedPane } from './components/GetStartedPane';
import { SETUP_APPLIED_EVENT } from './components/SetupProposals';
import { useProfilesStore } from './public-ui/profilesStore';
import { isRemote } from './remote/bridge';
import { Sidebar, type ChatAction, type ChatActivity, type SidebarPage } from './components/Sidebar';
import { ConfirmHost, confirmDialog } from './components/ConfirmDialog';
import { chatDraftKey, hasStoredDraft } from './components/useDraft';
import { TasksPanel } from './components/TasksPanel';
import { UsagePane } from './components/UsagePane';
import { ArchivedPane } from './components/ArchivedPane';
import { SkillsPane } from './components/SkillsPane';
import { AssetsHubPane } from './components/AssetsHubPane';
import { CrewPane } from './components/CrewPane';
import { ProjectOverviewPane } from './components/ProjectOverviewPane';
import { ShipPane } from './components/ShipPane';
import { ProjectSwitcher } from './components/ProjectSwitcher';
import { PROJECT_PROFILES, type ProjectProfileId } from '../electron/shared/project-profiles';
import { HivemindDialog, type HivemindKind } from './components/HivemindDialog';
import { AssistantBar } from './components/AssistantBar';
import { DistillDialog } from './brain/DistillDialog';
import { ConnectAIsModal } from './components/ConnectAIsPanel';

// The City: the knowledge graph, and the 3D city (three.js) one click away; loaded the first time
// the City opens, not at start.
const CityPage = lazy(() => import('./components/CityPage'));
import { ChatPane } from './components/ChatPane';
import { SettingsPane } from './components/SettingsPane';
import { SearchPane, sameWordsEverywhere } from './components/SearchPane';
import { NotesPane } from './components/NotesPane';
import { HandoffReview, HandoffsPane } from './components/Handoffs';
import { NeedsYouPane } from './components/NeedsYouPane';
import { OrchestratorPane } from './components/OrchestratorPane';
import { NotePane } from './components/NotePane';
import { CommandPalette, type Command } from './components/CommandPalette';
import { WindowBar, TopBar, type Location } from './components/TitleBar';
import { isNarrow, useNarrow } from './remote/useNarrow';
import { AppStatusBar, SidebarStatus, TodayTokens, UsageLine } from './components/StatusBar';
import { Icon, MODEL_NAMES } from './components/Icon';
import HomePane from './components/HomePane';
import { MovedFromPrivateBanner } from './components/MovedFromPrivate';
import { roomKey } from './rooms';
import { TextMenu } from './components/TextMenu';
import { AccountUsageDialog } from './components/AccountUsage';

/** Where project mode is remembered on this PC. */
const SCOPE_KEY = 'nightport.scopeProject';

type View =
  | { kind: 'home' }
  | { kind: 'artwork' }
  | { kind: 'create' }
  | { kind: 'chat'; chatId: number; focusMessageId?: number }
  | { kind: 'settings' }
  // With chatId: only that chat's messages (Ctrl+F while reading it).
  | { kind: 'search'; chatId?: number }
  | { kind: 'notes' }
  // edit: opened to be edited; each time (a new number) opens the editor, on the note already showing too.
  | { kind: 'note'; path: string; edit?: number }
  | { kind: 'needs' }
  | { kind: 'orchestrator' }
  /** Get Started: what I have, a recommended setup, and the prompt to hand setup to another AI. */
  | { kind: 'getStarted' }
  | { kind: 'handoffs' }
  | { kind: 'handoff'; id: number }
  | { kind: 'usage' }
  | { kind: 'reminders' }
  | { kind: 'skills' }
  | { kind: 'archived' }
  | { kind: 'city' }
  /** Project mode: the project's chats as a crew, and its Ship / Store checklist. */
  | { kind: 'crew' }
  | { kind: 'ship' }
  // folderId 0 with chatId: a huddle on that one chat (its right-click Huddle).
  | { kind: 'huddle'; folderId: number; chatId?: number; huddleId?: number };

/** The same page or chat (where in a chat it was scrolled to doesn't count). */
const sameView = (a: View, b: View) =>
  JSON.stringify({ ...a, focusMessageId: undefined }) === JSON.stringify({ ...b, focusMessageId: undefined });

/** How long the error banner at the top stays before it goes by itself. */
export const ERROR_SHOWN_MS = 6000;

/**
 * Questions from the main process (close while chats work, a spend cap, a paid job, linking another
 * app's tools), in Nightport's own dialog. It says the question is on screen, then sends the answer.
 */
function MainProcessAsks() {
  useEffect(
    () =>
      api.asks.onAsk((q) => {
        void api.asks.seen({ id: q.id });
        void confirmDialog({
          title: q.title,
          body: q.body,
          confirm: q.confirm,
          cancel: q.cancel,
          danger: q.danger,
        }).then((ok) => api.asks.answer({ id: q.id, ok }));
      }),
    [],
  );
  return null;
}

export function App() {
  const profilesStore = useProfilesStore();
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  // Once shown, first-run setup stays open until it's finished or dismissed, even after its connection
  // is saved (so a failed profile step can be retried). Never on the phone: it can't add connections.
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  // The public edition asks for a key only when no subscription CLI (Claude Code, Codex, agy) is
  // installed and signed in: with one, chats work without a key.
  const noKeys =
    !isRemote && profilesStore.edition === 'public' && profilesStore.loaded && profilesStore.connections.length === 0;
  const [cliReady, setCliReady] = useState<boolean | null>(null);
  useEffect(() => {
    if (!noKeys) return;
    unwrap(api.providers.status())
      .then((all) => setCliReady(all.some((s) => s.ok && (s.id === 'claude' || s.id === 'codex' || s.id === 'gemini'))))
      .catch(() => setCliReady(false));
  }, [noKeys]);
  const needsOnboarding = noKeys && cliReady === false;
  useEffect(() => {
    if (needsOnboarding) setOnboardingOpen(true);
  }, [needsOnboarding]);
  const [settingsAnchor, setSettingsAnchor] = useState<{ id: string; nonce: number } | null>(null);
  const [hivemindModal, setHivemindModal] = useState<{
    folder?: ProjectFolder;
    kind?: HivemindKind;
    projectId?: number;
  } | null>(null);
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastSnap, setBroadcastSnap] = useState<BroadcastSnapshot | null>(null);

  useEffect(() => {
    if (isRemote) return;
    let alive = true;
    void unwrap(api.broadcast.list())
      .then((list) => {
        if (!alive || !list.length) return;
        const latest = list[list.length - 1]!;
        const hasPendingOrInterrupted = latest.rows.some(
          (r) =>
            r.phase === 'queued' ||
            r.phase === 'streaming' ||
            (r.phase === 'failed' && r.reason?.includes('Nightport closed')),
        );
        if (hasPendingOrInterrupted) setBroadcastSnap((cur) => applyBroadcastRevision(cur, latest));
      })
      .catch(() => undefined);
    const off = api.broadcast.onChanged((snap) => {
      setBroadcastSnap((cur) => applyBroadcastRevision(cur, snap));
    });
    return () => {
      alive = false;
      off();
    };
  }, []);
  // "Distill to a card" from a chat's menu: the dialog, with the places a card may go.
  const [distill, setDistill] = useState<{
    chat: Chat;
    scopes: { scope: string; name: string; count: number }[];
    domains: string[];
    scope: string;
  } | null>(null);
  const openDistill = async (chat: Chat) => {
    try {
      const list = await unwrap(api.cards.list({ limit: 1 }));
      const project = projects.find((p) => p.id === chat.projectId);
      const own = project ? list.scopes.find((x) => x.name === project.name) : undefined;
      setDistill({ chat, scopes: list.scopes, domains: list.domains, scope: own?.scope ?? 'playbooks' });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const [showConnectAIs, setShowConnectAIs] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [folders, setFolders] = useState<ProjectFolder[]>([]);
  // Huddles this session, for the sidebar's rows under each folder: read again every few seconds
  // (their state lives in main and changes as they run).
  const [huddleList, setHuddleList] = useState<HuddleSummary[]>([]);
  // My Claude accounts, for whether Add Trio has anything to add (read again when I come back).
  const [claudeAccounts, setClaudeAccounts] = useState<ClaudeAccount[]>([]);
  useEffect(() => {
    const load = () =>
      void unwrap(api.claudeAccounts.list({ status: false }))
        .then(setClaudeAccounts)
        .catch(() => undefined);
    load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, []);
  const loadHuddles = useCallback(() => {
    void unwrap(api.huddle.list())
      .then((list) =>
        setHuddleList((cur) =>
          cur.length === list.length &&
          cur.every((h, i) => {
            const n = list[i]!;
            return h.id === n.id && h.status === n.status && h.paused === n.paused && h.ready === n.ready;
          })
            ? cur
            : list,
        ),
      )
      .catch(() => undefined);
  }, []);
  /** Deletes a huddle after asking (saying so when it's still going), and leaves its room if it's open. */
  const deleteHuddle = async (h: HuddleSummary) => {
    const ok = await confirmDialog({
      title: 'Delete this huddle?',
      body:
        h.status === 'running'
          ? 'It is still going: it stops now, and the room and its messages go from the list.'
          : 'The room and its messages go from the list.',
      confirm: 'Delete huddle',
      danger: true,
    });
    if (!ok) return;
    try {
      await unwrap(api.huddle.delete({ id: h.id }));
      setView((v) => (v.kind === 'huddle' && v.huddleId === h.id ? { kind: 'home' } : v));
      loadHuddles();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  useEffect(() => {
    loadHuddles();
    const t = setInterval(() => {
      if (!document.hidden) loadHuddles();
    }, 4000);
    return () => clearInterval(t);
  }, [loadHuddles]);
  // Schedules, by their chat: the sidebar marks those chats, and the chat shows its schedule.
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [scheduleForm, setScheduleForm] = useState<{
    folderId: number | null;
    projectId: number | null;
    editing?: Schedule;
    preset?: SchedulePreset;
  } | null>(null);
  const loadSchedules = useCallback(() => {
    void unwrap(api.schedules.list())
      .then(setSchedules)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    loadSchedules();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const loadSoon = () => {
      timer ??= setTimeout(() => {
        timer = null;
        loadSchedules();
      }, 250);
    };
    // After a run (its chat starts working) the next run time moves: read them again (debounced across bursts).
    const off = api.chats.onEvent(({ event }) => {
      if (event.kind === 'busy') loadSoon();
    });
    window.addEventListener('focus', loadSchedules);
    return () => {
      off();
      if (timer) clearTimeout(timer);
      window.removeEventListener('focus', loadSchedules);
    };
  }, [loadSchedules]);
  // One a chat only asked for isn't its schedule yet.
  const scheduleByChat = new Map(schedules.filter((s) => !s.waiting).map((s) => [s.chatId, s]));
  /** A chat's room (rooms.ts): the same-named chats of its sidebar folder, schedules aside. */
  const roomOf = (chat: Chat): Chat[] =>
    chat.listFolderId === null || scheduleByChat.has(chat.id)
      ? []
      : allChats.filter(
          (c) =>
            c.listFolderId === chat.listFolderId &&
            !scheduleByChat.has(c.id) &&
            roomKey(c.title) === roomKey(chat.title),
        );
  const [pinned, setPinned] = useState<{ starred: Chat[]; recent: Chat[] }>({ starred: [], recent: [] });
  const [chats, setChats] = useState<Record<number, Chat[]>>({});
  // Nightport opens on the Brain, its neural core: what's going on, at a glance.
  const [view, showView] = useState<View>({ kind: 'city' });
  /** How many times a page was asked for. */
  const asked = useRef(0);
  const setView = useCallback((next: SetStateAction<View>) => {
    if (typeof next !== 'function') asked.current++;
    showView(next);
  }, []);
  /**
   * For a page with something to load first: called when it is asked for, it gives the way there,
   * which does nothing if I asked for another page meanwhile. A new chat that took a while must not
   * take me off the chat I went to.
   */
  const opening = useCallback(() => {
    const mine = ++asked.current;
    return (next: View) => {
      if (asked.current === mine) showView(next);
    };
  }, []);
  // Settings opens over the page I was on, which stays under it, dimmed: that page is pageView.
  const lastPage = useRef<View>({ kind: 'home' });
  if (view.kind !== 'settings') lastPage.current = view;
  const pageView: View = view.kind === 'settings' ? lastPage.current : view;
  const closeSettings = useCallback(() => setView(lastPage.current), [setView]);
  // A page Get started sent me to: it shows a bar back there until I leave it or put the bar away.
  const [backToGetStarted, setBackToGetStarted] = useState<'artwork' | 'create' | 'notes' | 'orchestrator' | null>(
    null,
  );
  useEffect(() => {
    if (backToGetStarted && pageView.kind !== backToGetStarted) setBackToGetStarted(null);
  }, [pageView.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  // Back and forward through the pages and chats I opened, as in Claude's app (and a browser).
  const history = useRef<{ back: View[]; forward: View[]; moving: boolean; last: View }>({
    back: [],
    forward: [],
    moving: false,
    last: { kind: 'home' },
  });
  const [, setHistoryTick] = useState(0);
  useEffect(() => {
    const h = history.current;
    if (sameView(h.last, view)) {
      h.last = view;
      return;
    }
    if (!h.moving) {
      h.back.push(h.last);
      if (h.back.length > 50) h.back.shift();
      h.forward = [];
    }
    h.moving = false;
    h.last = view;
    setHistoryTick((t) => t + 1);
  }, [view]);
  const [errorState, setErrorState] = useState<{ text: string; seq: number; at: number } | null>(null);
  const error = errorState?.text ?? null;
  const setError = useCallback((msg: string | null) => {
    setErrorState((prev) => (msg ? { text: msg, seq: (prev?.seq ?? 0) + 1, at: Date.now() } : null));
  }, []);
  /** An error I have had time to read goes once I've moved on: another page, or a message that went through. */
  const errorRead = useCallback(
    () => setErrorState((cur) => (cur && Date.now() - cur.at > ERROR_SHOWN_MS ? null : cur)),
    [],
  );
  useEffect(errorRead, [errorRead, view]);
  // Error toasts never time out while I stay where they came up: they go when dismissed, replaced, or left behind.
  const errorToastHandlers = useToastTimer({
    active: Boolean(errorState),
    resetKey: errorState?.seq ?? 0,
    hasUndo: false,
    isError: true,
    durationMs: ERROR_SHOWN_MS,
    onExpire: () => setErrorState(null),
  });
  const [activity, setActivity] = useState<Record<number, ChatActivity>>({});
  const [tasksOpen, setTasksOpen] = useState(false);
  const [tasks, setTasks] = useState<TasksSnapshot>({ turns: [], tasks: [], finished: [] });
  const [usageSummary, setUsageSummary] = useState<UsageSummary | null>(null);

  // The usage line under my name: at start, after a turn ends, and when a new plan reading arrives;
  // for the open chat's Claude account (each account has its own plan).
  const usageAccountRef = useRef<string | null>(null);
  const loadSummary = useCallback(
    () =>
      unwrap(api.usage.summary({ accountId: usageAccountRef.current }))
        .then((s) => {
          setUsageSummary(s);
          return s;
        })
        .catch(() => null),
    [],
  );
  useEffect(() => {
    void loadSummary();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const loadSoon = () => {
      timer ??= setTimeout(() => {
        timer = null;
        void loadSummary();
      }, 250);
    };
    const off = api.chats.onEvent(({ event }) => {
      if ((event.kind === 'busy' && !event.busy) || event.kind === 'plan') loadSoon();
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [loadSummary]);
  // Account & Usage, for one Claude account (undefined: closed).
  const [usageFor, setUsageFor] = useState<string | null | undefined>(undefined);
  /** The usage window opens on Codex's or Gemini's tab when the line showed that model's plan. */
  const [usageTab, setUsageTab] = useState<'codex' | 'gemini' | null>(null);
  /** The usage window, on Claude's page unless another's is named: never on the one I looked at last. */
  const showUsage = (account: string | null, tab: 'codex' | 'gemini' | null) => {
    setUsageTab(tab);
    setUsageFor(account);
  };
  const [palette, setPalette] = useState<Command[] | null>(null);
  // On a phone-width screen the sidebar is a drawer: closed at first, and closed again on each move.
  const narrow = useNarrow();
  const [sidebarOpen, setSidebarOpen] = useState(() => !isNarrow());
  useEffect(() => {
    if (narrow) setSidebarOpen(false);
  }, [narrow, view]);
  const [handoffsWaiting, setHandoffsWaiting] = useState(0);
  // Their projects too, so Needs you can say how many projects are waiting on me.
  const [handoffProjectIds, setHandoffProjectIds] = useState<number[]>([]);

  // Drafts waiting for me, for the sidebar count: on start, and whenever one is proposed or decided.
  const loadHandoffs = useCallback(() => {
    unwrap(api.handoffs.list({ status: 'draft' }))
      .then((l) => {
        setHandoffsWaiting(l.length);
        setHandoffProjectIds(l.map((h) => h.projectId));
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    loadHandoffs();
    return api.chats.onEvent(({ event }) => {
      if (event.kind === 'handoffs') loadHandoffs();
    });
  }, [loadHandoffs]);
  // Deliverables waiting for my review, for the Needs you count: on start, and whenever one changes.
  const [reviewsWaiting, setReviewsWaiting] = useState(0);
  const loadReviews = useCallback(() => {
    unwrap(api.deliverables.list({ status: 'pending' }))
      .then((l) => setReviewsWaiting(l.length))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    loadReviews();
    return api.chats.onEvent(({ event }) => {
      if (event.kind === 'deliverables') loadReviews();
    });
  }, [loadReviews]);

  // The chat on screen, for events that arrive while I'm looking at it (or not).
  const openChatRef = useRef<number | null>(null);

  // What main knows is working, read at start and when the window comes back: events only tell
  // what changed while this page was open (a reload, or one missed, left a working chat dotless).
  useEffect(() => {
    const sync = () =>
      void unwrap(api.chats.activity())
        .then((list) => {
          const now = new Map(list.map((a) => [a.chatId, a]));
          setActivity((prev) => {
            const next: Record<number, ChatActivity> = {};
            let changed = false;
            for (const [id, cur] of Object.entries(prev)) {
              const cid = Number(id);
              const a = now.get(cid);
              const updated: ChatActivity = a
                ? { ...cur, busy: a.busy, waiting: a.waiting }
                : {
                    ...cur,
                    busy: false,
                    waiting: 0,
                    unseen: cur.unseen || (cur.busy && openChatRef.current !== cid),
                  };
              if (
                updated.busy !== cur.busy ||
                updated.waiting !== cur.waiting ||
                Boolean(updated.unseen) !== Boolean(cur.unseen)
              ) {
                changed = true;
              }
              next[cid] = updated;
            }
            for (const a of list) {
              if (!next[a.chatId]) {
                next[a.chatId] = { busy: a.busy, waiting: a.waiting };
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        })
        .catch(() => undefined);
    sync();
    const timer = setInterval(sync, 15_000);
    window.addEventListener('focus', sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', sync);
    };
  }, []);

  // Running, waiting-for-me and finished-while-I-was-elsewhere markers in the sidebar, for every chat.
  useEffect(
    () =>
      api.chats.onEvent(({ chatId, event }) => {
        if (event.kind !== 'busy' && event.kind !== 'permission' && event.kind !== 'permission-resolved') return;
        if (event.kind === 'busy' && event.busy && chatId === openChatRef.current) errorRead();
        setActivity((prev) => {
          const cur = prev[chatId] ?? { busy: false, waiting: 0 };
          const next: ChatActivity =
            event.kind === 'busy'
              ? {
                  busy: event.busy,
                  waiting: event.busy ? cur.waiting : 0,
                  unseen: event.busy ? false : cur.busy && openChatRef.current !== chatId,
                }
              : { ...cur, waiting: Math.max(0, cur.waiting + (event.kind === 'permission' ? 1 : -1)) };
          return { ...prev, [chatId]: next };
        });
      }),
    [errorRead],
  );

  // Tasks: loaded at start, then again shortly after any chat's turn or tasks change (a burst of tool
  // calls makes one load, not one per call).
  const loadTasks = useCallback(() => {
    unwrap(api.tasks.list())
      // Every step of every chat asks: the same answer must not redraw the window.
      .then((next) => setTasks((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next)))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    loadTasks();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = api.chats.onEvent(({ event }) => {
      if (event.kind !== 'tasks') return;
      timer ??= setTimeout(() => {
        timer = null;
        loadTasks();
      }, 120);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [loadTasks]);

  const run = useCallback(async (action: () => Promise<void>) => {
    try {
      setError(null);
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const loadChats = useCallback(async (projectId: number) => {
    const list = await unwrap(api.chats.list({ projectId }));
    setChats((prev) => ({ ...prev, [projectId]: list }));
  }, []);

  const loadProjects = useCallback(async () => {
    const [list, folderList] = await Promise.all([unwrap(api.projects.list()), unwrap(api.projectFolders.list())]);
    setProjects(list);
    setFolders(folderList);
    return list;
  }, []);

  /** The assistant made or moved something: the folders, projects and every project's chats again. */
  const reloadSidebar = useCallback(() => {
    void loadProjects()
      .then((list) => Promise.all(list.map((p) => loadChats(p.id))))
      .catch(() => undefined);
  }, [loadProjects, loadChats]);

  // A setup proposal approved on Needs you made projects, profiles or a crew: show them.
  useEffect(() => {
    const onApplied = () => {
      reloadSidebar();
      void profilesStore.refresh();
    };
    window.addEventListener(SETUP_APPLIED_EVENT, onApplied);
    return () => window.removeEventListener(SETUP_APPLIED_EVENT, onApplied);
  }, [reloadSidebar, profilesStore]);

  const loadPinned = useCallback(async () => {
    setPinned(await unwrap(api.chats.pinned()));
  }, []);

  // At start: projects, folders, Favorites and Recents, and every project's chats (so a collapsed
  // project can show that one of its chats is working, and how many worktree chats it has).
  useEffect(() => {
    void run(async () => {
      const list = await loadProjects();
      await Promise.all([loadPinned(), ...list.map((p) => loadChats(p.id))]);
    });
  }, [run, loadProjects, loadPinned, loadChats]);

  const allChats = useMemo(() => Object.values(chats).flat(), [chats]);
  const chatsById = useMemo(() => new Map(allChats.map((c) => [c.id, c])), [allChats]);
  // Recording mode: every name the window may show, so each gets one stand-in everywhere.
  const recording = useRecording();
  useRecordingNames(
    useMemo(
      () => [
        ...projects.map((p) => p.name),
        ...folders.map((f) => f.name),
        ...allChats.map((c) => c.title),
        ...claudeAccounts.map((a) => a.name),
      ],
      [projects, folders, allChats, claudeAccounts],
    ),
  );
  const chatProject = useMemo(() => Object.fromEntries(allChats.map((c) => [c.id, c.projectId])), [allChats]);
  const chatsKey = allChats.map((c) => `${c.id}:${c.title}`).join('|');
  const chatProjectRef = useRef(chatProject);
  chatProjectRef.current = chatProject;
  const unlistedIds = useRef(new Set<number>());
  useEffect(
    () =>
      api.chats.onEvent(({ chatId, event }) => {
        const projectId = chatProjectRef.current[chatId];
        // A chat made elsewhere (a /helper starting, say): the sidebar picks it up.
        if (projectId === undefined && event.kind === 'busy') {
          // Once each: a huddle's own chats never show in the list, and start a turn every few seconds.
          if (unlistedIds.current.has(chatId)) return;
          unlistedIds.current.add(chatId);
          void loadProjects().then((list) => Promise.all(list.map((p) => loadChats(p.id))));
          return;
        }
        if (event.kind === 'busy' && projectId) void loadChats(projectId);
        // A chat was renamed (named from its first message, say): the sidebar and Recents follow.
        if (event.kind === 'chat') void Promise.all([loadChats(event.chat.projectId), loadPinned()]);
      }),
    [loadProjects, loadChats, loadPinned],
  );

  // Quick-Ask overlay asking the main window to focus a chat it just sent to.
  useEffect(() => {
    if (isRemote || !api.quickAsk?.onFocusChat) return;
    return api.quickAsk.onFocusChat((chatId) => {
      void loadProjects().then((list) => Promise.all([loadPinned(), ...list.map((p) => loadChats(p.id))]));
      setView({ kind: 'chat', chatId });
    });
  }, [loadProjects, loadChats, loadPinned]);

  // Recents: opening a chat is noted, and the list follows.
  const openedChatId = pageView.kind === 'chat' ? pageView.chatId : null;
  openChatRef.current = openedChatId;
  useEffect(() => {
    if (openedChatId === null) return;
    // Opened: whatever finished here has been seen.
    setActivity((prev) =>
      prev[openedChatId]?.unseen ? { ...prev, [openedChatId]: { ...prev[openedChatId]!, unseen: false } } : prev,
    );
    void api.chats.markOpened({ id: openedChatId }).catch(() => undefined);
  }, [openedChatId, loadPinned]);
  // A chat I leave with nothing sent in it (New chat, then away) goes, as if never made. Searching
  // inside a chat isn't leaving it.
  const insideChatId = pageView.kind === 'search' ? (pageView.chatId ?? null) : openedChatId;
  const leftChat = useRef<number | null>(null);
  useEffect(() => {
    const left = leftChat.current;
    leftChat.current = insideChatId;
    if (left === null || left === insideChatId) return;
    // Something half-written in it is worth keeping, and it's found again in the sidebar.
    if (hasStoredDraft(chatDraftKey(left))) return;
    void unwrap(api.chats.discardIfEmpty({ id: left }))
      .then((projectId) => (projectId === null ? undefined : Promise.all([loadChats(projectId), loadPinned()])))
      .catch(() => undefined);
  }, [insideChatId, loadChats, loadPinned]);
  // One in no list (a huddle's own chat, opened from its room) is shown from what opening it read.
  const [unlisted, setUnlisted] = useState<Chat | null>(null);
  const currentChat =
    pageView.kind === 'chat'
      ? (allChats.find((c) => c.id === pageView.chatId) ?? (unlisted?.id === pageView.chatId ? unlisted : undefined))
      : undefined;
  const currentProject = currentChat ? projects.find((p) => p.id === currentChat.projectId) : undefined;
  /** The one chat a search is in (Ctrl+F while reading it). */
  const searchedId = pageView.kind === 'search' ? pageView.chatId : undefined;
  const searchedChat =
    searchedId === undefined
      ? null
      : (chatsById.get(searchedId) ??
        (unlisted?.id === searchedId ? unlisted : { id: searchedId, title: `chat ${searchedId}` }));
  const searchEverywhere = () => {
    if (pageView.kind === 'search' && pageView.chatId !== undefined) sameWordsEverywhere();
    setView({ kind: 'search' });
  };

  // Project mode: the sidebar on one project. Remembered on this PC; a project that's gone leaves it.
  const [scopeId, setScopeId] = useState<number | null>(() => {
    const raw = Number(localStorage.getItem(SCOPE_KEY));
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  });
  const scopeProject = scopeId === null ? null : (projects.find((p) => p.id === scopeId) ?? null);
  const setScope = useCallback((id: number | null) => {
    setScopeId(id);
    if (id === null) localStorage.removeItem(SCOPE_KEY);
    else localStorage.setItem(SCOPE_KEY, String(id));
  }, []);
  // Each project's workspace profile (Mobile app, Game / Steam, ...), from Settings.
  const [projectProfiles, setProjectProfiles] = useState<Record<string, ProjectProfileId>>({});
  useEffect(() => {
    void unwrap(api.settings.get())
      .then((s) => setProjectProfiles(s.projectProfiles ?? {}))
      .catch(() => undefined);
  }, [view.kind]);
  const profileOf = (projectId: number): ProjectProfileId | null => projectProfiles[String(projectId)] ?? null;
  const profileTitle = (projectId: number): string | null => {
    const id = profileOf(projectId);
    return id ? (PROJECT_PROFILES.find((d) => d.id === id)?.title ?? null) : null;
  };
  const scopeShips = (id: number) => {
    const prof = profileOf(id);
    return prof === 'mobile' || prof === 'game';
  };
  useEffect(() => {
    if (scopeId !== null && projects.length > 0 && !projects.some((p) => p.id === scopeId)) setScope(null);
  }, [projects, scopeId, setScope]);
  useEffect(() => {
    if (scopeId !== null) void loadChats(scopeId).catch(() => undefined);
  }, [scopeId, loadChats]);
  const [peekingChat, setPeekingChat] = useState<ChatCandidate | null>(null);
  const allChatCandidates = useMemo(() => {
    // Each with what tells same-named chats apart in Broadcast: its account or profile, branch and state.
    const byId = new Map(
      Object.values(chats)
        .flat()
        .map((c) => [c.id, c]),
    );
    const accountName = (id: string | null) =>
      claudeAccounts.length > 1 ? (claudeAccounts.find((a) => (id ? a.id === id : a.isDefault))?.name ?? null) : null;
    return buildChatCandidates(projects, folders, chats, profilesStore.profiles).map((cand) => {
      const c = byId.get(cand.chatId);
      const at = c?.activeAt ?? c?.createdAt ?? null;
      return {
        ...cand,
        account: cand.profileName ?? (c?.provider === 'claude' ? accountName(c.claudeAccount) : null),
        branch: c?.branch ?? null,
        busy: Boolean(activity[cand.chatId]?.busy),
        lastAt: at ? Date.parse(/[TZ]/.test(at) ? at : `${at.replace(' ', 'T')}Z`) : null,
      };
    });
  }, [projects, folders, chats, profilesStore.profiles, claudeAccounts, activity]);
  const currentChatFolderName = useMemo(() => {
    if (!currentChat || currentChat.listFolderId === null) return null;
    return folders.find((f) => f.id === currentChat.listFolderId)?.name ?? null;
  }, [currentChat, folders]);
  // The usage line follows the open chat's account; one with no reading yet is asked once.
  const usageAccount = currentChat?.provider === 'claude' ? (currentChat.claudeAccount ?? null) : null;
  usageAccountRef.current = usageAccount;
  useEffect(() => {
    void loadSummary().then((s) => {
      if (s && !s.plan && usageAccount)
        void unwrap(api.usage.plan({ refresh: false, accountId: usageAccount }))
          .then(() => loadSummary())
          .catch(() => undefined);
    });
  }, [usageAccount, loadSummary]);
  // In a Codex or Gemini chat the line shows that model's plan, as its own tool reports it: when
  // the chat opens and after each of its turns.
  const usageOther =
    currentChat?.provider === 'codex' || currentChat?.provider === 'gemini' ? currentChat.provider : null;
  const [otherPlan, setOtherPlan] = useState<{ provider: 'codex' | 'gemini'; plan: PlanUsage | null } | null>(null);
  useEffect(() => {
    if (!usageOther) return;
    let live = true;
    const load = () =>
      void unwrap(api.providers.limits({ provider: usageOther }))
        .then((plan) => live && setOtherPlan({ provider: usageOther, plan }))
        .catch(() => live && setOtherPlan({ provider: usageOther, plan: null }));
    load();
    const off = api.chats.onEvent(({ chatId, event }) => {
      if (chatId === currentChat?.id && event.kind === 'busy' && !event.busy) load();
    });
    return () => {
      live = false;
      off();
    };
  }, [usageOther, currentChat?.id]);
  const shownUsage: UsageSummary | null =
    usageOther && otherPlan?.provider === usageOther && otherPlan.plan?.available && usageSummary
      ? { today: usageSummary.today, plan: otherPlan.plan, account: usageOther === 'codex' ? 'Codex' : 'Gemini' }
      : usageSummary;

  /** One step back or forward, past chats that are gone since (archived, deleted, left empty). */
  const go = (dir: 'back' | 'forward') => {
    const h = history.current;
    const from = dir === 'back' ? h.back : h.forward;
    const to = dir === 'back' ? h.forward : h.back;
    while (from.length) {
      const next = from.pop()!;
      if (next.kind === 'chat' && !allChats.some((c) => c.id === next.chatId)) continue;
      to.push(h.last);
      h.moving = true;
      setView(next);
      return;
    }
    setHistoryTick((t) => t + 1);
  };
  const goRef = useRef(go);
  goRef.current = go;
  // Alt+Left and Alt+Right, and a mouse's back and forward buttons.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      goRef.current(e.key === 'ArrowLeft' ? 'back' : 'forward');
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      goRef.current(e.button === 3 ? 'back' : 'forward');
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mouseup', onMouse);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mouseup', onMouse);
    };
  }, []);

  const addProject = () =>
    run(async () => {
      const folder = await unwrap(api.projects.pickFolder());
      if (!folder) return;
      const project = await unwrap(api.projects.add({ path: folder }));
      await loadProjects();
      await loadChats(project.id);
    });

  const createFolder = (name: string, withChat?: Chat) =>
    run(async () => {
      const folder = await unwrap(api.projectFolders.create({ name }));
      if (withChat) {
        await unwrap(api.chats.setListFolder({ chatId: withChat.id, folderId: folder.id }));
        await loadChats(withChat.projectId);
      }
      await loadProjects();
    });
  /** Files a chat in a folder of mine, or takes it out; where it works doesn't change. */
  const moveChat = (chat: Chat, folderId: number | null) =>
    run(async () => {
      await unwrap(api.chats.setListFolder({ chatId: chat.id, folderId }));
      await Promise.all([loadChats(chat.projectId), loadPinned()]);
      const f = folders.find((x) => x.id === folderId);
      if (f?.collapsed) {
        setFolders((prev) => prev.map((x) => (x.id === f.id ? { ...x, collapsed: false } : x)));
        await unwrap(api.projectFolders.setCollapsed({ id: f.id, collapsed: false }));
      }
    });
  const placeChat = (chat: Chat, folderId: number, beforeId: number | null) =>
    run(async () => {
      await unwrap(api.chats.place({ chatId: chat.id, folderId, beforeId }));
      await Promise.all([loadChats(chat.projectId), loadPinned()]);
      const f = folders.find((x) => x.id === folderId);
      if (f?.collapsed) {
        setFolders((prev) => prev.map((x) => (x.id === f.id ? { ...x, collapsed: false } : x)));
        await unwrap(api.projectFolders.setCollapsed({ id: f.id, collapsed: false }));
      }
    });
  const moveFolder = (id: number, beforeId: number | null) =>
    run(async () => {
      // Shown at once, then saved.
      setFolders((prev) => {
        const moving = prev.find((f) => f.id === id);
        if (!moving) return prev;
        const rest = prev.filter((f) => f.id !== id);
        const at = beforeId === null ? rest.length : rest.findIndex((f) => f.id === beforeId);
        rest.splice(at < 0 ? rest.length : at, 0, moving);
        return rest;
      });
      await unwrap(api.projectFolders.move({ id, beforeId }));
      await loadProjects();
    });
  const renameFolder = (folder: ProjectFolder, name: string) =>
    run(async () => {
      await unwrap(api.projectFolders.rename({ id: folder.id, name }));
      await loadProjects();
    });
  const colorFolder = (folder: ProjectFolder, color: string | null) =>
    run(async () => {
      const next = await unwrap(api.projectFolders.setColor({ id: folder.id, color }));
      setFolders((prev) => prev.map((f) => (f.id === next.id ? next : f)));
    });
  const addTrio = (folder: ProjectFolder) =>
    run(async () => {
      const made = await unwrap(api.projectFolders.addTrio({ id: folder.id }));
      await Promise.all([...new Set(made.map((c) => c.projectId))].map((p) => loadChats(p)));
      await loadPinned();
      if (folder.collapsed) {
        setFolders((prev) => prev.map((f) => (f.id === folder.id ? { ...f, collapsed: false } : f)));
        await unwrap(api.projectFolders.setCollapsed({ id: folder.id, collapsed: false }));
      }
    });
  const addCrewToFolder = (folder: ProjectFolder, crew: Crew) =>
    run(async () => {
      const show = opening();
      const inside = Object.values(chats)
        .flat()
        .filter((c) => c.listFolderId === folder.id);
      const votes = new Map<number, number>();
      for (const c of inside) votes.set(c.projectId, (votes.get(c.projectId) ?? 0) + 1);
      const top = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
      const pid = top ?? currentProject?.id ?? (await unwrap(api.projects.general())).id;
      const made: Chat[] = [];
      let leadChat: Chat | null = null;
      for (const profileId of crew.profileIds) {
        if (!profilesStore.profileById.has(profileId)) continue;
        const teamRole = crew.roles?.[profileId] ?? null;
        const c = await unwrap(api.chats.create({ projectId: pid, profileId, ...(teamRole ? { teamRole } : {}) }));
        await unwrap(api.chats.setListFolder({ chatId: c.id, folderId: folder.id }));
        made.push(c);
        if (crew.leadProfileId && profileId === crew.leadProfileId) leadChat = c;
      }
      await loadProjects();
      await loadChats(pid);
      await loadPinned();
      if (folder.collapsed) {
        setFolders((prev) => prev.map((f) => (f.id === folder.id ? { ...f, collapsed: false } : f)));
        await unwrap(api.projectFolders.setCollapsed({ id: folder.id, collapsed: false }));
      }
      const open = leadChat ?? made[0];
      if (open) show({ kind: 'chat', chatId: open.id });
    });
  const newProfileChat = (projectId: number | null, profileId: string, title?: string, folderId?: number | null) =>
    run(async () => {
      const show = opening();
      const pid = projectId ?? (await unwrap(api.projects.general())).id;
      if (projectId === null) await loadProjects();
      const chat = await unwrap(
        api.chats.create({
          projectId: pid,
          profileId,
          ...(title ? { title } : {}),
        }),
      );
      if (folderId) await unwrap(api.chats.setListFolder({ chatId: chat.id, folderId }));
      await loadChats(pid);
      show({ kind: 'chat', chatId: chat.id });
    });
  const deleteFolder = (folder: ProjectFolder) =>
    run(async () => {
      const inside = Object.values(chats)
        .flat()
        .filter((c) => c.listFolderId === folder.id).length;
      if (
        inside > 0 &&
        !(await confirmDialog({
          title: `Delete the folder "${recording.redactor.name(folder.name)}"?`,
          body: `Its ${inside === 1 ? 'chat stays' : `${inside} chats stay`}, out of any folder. The folder's name, color and order can't be brought back.`,
          confirm: 'Delete folder',
          danger: true,
        }))
      )
        return;
      // Its huddle room has no folder to show any more.
      setView((v) =>
        v.kind === 'huddle' && v.chatId === undefined && v.folderId === folder.id ? { kind: 'home' } : v,
      );
      await unwrap(api.projectFolders.remove({ id: folder.id }));
      await loadProjects();
    });
  const toggleFolder = (folder: ProjectFolder) =>
    run(async () => {
      setFolders((prev) => prev.map((f) => (f.id === folder.id ? { ...f, collapsed: !f.collapsed } : f)));
      await unwrap(api.projectFolders.setCollapsed({ id: folder.id, collapsed: !folder.collapsed }));
    });
  /** From Ctrl+K: opens the folder in the sidebar and puts focus on it. */
  const showFolder = (folder: ProjectFolder) =>
    run(async () => {
      setSidebarOpen(true);
      if (folder.collapsed) {
        setFolders((prev) => prev.map((f) => (f.id === folder.id ? { ...f, collapsed: false } : f)));
        await unwrap(api.projectFolders.setCollapsed({ id: folder.id, collapsed: false }));
      }
      requestAnimationFrame(() => {
        const toggle = document.querySelector<HTMLElement>(`[data-testid="folder-toggle-${folder.id}"]`);
        toggle?.scrollIntoView({ block: 'nearest' });
        toggle?.focus();
      });
    });

  /** A new chat in a project, or (null) in Chats, for one that isn't about a project; filed in folderId. */
  const newChat = (
    projectId: number | null,
    worktree: boolean,
    /** null: no choice made, so the first model profile (public edition) or Claude. */
    wanted: ProviderId | null,
    claudeAccount?: string,
    title?: string,
    folderId?: number | null,
    /** Like another chat: its model profile, or its Codex account. */
    like?: { profileId?: string | null; codexAccount?: string | null },
  ) => {
    if (like?.profileId && !worktree) return newProfileChat(projectId, like.profileId, title, folderId);
    // A worktree, or a model named from another chat's menu, is what I asked for: never swapped.
    const unsaid = wanted === null || wanted === 'api';
    const provider: ProviderId = unsaid ? 'claude' : wanted;
    if (unsaid && !worktree && profilesStore.edition === 'public' && profilesStore.profiles.length > 0) {
      return newProfileChat(projectId, profilesStore.profiles[0]!.id, title, folderId);
    }
    return run(async () => {
      const show = opening();
      const pid = projectId ?? (await unwrap(api.projects.general())).id;
      if (projectId === null) await loadProjects();
      const chat = await unwrap(
        api.chats.create({
          projectId: pid,
          worktree,
          provider,
          ...(claudeAccount ? { claudeAccount } : {}),
          ...(provider === 'codex' && like?.codexAccount ? { codexAccount: like.codexAccount } : {}),
          ...(title ? { title } : {}),
        }),
      );
      if (folderId) await unwrap(api.chats.setListFolder({ chatId: chat.id, folderId }));
      await loadChats(pid);
      show({ kind: 'chat', chatId: chat.id });
    });
  };

  /**
   * Settings, at one part of it (an element's id): SettingsPane switches to the section that holds
   * the anchor, scrolls there, flashes the setting box, and focuses its control.
   */
  const openSettingsAt = (id: string) => {
    setSettingsAnchor((cur) => ({ id, nonce: (cur?.nonce ?? 0) + 1 }));
    setView({ kind: 'settings' });
  };

  const renameChat = (chat: Chat, title: string) =>
    run(async () => {
      await unwrap(api.chats.rename({ id: chat.id, title }));
      await Promise.all([loadChats(chat.projectId), loadPinned()]);
    });

  /** What the sidebar's right-click menu on a chat does. */
  const chatAction = (chat: Chat, action: ChatAction, title?: string) => {
    if (action === 'rename' && title) void renameChat(chat, title);
    else if (action === 'star' || action === 'unstar')
      void run(async () => {
        await unwrap(api.chats.setStarred({ id: chat.id, starred: action === 'star' }));
        await Promise.all([loadChats(chat.projectId), loadPinned()]);
      });
    else if (action === 'reveal')
      void unwrap(api.chatFiles.reveal({ chatId: chat.id })).catch((e: unknown) => setError(String(e)));
    else if (action === 'archive') void archiveChat(chat);
    else if (action === 'delete') void deleteChat(chat);
  };

  /** Work in a worktree chat that goes with its worktree: files with changes, commits not merged. */
  const worktreeLosses = (chat: Chat, check: ArchiveCheck) =>
    check.isWorktree
      ? [
          { label: 'Uncommitted changes', items: check.uncommitted },
          {
            label: `Commits not merged into ${chat.baseBranch ?? 'the base'}`,
            items: check.unmerged.map((c) => `${c.sha.slice(0, 7)} ${c.subject}`),
          },
        ].filter((l) => l.items.length > 0)
      : [];

  // Archived just now: Undo toast stays until Undo is clicked, Dismissed, replaced, or Escape is pressed (never auto-hides).
  const [undo, setUndo] = useState<Chat | null>(null);
  useEffect(() => {
    if (!undo && !errorState) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (distill || hivemindModal || broadcastOpen || peekingChat || showConnectAIs || onboardingOpen) return;
      // Settings is a dialog too, but an error over it takes Escape first (SettingsPane leaves it).
      if (
        document.querySelector(
          '[role="dialog"]:not([data-testid="settings-pane"]), [role="menu"], [role="listbox"], dialog[open]',
        )
      )
        return;
      if (undo) {
        setUndo(null);
      } else if (errorState) {
        setErrorState(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, errorState, distill, hivemindModal, broadcastOpen, peekingChat, showConnectAIs, onboardingOpen]);

  /**
   * Archives at once: it can be restored. Only a worktree chat with work that would go with its
   * worktree (uncommitted changes, commits not merged) asks first, since that work can't come back.
   */
  const archiveChat = (given: Chat) =>
    run(async () => {
      // The chat as the sidebar has it now (a pane can hold one from before a rename).
      const chat = allChats.find((c) => c.id === given.id) ?? given;
      const losses = worktreeLosses(chat, await unwrap(api.chats.archiveCheck({ id: chat.id })));
      if (
        losses.length &&
        !(await confirmDialog({
          title: `Archive "${chat.title}"?`,
          body: `Archiving deletes its worktree and branch ${chat.branch ?? ''}. Restoring brings the chat back, but not this work.`,
          lists: losses,
          confirm: 'Archive and lose this work',
          danger: true,
        }))
      )
        return;
      await unwrap(api.chats.archive({ id: chat.id }));
      if (openChatRef.current === chat.id) setView({ kind: 'home' });
      await Promise.all([loadChats(chat.projectId), loadPinned()]);
      setUndo(chat);
    });

  const undoArchive = (chat: Chat) =>
    run(async () => {
      const show = opening();
      setUndo(null);
      await unwrap(api.chats.restore({ id: chat.id }));
      await Promise.all([loadChats(chat.projectId), loadPinned()]);
      show({ kind: 'chat', chatId: chat.id });
    });

  /** Deletes for good, after asking: its messages leave Nightport, its folder goes to the Recycle Bin. */
  const deleteChat = (given: Chat) =>
    run(async () => {
      // The chat as the sidebar has it now (a pane can hold one from before a rename).
      const chat = allChats.find((c) => c.id === given.id) ?? given;
      const losses = worktreeLosses(chat, await unwrap(api.chats.archiveCheck({ id: chat.id })));
      const ok = await confirmDialog({
        title: `Delete "${chat.title}"?`,
        body:
          "Its messages leave Nightport and can't be brought back. Its folder, with the transcript and any files, goes to the Recycle Bin." +
          (chat.branch ? ` Its worktree and branch ${chat.branch} are deleted too.` : ''),
        lists: losses,
        confirm: 'Delete chat',
        danger: true,
      });
      if (!ok) return;
      await unwrap(api.chats.deleteForever({ id: chat.id }));
      if (openChatRef.current === chat.id) setView({ kind: 'home' });
      if (undo?.id === chat.id) setUndo(null);
      await Promise.all([loadChats(chat.projectId), loadPinned()]);
    });

  /** The next chat waiting for my answer, else one that finished while I was elsewhere. */
  const nextForMe = () => {
    const at = (id: number) => chatsById.get(id)?.activeAt ?? '';
    const of = (pick: (a: ChatActivity) => boolean) =>
      Object.entries(activity)
        .filter(([id, a]) => pick(a) && Number(id) !== openedChatId && chatsById.has(Number(id)))
        .map(([id]) => Number(id))
        .sort((x, y) => at(x).localeCompare(at(y)));
    const next = of((a) => a.waiting > 0)[0] ?? of((a) => Boolean(a.unseen) && !a.busy)[0];
    if (next !== undefined) openChat(next);
  };

  const openPalette = () => {
    // What is loaded shows at once; then the same read fresh, so nothing made a moment ago is missing.
    setPalette(paletteCommands(projects, folders, chats));
    void run(async () => {
      const [list, folderList] = await Promise.all([unwrap(api.projects.list()), unwrap(api.projectFolders.list())]);
      const fresh = await Promise.all(
        list.map(async (p) => [p.id, await unwrap(api.chats.list({ projectId: p.id }))] as const),
      );
      setPalette((cur) => cur && paletteCommands(list, folderList, Object.fromEntries(fresh)));
    });
  };

  /** Ctrl+K's rows: my chats, the last used first, then what I do most, then the rest. */
  const paletteCommands = (
    projects: Project[],
    folderList: ProjectFolder[],
    chatsOf: Record<number, Chat[]>,
  ): Command[] => {
    const lastUsed = (c: Chat) =>
      [c.openedAt, c.activeAt, c.createdAt].reduce<string>((m, x) => (x && x > m ? x : m), '');
    const all = projects
      .flatMap((p) => (chatsOf[p.id] ?? []).map((c) => ({ p, c })))
      .sort((x, y) => lastUsed(y.c).localeCompare(lastUsed(x.c)));
    const chatRow = ({ p, c }: (typeof all)[number]): Command => ({
      id: `chat-${c.id}`,
      label: c.title,
      hint: `${p.name}, ${MODEL_NAMES[c.provider]}`,
      provider: c.provider,
      run: () =>
        void run(async () => {
          const show = opening();
          await loadChats(p.id);
          show({ kind: 'chat', chatId: c.id });
        }),
    });
    const newIn = (p: Project): Command => ({
      id: `new-${p.id}`,
      label: `New chat in ${p.name}`,
      run: () => void newChat(p.id, false, null),
    });
    const elsewhere = all.filter(({ c }) => c.id !== currentChat?.id);
    return [
      ...elsewhere.slice(0, 5).map(chatRow),
      {
        id: 'next-for-me',
        label: 'Next chat waiting for you, or finished',
        hint: 'Ctrl+Shift+A',
        run: nextForMe,
      },
      ...(currentChat
        ? projects.filter((p) => p.id === currentChat.projectId).map((p) => ({ ...newIn(p), hint: 'Ctrl+N' }))
        : []),
      { id: 'search', label: 'Search all chats', hint: 'Ctrl+Shift+F', run: () => setView({ kind: 'search' }) },
      { id: 'notes', label: 'Notes', run: () => setView({ kind: 'notes' }) },
      { id: 'skills', label: 'Skills: make or edit how a model does a task', run: () => setView({ kind: 'skills' }) },
      { id: 'folder', label: 'Open the Nightport folder', run: () => void api.app.openFolder() },
      {
        id: 'about-me',
        label: 'Edit about me (every model reads it)',
        run: () => void run(() => unwrap(api.vault.editMemory({ file: 'about-me' })).then(() => undefined)),
      },
      {
        id: 'rules',
        label: 'Edit my rules (every model reads them)',
        run: () => void run(() => unwrap(api.vault.editMemory({ file: 'rules' })).then(() => undefined)),
      },
      { id: 'settings', label: 'Settings', hint: 'Ctrl+,', run: () => setView({ kind: 'settings' }) },
      {
        id: 'recording',
        label: recording.state.on
          ? 'Recording mode: turn off (show real names again)'
          : 'Recording mode: turn on (hide names, paths and accounts for a screenshot or video)',
        run: () => void recording.set({ on: !recording.state.on }).catch((e) => setError(String(e))),
      },
      ...(isRemote
        ? []
        : [
            {
              id: 'broadcast',
              label: 'Broadcast: send one message to several chats',
              run: () => setBroadcastOpen(true),
            },
          ]),
      {
        id: 'get-started',
        label: 'Get started: what you have, and who does what',
        run: () => setView({ kind: 'getStarted' }),
      },
      {
        id: 'mcp',
        label: 'Tool servers, also called MCP servers (add, test, manage)',
        run: () => openSettingsAt('mcp-servers'),
      },
      { id: 'account-usage', label: 'Account & Usage (your Claude plan)', run: () => showUsage(usageAccount, null) },
      { id: 'usage-page', label: 'Usage: tokens and cost by model', run: () => setView({ kind: 'usage' }) },
      ...(profilesStore.edition === 'private'
        ? [
            {
              id: 'lab-claude',
              label: 'Lab AI in Claude chats (turn on or off)',
              run: () => openSettingsAt('lab-for-claude'),
            },
          ]
        : []),
      {
        id: 'sidebar',
        label: sidebarOpen ? 'Hide the sidebar' : 'Show the sidebar',
        hint: 'Ctrl+B',
        run: () => setSidebarOpen((open) => !open),
      },
      ...(currentChat
        ? [
            {
              id: 'chat-folder',
              label: "Open this chat's folder",
              run: () => void unwrap(api.chatFiles.reveal({ chatId: currentChat.id })).catch(() => undefined),
            },
            {
              id: 'stop',
              label: 'Stop the current chat',
              hint: 'Esc',
              run: () => void api.chats.interrupt({ chatId: currentChat.id }),
            },
          ]
        : []),
      ...projects.filter((p) => p.id !== currentChat?.projectId).map(newIn),
      ...folderList.map((f) => {
        const count = all.filter(({ c }) => c.listFolderId === f.id).length;
        return {
          id: `folder-${f.id}`,
          label: `${f.name} (folder)`,
          hint: count === 1 ? '1 chat' : `${count} chats`,
          run: () => void showFolder(f),
        };
      }),
      ...projects.map((p) => ({
        id: `newwt-${p.id}`,
        label: `New worktree chat in ${p.name}`,
        run: () => void newChat(p.id, true, 'claude'),
      })),
      ...elsewhere.slice(5).map(chatRow),
      ...all.filter(({ c }) => c.id === currentChat?.id).map(chatRow),
    ];
  };

  // Keyboard shortcuts. Ctrl+K palette, Ctrl+N new chat, Ctrl+F search this chat (Ctrl+Shift+F all), Ctrl+, settings,
  // Ctrl+B sidebar, Ctrl+Shift+A the next chat waiting for me.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      if (k === 'k' && palette) {
        e.preventDefault();
        setPalette(null);
        return;
      }
      // Not from under an open dialog (Settings is a page of its own, over the last one).
      if (document.querySelector('dialog:modal, [aria-modal="true"]:not([data-testid="settings-pane"])')) return;
      if (k === 'k') {
        e.preventDefault();
        openPalette();
      } else if (k === 'a' && e.shiftKey) {
        e.preventDefault();
        nextForMe();
      } else if (k === 'n' && !e.shiftKey) {
        e.preventDefault();
        void newChat(currentChat?.projectId ?? null, false, null);
      } else if (k === 'f') {
        // Ctrl+F searches the chat I'm reading (all of them, from any other page, and pressed again);
        // Ctrl+Shift+F always searches all of them. Settings has its own search box for Ctrl+F.
        if (view.kind === 'settings' && !e.shiftKey) return;
        e.preventDefault();
        if (!e.shiftKey && view.kind === 'chat' && currentChat) setView({ kind: 'search', chatId: currentChat.id });
        else searchEverywhere();
      } else if (k === ',') {
        e.preventDefault();
        setView({ kind: 'settings' });
      } else if (k === 'b' && !e.shiftKey) {
        e.preventDefault();
        setSidebarOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // An open chat fills the top bar itself (its project, title and actions), and every other page
  // has its own heading, so the top bar names only the City.
  const location: Location | null =
    pageView.kind === 'home'
      ? { icon: 'home', label: scopeProject ? `${recording.redactor.name(scopeProject.name)} · Overview` : 'Home' }
      : pageView.kind === 'city'
        ? { icon: 'city', label: 'Brain' }
        : pageView.kind === 'huddle'
          ? { icon: 'opinion', label: 'Huddle' }
          : pageView.kind === 'crew'
            ? { icon: 'users', label: 'Crew' }
            : pageView.kind === 'ship'
              ? { icon: 'shield', label: 'Ship / Store' }
              : null;

  const openChat = (chatId: number) =>
    void run(async () => {
      const show = opening();
      const chat = allChats.find((c) => c.id === chatId);
      if (chat) {
        await loadChats(chat.projectId);
      } else {
        const snap = await unwrap(api.chats.snapshot({ chatId, tail: 1 }));
        await loadProjects();
        await loadChats(snap.chat.projectId);
        setUnlisted(snap.chat);
      }
      show({ kind: 'chat', chatId });
    });

  /** Opens a chat in a project, loading that project's chats first (from a card, a route, a handoff). */
  const openChatIn = (projectId: number, chatId: number, messageId?: number) =>
    void run(async () => {
      const show = opening();
      await loadChats(projectId);
      show({ kind: 'chat', chatId, focusMessageId: messageId });
    });

  // New chat goes to the project I'm in; anywhere else, to Chats.
  const newChatProject = currentProject ?? null;

  // Chats whose model is working, and chats waiting for my OK, for the City. Kept
  // stable while nothing changes, so their views don't redo work on every render.
  const busyKey = Object.entries(activity)
    .filter(([, a]) => a.busy)
    .map(([id]) => id)
    .join(',');
  const waitingKey = Object.entries(activity)
    .filter(([, a]) => a.waiting > 0)
    .map(([id]) => id)
    .join(',');
  const busyChatIds = useMemo(() => (busyKey ? busyKey.split(',').map(Number) : []), [busyKey]);
  // The sidebar's markers, with each chat's subagents and commands still running after its turn.
  const sidebarActivity = useMemo(() => {
    if (!tasks.tasks.length) return activity;
    const next: Record<number, ChatActivity> = { ...activity };
    for (const t of tasks.tasks) {
      const cur = next[t.chatId] ?? { busy: false, waiting: 0 };
      next[t.chatId] = { ...cur, background: (cur.background ?? 0) + 1 };
    }
    return next;
  }, [activity, tasks.tasks]);
  const waitingChatIds = useMemo(() => (waitingKey ? waitingKey.split(',').map(Number) : []), [waitingKey]);
  // Needs you: every chat's waiting cards plus the deliverables waiting for my review.
  const cardsWaiting = Object.values(activity).reduce((n, a) => n + a.waiting, 0);
  // Huddles whose rounds are over wait for me too: end them, or keep talking.
  const huddlesWaiting = useMemo(() => huddleList.filter((h) => h.ready), [huddleList]);
  const needsYou = cardsWaiting + reviewsWaiting + huddlesWaiting.length;
  const openHuddle = (h: HuddleSummary) =>
    setView(
      h.chatId !== null
        ? { kind: 'huddle', folderId: 0, chatId: h.chatId, huddleId: h.id }
        : { kind: 'huddle', folderId: h.folderId, huddleId: h.id },
    );
  const openApprovals = () => {
    // Handoffs first, then Needs you (cards and reviews), then notes waiting.
    const asking = Object.entries(activity).find(([, a]) => a.waiting > 0);
    if (handoffsWaiting > 0) setView({ kind: 'needs' });
    else if (reviewsWaiting > 0) setView({ kind: 'needs' });
    else if (asking) openChat(Number(asking[0]));
    else if (huddlesWaiting.length > 0) setView({ kind: 'needs' });
    else setView({ kind: 'notes' });
  };

  /** A page the assistant asked to show. */
  const openAssistantPage = (page: string) => {
    if (page === 'home') setView({ kind: 'home' });
    else if (page === 'needs') setView({ kind: 'needs' });
    else if (page === 'notes') setView({ kind: 'notes' });
    else if (page === 'skills') setView({ kind: 'skills' });
    else if (page === 'assets') setView({ kind: 'artwork' });
    else if (page === 'brain') setView({ kind: 'city' });
    else if (page === 'usage') setView({ kind: 'usage' });
    else if (page === 'reminders') setView({ kind: 'reminders' });
    else if (page === 'settings') setView({ kind: 'settings' });
    else if (page === 'tools') openSettingsAt('mcp-servers');
    else if (page === 'tasks') setTasksOpen(true);
  };

  /** The apps at the top of the sidebar, with their counts. */
  const sidebarPages: { page: SidebarPage; count?: number; pressed?: boolean }[] = [
    { page: 'home' },
    // Work a model wants to pass on waits on me too: it counts, and shows, in Needs you.
    { page: 'needs', count: needsYou + handoffsWaiting },
    { page: 'artwork' },
    { page: 'city' },
    // What goes into a chat later; a schedule a chat or the assistant asked for waits on me there.
    { page: 'reminders', count: schedules.filter((s) => s.waiting).length },
    // Search is the magnifier at the top; notes, skills and usage limits are in Settings (the
    // models use those more than I do).
  ];
  const openPage = (page: SidebarPage) => {
    if (
      page === 'home' ||
      page === 'orchestrator' ||
      page === 'artwork' ||
      page === 'create' ||
      page === 'needs' ||
      page === 'search' ||
      page === 'notes' ||
      page === 'handoffs' ||
      page === 'usage' ||
      page === 'reminders' ||
      page === 'skills' ||
      page === 'city'
    )
      setView({ kind: page });
    else if (page === 'tasks') setTasksOpen((open) => !open);
  };

  const nav = {
    sidebarOpen,
    onToggleSidebar: () => setSidebarOpen(!sidebarOpen),
    canBack: history.current.back.length > 0,
    canForward: history.current.forward.length > 0,
    onBack: () => go('back'),
    onForward: () => go('forward'),
  };

  const chatHotlinkMap = useMemo(() => new Map(allChatCandidates.map((c) => [c.chatId, c])), [allChatCandidates]);
  const chatHotlinkCtx = useMemo(
    () => ({
      lookup: (id: number) => chatHotlinkMap.get(id) ?? null,
      open: (target: ChatCandidate) => {
        setPeekingChat(null);
        openChatIn(target.projectId, target.chatId);
      },
      peek: (target: ChatCandidate) => setPeekingChat(target),
    }),
    [chatHotlinkMap, openChatIn],
  );

  return (
    <AppLinks hotlinks={chatHotlinkCtx} onError={setError}>
      <div
        className={`app ${sidebarOpen ? '' : 'sidebar-hidden'} ${tasksOpen ? 'tasks-open' : ''} ${narrow ? 'narrow' : ''}`}
      >
        {narrow && sidebarOpen && (
          <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} data-testid="sidebar-backdrop" />
        )}
        <ConfirmHost />
        <MainProcessAsks />
        <TextMenu />
        {usageFor !== undefined && (
          <AccountUsageDialog accountId={usageFor} tab={usageTab} onClose={() => setUsageFor(undefined)} />
        )}
        {palette && <CommandPalette commands={palette} onClose={() => setPalette(null)} />}
        <WindowBar
          {...nav}
          onOpenPalette={openPalette}
          onBeforeControl={view.kind === 'settings' ? closeSettings : undefined}
          lead={
            <ProjectSwitcher
              projects={projects}
              scope={scopeProject}
              profileTitle={profileTitle}
              onScope={(id) => {
                setScope(id);
                if (id !== null) setView({ kind: 'crew' });
                else if (view.kind === 'crew' || view.kind === 'ship') setView({ kind: 'home' });
              }}
            />
          }
          center={
            !isRemote && (
              <AssistantBar
                edition={profilesStore.edition}
                profiles={profilesStore.profiles}
                onOpenChat={openChatIn}
                onOpenPage={openAssistantPage}
                onChanged={reloadSidebar}
                onError={setError}
              />
            )
          }
          end={
            <>
              {!recording.state.on && !isRemote && (
                <button
                  type="button"
                  className="small rec-toggle"
                  aria-label="Turn on recording mode: hide names, paths and accounts"
                  onClick={() => void recording.set({ on: true }).catch((e) => setError(String(e)))}
                  title="Recording mode: hides names, paths and accounts while you record or share your screen"
                  data-testid="recording-toggle"
                >
                  <span className="recording-dot" aria-hidden="true" />
                  <span className="btn-label">Rec</span>
                </button>
              )}
              {recording.state.on && (
                <button
                  type="button"
                  className="recording-pill"
                  aria-label="Recording mode is on: names, paths and accounts are hidden. Turn it off."
                  onClick={() => void recording.set({ on: false }).catch((e) => setError(String(e)))}
                  title="Names, paths and accounts are hidden. Click to show them again."
                  data-testid="recording-pill"
                >
                  <span className="recording-dot" aria-hidden="true" />
                  <span className="btn-label">Recording mode</span>
                </button>
              )}
              {!isRemote && (
                <button
                  type="button"
                  className={`ghost small tasks-top broadcast-top ${broadcastOpen ? 'active' : ''}`}
                  aria-label="Broadcast: send one message to several chats"
                  onClick={() => setBroadcastOpen(true)}
                  title="Broadcast: send one message to several chats"
                  data-testid="broadcast-button"
                >
                  <Icon name="send" size={14} />
                  <span className="btn-label">Broadcast</span>
                </button>
              )}
              {/* Tasks, at the top right: what's running in every chat, its subagents, and today's finished work. */}
              <button
                type="button"
                className={`ghost small tasks-top ${tasksOpen ? 'active' : ''}`}
                aria-pressed={tasksOpen}
                onClick={() => setTasksOpen((open) => !open)}
                title="What's running in every chat (and its subagents), and what finished today"
                data-testid="tasks-button"
              >
                <Icon name="activity" size={15} />
                <span className="btn-label">Tasks</span>
                {tasks.turns.length + tasks.tasks.length > 0 && (
                  <>
                    <span className="tasks-count" data-testid="tasks-button-count">
                      {tasks.turns.length + tasks.tasks.length}
                    </span>
                    <span className="visually-hidden"> running</span>
                  </>
                )}
              </button>
            </>
          }
        />
        <div className="layout">
          <Sidebar
            top={null}
            status={null}
            usage={<TodayTokens usage={usageSummary} />}
            projects={projects}
            folders={folders}
            chats={chats}
            pinned={pinned}
            selectedChatId={pageView.kind === 'chat' ? pageView.chatId : null}
            settingsOpen={view.kind === 'settings'}
            pages={sidebarPages}
            newChatProject={newChatProject}
            onNewChat={newChat}
            activity={sidebarActivity}
            onOpenChat={(chatId) => setView({ kind: 'chat', chatId })}
            onOpenPinned={(chat) => openChatIn(chat.projectId, chat.id)}
            onOpenSettings={() => setView({ kind: 'settings' })}
            onOpenGetStarted={isRemote ? undefined : () => setView({ kind: 'getStarted' })}
            getStartedOpen={view.kind === 'getStarted'}
            onOpenPage={openPage}
            onCreateFolder={createFolder}
            onRenameFolder={renameFolder}
            onColorFolder={colorFolder}
            onAddTrio={addTrio}
            onNewHivemind={(folder) => setHivemindModal({ folder })}
            onNewTeam={
              isRemote ? undefined : (folder, projectId) => setHivemindModal({ folder, projectId, kind: 'team' })
            }
            onAddCrew={addCrewToFolder}
            onHuddle={(folder) => setView({ kind: 'huddle', folderId: folder.id })}
            huddles={huddleList}
            claudeAccounts={claudeAccounts}
            selectedHuddleId={pageView.kind === 'huddle' ? (pageView.huddleId ?? null) : null}
            onOpenHuddle={openHuddle}
            onHuddleChat={(c) => setView({ kind: 'huddle', folderId: 0, chatId: c.id })}
            onDistillChat={(c) => void openDistill(c)}
            onDeleteHuddle={(h) => void deleteHuddle(h)}
            schedules={scheduleByChat}
            onNewSchedule={(folder, inside) => {
              // The repo the folder's chats work in most, else the project I'm in.
              const votes = new Map<number, number>();
              for (const c of inside) votes.set(c.projectId, (votes.get(c.projectId) ?? 0) + 1);
              const top = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
              setScheduleForm({
                folderId: folder?.id ?? null,
                projectId: top ?? currentProject?.id ?? projects[0]?.id ?? null,
              });
            }}
            onDeleteFolder={deleteFolder}
            onToggleFolder={toggleFolder}
            onMoveChat={moveChat}
            onPlaceChat={placeChat}
            onMoveFolder={moveFolder}
            onChatAction={chatAction}
            onOpenArchived={() => setView({ kind: 'archived' })}
            current={pageView.kind}
            scope={
              scopeProject
                ? {
                    project: scopeProject,
                    profileTitle: profileTitle(scopeProject.id),
                    ship: scopeShips(scopeProject.id),
                  }
                : null
            }
            onLeaveScope={() => {
              setScope(null);
              if (view.kind === 'crew' || view.kind === 'ship') setView({ kind: 'home' });
            }}
            onFocusProject={(id) => {
              setScope(id);
              setView({ kind: 'crew' });
            }}
            onOpenCrew={() => setView({ kind: 'crew' })}
            onOpenShip={() => setView({ kind: 'ship' })}
          />
          <main className="main">
            <TopBar location={location} />
            <MovedFromPrivateBanner />
            {backToGetStarted && pageView.kind === backToGetStarted && (
              <div className="back-bar" data-testid="back-to-get-started">
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => {
                    setBackToGetStarted(null);
                    setView({ kind: 'getStarted' });
                  }}
                  data-testid="back-to-get-started-open"
                >
                  <Icon name="chevronLeft" size={14} />
                  Back to Get started
                </button>
                <button
                  type="button"
                  className="ghost small icon-only"
                  aria-label="Hide this bar"
                  title="Hide this bar"
                  onClick={() => setBackToGetStarted(null)}
                  data-testid="back-to-get-started-dismiss"
                >
                  <Icon name="x" size={14} />
                </button>
              </div>
            )}
            {error && (
              <div className="banner" role="alert" data-testid="error-banner" {...errorToastHandlers}>
                <Icon name="alert" />
                <span className="spacer">{error}</span>
                <button type="button" className="ghost small" onClick={() => setError(null)}>
                  Dismiss
                </button>
              </div>
            )}
            {onboardingOpen && !onboardingDismissed && view.kind !== 'settings' ? (
              <section className="settings settings-onboarding-host">
                <FirstRunOnboarding
                  store={profilesStore}
                  onDismiss={() => {
                    setOnboardingDismissed(true);
                    setOnboardingOpen(false);
                  }}
                  onComplete={({ profile }: { profile: ModelProfile }) => {
                    setOnboardingDismissed(true);
                    setOnboardingOpen(false);
                    void newProfileChat(newChatProject?.id ?? null, profile.id);
                  }}
                />
              </section>
            ) : (
              <>
                {pageView.kind === 'search' && (
                  <SearchPane
                    key={pageView.chatId ?? 'all'}
                    projects={projects}
                    inChat={searchedChat}
                    onAllChats={searchEverywhere}
                    onBackToChat={() => searchedChat && openChat(searchedChat.id)}
                    onError={setError}
                    onOpen={(hit) =>
                      void run(async () => {
                        const show = opening();
                        await loadChats(hit.projectId);
                        show({ kind: 'chat', chatId: hit.chatId, focusMessageId: hit.messageId });
                      })
                    }
                    onOpenNote={(path) => setView({ kind: 'note', path })}
                  />
                )}
                {pageView.kind === 'notes' && <NotesPane projects={projects} onError={setError} />}
                {pageView.kind === 'usage' && <UsagePane onError={setError} />}
                {pageView.kind === 'reminders' && (
                  <RemindersPane
                    schedules={schedules}
                    chats={allChats.map((c) => ({ id: c.id, title: c.title }))}
                    chatTitle={(id) => allChats.find((c) => c.id === id)?.title ?? `chat ${id}`}
                    onChanged={loadSchedules}
                    onNewSchedule={(preset) =>
                      setScheduleForm({
                        folderId: null,
                        projectId: currentProject?.id ?? projects[0]?.id ?? null,
                        preset,
                      })
                    }
                    onEditSchedule={(s) => {
                      const chat = allChats.find((c) => c.id === s.chatId);
                      setScheduleForm({
                        folderId: chat?.listFolderId ?? null,
                        projectId: chat?.projectId ?? null,
                        editing: s,
                      });
                    }}
                    onOpenChat={openChat}
                    onError={setError}
                  />
                )}
                {pageView.kind === 'archived' && (
                  <ArchivedPane
                    onRestored={(projectId, chatId) =>
                      void run(async () => {
                        const show = opening();
                        await loadChats(projectId);
                        show({ kind: 'chat', chatId });
                      })
                    }
                    onError={setError}
                  />
                )}
                {scheduleForm && (
                  <ScheduleDialog
                    projects={projects}
                    folders={folders}
                    folderId={scheduleForm.folderId}
                    projectId={scheduleForm.projectId}
                    editing={scheduleForm.editing ?? null}
                    preset={scheduleForm.preset ?? null}
                    onClose={() => setScheduleForm(null)}
                    onError={setError}
                    onDone={(made) => {
                      setScheduleForm(null);
                      loadSchedules();
                      void run(async () => {
                        const show = opening();
                        const chat = await unwrap(api.chats.snapshot({ chatId: made.chatId, tail: 1 }));
                        await loadChats(chat.chat.projectId);
                        await loadPinned();
                        show({ kind: 'chat', chatId: made.chatId });
                      });
                    }}
                  />
                )}
                {pageView.kind === 'huddle' &&
                  pageView.chatId !== undefined &&
                  (() => {
                    const chat = allChats.find((c) => c.id === pageView.chatId);
                    return chat ? (
                      <HuddleRoom
                        key={`c${chat.id}:${pageView.huddleId ?? 'new'}`}
                        chat={chat}
                        huddleId={pageView.huddleId ?? null}
                        onStarted={(id) => {
                          loadHuddles();
                          setView({ kind: 'huddle', folderId: 0, chatId: chat.id, huddleId: id });
                        }}
                        onChanged={loadHuddles}
                        onNew={() => setView({ kind: 'huddle', folderId: 0, chatId: chat.id })}
                        onOpenChat={openChat}
                        onError={setError}
                      />
                    ) : null;
                  })()}
                {pageView.kind === 'huddle' &&
                  pageView.chatId === undefined &&
                  (() => {
                    const folder = folders.find((f) => f.id === pageView.folderId);
                    return folder ? (
                      <HuddleRoom
                        key={`${folder.id}:${pageView.huddleId ?? 'new'}`}
                        folder={folder}
                        huddleId={pageView.huddleId ?? null}
                        onStarted={(id) => {
                          loadHuddles();
                          setView({ kind: 'huddle', folderId: folder.id, huddleId: id });
                        }}
                        onChanged={loadHuddles}
                        onNew={() => setView({ kind: 'huddle', folderId: folder.id })}
                        onOpenChat={openChat}
                        onError={setError}
                      />
                    ) : null;
                  })()}
                {pageView.kind === 'city' && (
                  <Suspense fallback={<section className="city-pane" data-testid="city-loading" aria-busy="true" />}>
                    <CityPage
                      foldersKey={folders.map((f) => `${f.id}:${f.name}:${f.color}`).join('|')}
                      busyChatIds={busyChatIds}
                      waitingChatIds={waitingChatIds}
                      onOpenChat={openChat}
                      onOpenNote={(path) => setView({ kind: 'note', path })}
                      onOpenApprovals={openApprovals}
                      onError={setError}
                    />
                  </Suspense>
                )}
                {pageView.kind === 'skills' && (
                  <SkillsPane
                    projects={projects}
                    onOpenNote={(path) => setView({ kind: 'note', path })}
                    onOpenChat={openChat}
                    onError={setError}
                  />
                )}
                {pageView.kind === 'needs' && (
                  <NeedsYouPane
                    onOpenChat={openChatIn}
                    onChanged={loadReviews}
                    onError={setError}
                    onOpenHandoff={(id) => setView({ kind: 'handoff', id })}
                    handoffsWaiting={handoffsWaiting}
                    handoffProjectIds={handoffProjectIds}
                    huddles={huddlesWaiting}
                    onOpenHuddle={openHuddle}
                  />
                )}
                {pageView.kind === 'orchestrator' && (
                  <OrchestratorPane settingsOpen={view.kind === 'settings'} onError={setError} />
                )}
                {pageView.kind === 'getStarted' && (
                  <GetStartedPane
                    settingsOpen={view.kind === 'settings'}
                    onOpenSettingsAt={openSettingsAt}
                    onOpenPage={(page) => {
                      setBackToGetStarted(page);
                      setView({ kind: page });
                    }}
                    onDone={() => setView({ kind: 'home' })}
                    onError={setError}
                  />
                )}
                {pageView.kind === 'crew' &&
                  (scopeProject ? (
                    <CrewPane
                      project={scopeProject}
                      chats={(chats[scopeProject.id] ?? [])
                        .slice()
                        .sort((a, b) => (b.activeAt ?? b.createdAt).localeCompare(a.activeAt ?? a.createdAt))}
                      activity={activity}
                      onOpenChat={(id) => openChatIn(scopeProject.id, id)}
                      onBroadcast={() => setBroadcastOpen(true)}
                      onNewTeam={
                        isRemote ? undefined : () => setHivemindModal({ kind: 'team', projectId: scopeProject.id })
                      }
                      claudeAccounts={claudeAccounts}
                      onChanged={reloadSidebar}
                    />
                  ) : (
                    <p className="studio-empty">Pick a project in the switcher at the top to see its crew.</p>
                  ))}
                {pageView.kind === 'ship' &&
                  (scopeProject && scopeShips(scopeProject.id) ? (
                    <ShipPane project={scopeProject} profile={profileOf(scopeProject.id)!} />
                  ) : (
                    <p className="studio-empty">
                      Ship / Store is for a project set up as a Mobile app or Game / Steam, in Settings, Project
                      profiles.
                    </p>
                  ))}
                {pageView.kind === 'artwork' && (
                  <AssetsHubPane initialTab="all" projectId={scopeProject?.id ?? null} onError={setError} />
                )}
                {pageView.kind === 'create' && (
                  <AssetsHubPane initialTab="create" projectId={scopeProject?.id ?? null} onError={setError} />
                )}
                {pageView.kind === 'handoffs' && (
                  <HandoffsPane onOpen={(id) => setView({ kind: 'handoff', id })} onError={setError} />
                )}
                {pageView.kind === 'handoff' && (
                  <HandoffReview
                    key={pageView.id}
                    id={pageView.id}
                    onChanged={loadHandoffs}
                    onError={setError}
                    onOpenChat={openChatIn}
                  />
                )}
                {pageView.kind === 'note' && (
                  <NotePane
                    key={`${pageView.path}:${pageView.edit ?? ''}`}
                    path={pageView.path}
                    edit={pageView.edit !== undefined}
                    onError={setError}
                    onOpenChat={(chatId) =>
                      void run(async () => {
                        const show = opening();
                        const chat = await unwrap(api.chats.snapshot({ chatId, tail: 1 })).then((s) => s.chat);
                        await loadChats(chat.projectId);
                        show({ kind: 'chat', chatId });
                      })
                    }
                  />
                )}
                {pageView.kind === 'chat' && currentChat && currentProject && (
                  <ChatPane
                    key={currentChat.id}
                    chatId={currentChat.id}
                    roomMates={roomOf(currentChat)}
                    schedule={scheduleByChat.get(currentChat.id) ?? null}
                    onEditSchedule={(s) => setScheduleForm({ folderId: null, projectId: null, editing: s })}
                    onSchedulesChanged={loadSchedules}
                    focusMessageId={pageView.kind === 'chat' ? pageView.focusMessageId : undefined}
                    project={currentProject}
                    allChats={allChatCandidates}
                    chatsById={chatsById}
                    currentFolderName={currentChatFolderName}
                    onRename={renameChat}
                    onStarred={(chat) =>
                      void run(() => Promise.all([loadChats(chat.projectId), loadPinned()]).then(() => undefined))
                    }
                    onArchive={archiveChat}
                    onDelete={deleteChat}
                    // A new chat may have moved to another folder (before its first message): all lists follow.
                    onChanged={() =>
                      void run(async () => {
                        const list = await loadProjects();
                        await Promise.all(list.map((p) => loadChats(p.id)));
                      })
                    }
                    onOpenNote={(path) => setView({ kind: 'note', path })}
                    onOpenHandoff={(id) => setView({ kind: 'handoff', id })}
                    onOpenChat={openChatIn}
                    tasks={tasks.tasks.filter((t) => t.chatId === currentChat.id)}
                    onOpenUsage={(accountId) => showUsage(accountId, null)}
                    onOpenTasks={() => setTasksOpen(true)}
                    huddle={huddleList.find((h) => h.chatId === currentChat.id && h.ready) ?? null}
                    onOpenHuddle={(h) =>
                      setView({ kind: 'huddle', folderId: 0, chatId: currentChat.id, huddleId: h.id })
                    }
                    onHuddleEnded={loadHuddles}
                    tasksOpen={tasksOpen}
                    tasksCount={tasks.turns.length + tasks.tasks.length}
                    onToggleTasks={() => setTasksOpen((open) => !open)}
                    onOpenPage={(page, at) =>
                      page === 'settings' && at ? openSettingsAt(at) : setView({ kind: page })
                    }
                    onError={setError}
                  />
                )}
                {pageView.kind === 'home' && scopeProject && (
                  <ProjectOverviewPane
                    project={scopeProject}
                    profile={profileOf(scopeProject.id)}
                    chats={chats[scopeProject.id] ?? []}
                    folderNames={folders.map((f) => f.name)}
                    activity={activity}
                    onOpenChat={(id) => openChatIn(scopeProject.id, id)}
                    onOpenShip={() => setView({ kind: 'ship' })}
                    onOpenAssets={() => setView({ kind: 'artwork' })}
                    onOpenNeeds={() => setView({ kind: 'needs' })}
                    onNewChat={() => void newChat(scopeProject.id, false, null)}
                    onError={setError}
                  />
                )}
                {((pageView.kind === 'home' && !scopeProject) || (pageView.kind === 'chat' && !currentChat)) && (
                  <HomePane
                    projects={projects}
                    newChatProject={newChatProject}
                    chatsKey={chatsKey}
                    todayTokens={usageSummary ? usageSummary.today.inputTokens + usageSummary.today.outputTokens : null}
                    usage={shownUsage}
                    onOpenUsage={() => {
                      setUsageTab(shownUsage === usageSummary ? null : usageOther);
                      setUsageFor(usageAccount);
                    }}
                    busyChatIds={busyChatIds}
                    waitingChatIds={waitingChatIds}
                    onNewHivemind={() => setHivemindModal({})}
                    onOpenConnectAIs={() => setShowConnectAIs(true)}
                    onOpenGetStarted={isRemote ? undefined : () => setView({ kind: 'getStarted' })}
                    onAddProject={addProject}
                    onSearch={() => setView({ kind: 'search' })}
                    onOpenChat={openChat}
                    onOpenNotes={() => setView({ kind: 'notes' })}
                    onOpenApprovals={openApprovals}
                    huddles={huddlesWaiting}
                    onOpenHuddle={openHuddle}
                    onError={setError}
                  />
                )}
              </>
            )}
            {!isRemote && broadcastSnap && (
              <BroadcastStrip
                snapshot={broadcastSnap}
                onJump={(projectId, chatId) => openChatIn(projectId, chatId)}
                onStopAll={(dispatchId) => {
                  void unwrap(api.broadcast.stop({ dispatchId }))
                    .then((snap) => setBroadcastSnap((cur) => applyBroadcastRevision(cur, snap)))
                    .catch((e) => setError(e instanceof Error ? e.message : String(e)));
                }}
                onRetry={(dispatchId, chatId, attempt) => {
                  void unwrap(api.broadcast.retry({ dispatchId, chatId, attempt }))
                    .then((snap) => setBroadcastSnap((cur) => applyBroadcastRevision(cur, snap)))
                    .catch((e) => setError(e instanceof Error ? e.message : String(e)));
                }}
                onDismiss={() => setBroadcastSnap(null)}
              />
            )}
          </main>
          {tasksOpen && (
            <TasksPanel
              snapshot={tasks}
              chats={allChats}
              projects={projects}
              onOpenChat={(chat) => openChatIn(chat.projectId, chat.id)}
              onClose={() => {
                setTasksOpen(false);
                document.querySelector<HTMLElement>('[data-testid="tasks-button"]')?.focus();
              }}
              onChanged={loadTasks}
              onError={setError}
            />
          )}
        </div>
        {view.kind === 'settings' && (
          <SettingsPane
            onClose={closeSettings}
            onError={setError}
            onEditNote={(path) => setView({ kind: 'note', path, edit: Date.now() })}
            onStartProfileChat={(profile) => void newProfileChat(newChatProject?.id ?? null, profile.id)}
            focusAnchor={settingsAnchor}
            onOpenPage={(page) => setView({ kind: page })}
          />
        )}
        <AppStatusBar
          status={
            <SidebarStatus
              activity={activity}
              chats={allChats}
              tasksRunning={tasks.tasks.length}
              onOpenChat={openChat}
              onOpenTasks={() => setTasksOpen(true)}
            />
          }
          branch={currentChat?.branch || null}
          profile={(() => {
            const id = currentProject?.id ?? scopeProject?.id;
            return id === undefined ? null : profileTitle(id);
          })()}
          usage={
            <UsageLine
              usage={shownUsage}
              onOpenUsage={() => {
                setUsageTab(shownUsage === usageSummary ? null : usageOther);
                setUsageFor(usageAccount);
              }}
            />
          }
        />
        {distill && (
          <DistillDialog
            mode="distill"
            chatId={distill.chat.id}
            chatTitle={distill.chat.title}
            scopes={distill.scopes}
            domains={distill.domains}
            initialScope={distill.scope}
            onCreated={() => setDistill(null)}
            onClose={() => setDistill(null)}
          />
        )}
        {hivemindModal && (
          <HivemindDialog
            projects={projects}
            initialProjectId={hivemindModal.projectId ?? newChatProject?.id ?? projects[0]?.id ?? null}
            targetFolder={hivemindModal.folder ?? null}
            initialKind={hivemindModal.kind}
            isGame={(id) => profileOf(id) === 'game'}
            claudeAccounts={claudeAccounts}
            onProjectAdded={(added) => {
              setProjects((cur) => (cur.some((p) => p.id === added.id) ? cur : [...cur, added]));
            }}
            onCreated={({ chats: created }) => {
              void run(async () => {
                const show = opening();
                const list = await loadProjects();
                await Promise.all(list.map((p) => loadChats(p.id)));
                await loadPinned();
                if (created[0]) show({ kind: 'chat', chatId: created[0].id });
              });
            }}
            onClose={() => setHivemindModal(null)}
          />
        )}
        {broadcastOpen && (
          <BroadcastModal
            candidates={allChatCandidates}
            currentFolderId={currentChat?.listFolderId ?? null}
            currentFolderName={currentChatFolderName}
            currentProjectId={scopeProject?.id ?? currentProject?.id ?? newChatProject?.id ?? projects[0]?.id ?? 0}
            currentProjectName={
              scopeProject?.name ?? currentProject?.name ?? newChatProject?.name ?? projects[0]?.name ?? null
            }
            onStarted={(snap) => setBroadcastSnap((cur) => applyBroadcastRevision(cur, snap))}
            onClose={() => setBroadcastOpen(false)}
            onError={setError}
          />
        )}
        {showConnectAIs && (
          <ConnectAIsModal
            onDone={() => setShowConnectAIs(false)}
            onOpenConnections={() => {
              setShowConnectAIs(false);
              setView({ kind: 'settings' });
            }}
            onError={setError}
          />
        )}
        {/* Always there, so a screen reader hears the toast the moment it appears. */}
        <div className="visually-hidden" role="status" aria-live="polite" data-testid="toast-live">
          {undo ? `Archived ${recording.redactor.name(undo.title)}. Undo is available.` : ''}
        </div>
        {undo && (
          <div className="undo-toast" data-testid="undo-toast">
            <Icon name="archive" size={15} />
            <span className="undo-text">
              Archived <strong>{recording.redactor.name(undo.title)}</strong>
            </span>
            <button
              type="button"
              className="ghost small"
              onClick={() => void undoArchive(undo)}
              data-testid="undo-archive"
            >
              Undo
            </button>
            <button
              type="button"
              className="ghost small icon-only"
              aria-label="Dismiss"
              onClick={() => setUndo(null)}
              data-testid="undo-dismiss"
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        )}
        {peekingChat && (
          <ChatPeekDrawer
            chat={peekingChat}
            onOpen={(target) => {
              setPeekingChat(null);
              openChatIn(target.projectId, target.chatId);
            }}
            onClose={() => setPeekingChat(null)}
          />
        )}
      </div>
    </AppLinks>
  );
}

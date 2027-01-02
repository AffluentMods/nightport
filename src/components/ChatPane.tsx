import {
  type CSSProperties,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { activityWords } from '../../electron/shared/activity-words';
import type { ChatCandidate } from '../../electron/shared/chat-resolver';
import { currentModel } from '../../electron/shared/models';
import type {
  CardLink,
  Chat,
  ChatPermissionMode,
  ChatWork,
  DiffStat,
  EffortLevel,
  HelperInfo,
  HuddleSummary,
  OperatorCard,
  PlanUsage,
  Project,
  ProviderId,
  RunningTask,
  Schedule,
  SessionInfo,
  Tier,
} from '../../electron/shared/types';
import { EDITOR_PROVIDERS, EFFORT_LEVELS } from '../../electron/shared/types';
import { accountName, useClaudeAccounts } from '../claudeAccounts';
import { api, unwrap } from '../api';
import { besideChat } from '../chat-side';
import { useRecording, useRedactor } from '../recording';
import { Rested } from '../rested';
import { useFind } from '../chat/find';
import { hasKeys } from '../chat/page';
import { keybindings, matchesShortcut, useKeybindings } from '../keybindings';
import { useChat } from '../chat/useChat';
import { type StepFiles, StepFilesContext } from './ToolCard';
import { CardGuard } from './CardGuard';
import { PermissionCard } from './PermissionCard';
import { leadState } from '../teams';
import { Composer } from './Composer';
import { askFirstWords } from '../askFirst';
import { EFFORT_WORDS, type UltraChoice } from './ModelMenu';
import { ChangesPane } from './ChangesPane';
import { PreviewPane } from './changes/PreviewPane';
import { useAnswerCopies } from './changes/answerCopies';
import { UndoDialog } from './changes/UndoDialog';
import { lastRun } from '../nextSteps';
import { sentForMe } from '../relayed';
import { isNoHistory } from './NoHistory';
import { CopyBar } from './CopyBar';
import { FirstCopyLine } from './FirstCopyLine';
import './studio.css';
import './chat-workspace.css';
import './chat-pane-redesign.css';
import { LoadFailed } from './LoadFailed';
import { useSettled } from './useSettled';
import { DevicePane } from './DevicePane';
import { SideResizer, useSideShare } from './SideResizer';
import { isRemote } from '../remote/bridge';
import { isAnswering, isVersion, sameAi, switchQuestion, useAnswerers, type Answerer } from '../answerers';
import { AskPanel } from './AskPanel';
import { ResearchPanel } from './ResearchPanel';
import { Icon, MODEL_NAMES, ModelDot, ModelIcon, isModelId, type ModelId } from './Icon';
import { ChatMark } from './ChatMark';
import { ProfileGlyph } from './ProfileGlyph';
import { useProfilesStore } from '../public-ui/profilesStore';
import { confirmDialog } from './ConfirmDialog';
import { WorkspaceAccessButton } from './WorkspaceAccess';
import { FilesPane, SaveSnippetContext, fileMenuItems, fileName } from './FilesPane';
import { TroubleCard } from './TroubleCard';
import { FindBar } from './FindBar';
import { LinkMenuContext, OpenLinkContext, type LinkPlace } from './snippetContext';
import { folderMenuItems, menuPoint } from './FileLinks';
import { useContextMenu } from './ContextMenu';
import { TextViewer } from './TextViewer';
import { HandoffBanner, SecondOpinionReview } from './Handoffs';
import { OperatorCardView } from './Router';
import { Menu } from './Menu';
import { HuddleEnding } from './HuddleEnding';
import { huddlePromptOf } from './HuddleFold';
import { QueueList } from './QueueList';
import { TeamStrip } from './TeamStrip';
import { progressWords } from './TasksPane';

import { formatDuration, toolWords } from '../words';
import { REATTACH_GAP, useSmartScroll } from './useSmartScroll';
import {
  type AnchorKind,
  type ChatReadingPosition,
  type LatestSeen,
  OWN_SEND_TOP_INSET,
  type ScrollAnchor,
  armOwnSendPosition,
  cancelOwnSendPosition,
  captureLatestSeen,
  captureViewportAnchor,
  clearReadingPosition,
  computeRestoredScrollTop,
  findAnchorElement,
  getReadingPosition,
  hasNewActivitySince,
  initialReachForSavedPosition,
  isOwnUserMessage,
  lastOwnUserMessageId,
  resolveOwnSendPosition,
  saveReadingSpot,
  shouldMarkNewOnRestore,
  stepReadingRestore,
} from './chatReadingPosition';
import { isPlanUsedUp } from '../../electron/shared/trouble';
import { HERE } from '../systemWords';
import { RetryButton, SettledTranscript, StreamingDraft } from './ChatTranscript';
import { Select } from './Select';
import {
  DeleteChatDialog,
  ExactLevelsDialog,
  MemoryRingPopover,
  RenameChatDialog,
  SeparateCopyDialog,
  WhatMayItDoPopover,
  WhoAnswersPopover,
} from './chat20/ChatPopups';
import { NewChatStart } from './chat20/NewChatStart';
import { LiveStepsContext, StepsCard, buildStepsModel, type ToolItem } from './chat20/StepsCard';
import { QuietCard } from './Quiet';
import { WorkingBanner } from './chat20/WorkingBanner';
import { activePermissionOption, aiDisplayName, answererDisplayName } from './chat20/aiPermissions';
import {
  INITIAL_MODEL_LIST_STATE,
  createModelListController,
  providerHasModelList,
  type ModelListController,
  type ModelListState,
} from './chat20/modelListLoader';
import './chat20/chat20.css';

interface Props {
  chatId: number;
  /** This chat's room (rooms.ts): the same work on other models, this chat included. */
  roomMates?: Chat[];
  /** This chat's schedule, when it's one: a banner says when it runs, with Run now, Pause, Edit. */
  schedule?: Schedule | null;
  onEditSchedule?(s: Schedule): void;
  onSchedulesChanged?(): void;
  /** A message to scroll to and highlight (from search). */
  focusMessageId?: number;
  project: Project;
  onRename(chat: Chat, title: string): void;
  /** It was starred or unstarred: Favorites in the sidebar follow. */
  onStarred(chat: Chat): void;
  onArchive(chat: Chat): void;
  /** Deletes it for good, after asking. */
  onDelete(chat: Chat): void;
  /** Deletes it immediately after the 2.0 DeleteChatDialog confirmed. */
  onDeleteConfirmed?(chat: Chat): void;
  /** Opens a new worktree copy chat in this project. */
  onOpenWorktreeCopy?(projectId: number, provider: ProviderId): void;
  /** Simple view preference from the 2.0 frame. */
  simpleView?: boolean;
  /** Opens this chat beside another chat in split view. */
  onOpenSplit?(): void;
  /** The chat's options changed (model, effort, permissions). */
  onChanged(chat: Chat): void;
  /** A vault note (research that came back, a library copy), by its path in the vault. */
  onOpenNote(path: string): void;
  /** A handoff draft from this chat, on its review screen. */
  onOpenHandoff(id: number): void;
  /** It leads its project, which has other chats too. */
  leadsProject?: boolean;
  /** Its project: the crew and what they work on. Absent for a chat that is about no project. */
  onOpenProject?(): void;
  /** Another chat (the router sent a message there, or a card links to it). */
  onOpenChat(projectId: number, chatId: number, messageId?: number): void;
  /** Chats that give no sign of life any more, since when: for the team's list. */
  silentChats?: ReadonlyMap<number, number>;
  /** A huddle this chat leads whose rounds are over: it waits for me to end it or keep talking. */
  huddle?: HuddleSummary | null;
  onOpenHuddle?(h: HuddleSummary): void;
  onHuddleEnded?(): void;
  /** Claude Code's subagents and background commands running for this chat now. */
  tasks?: RunningTask[];
  /** Account & Usage, on a Claude account (null: the default). */
  onOpenUsage?(accountId: string | null): void;
  /** Opens setup, where I connect an AI. Not on the phone: that is done on the PC. */
  onConnectAi?(): void;
  /** Search, with the words in the find bar. */
  onSearchAll?(): void;
  onOpenTasks?(): void;
  /** A page an operator card links to. */
  /** A page, and for Settings the id of the part to show. */
  onOpenPage(page: 'handoffs' | 'notes' | 'settings', at?: string): void;
  /** All active visible chats across projects/folders, for chat hotlinks and two-tier @ autocomplete. */
  allChats?: readonly ChatCandidate[];
  /** The chats by id, for what this chat's team calls its builders. */
  chatsById?: ReadonlyMap<number, Chat>;
  /** Current chat's sidebar folder name when filed (null when unfiled). */
  currentFolderName?: string | null;
  /** Rendered inside the right side of a split view: keeps its own inline header instead of portaling into TopBar. */
  secondary?: boolean;
  onCloseSplit?(): void;
  /** A new chat with another model, in the same project (from the model menu). */
  onError(message: string): void;
}

/** How often the strip of helpers is read, at most. */
const HELPERS_MS = 5000;

const MODES: { value: ChatPermissionMode; label: string }[] = [
  { value: 'default', label: 'Ask first' },
  { value: 'acceptEdits', label: 'Accept edits' },
  { value: 'plan', label: 'Plan only' },
  { value: 'auto', label: 'Auto' },
  { value: 'fullAuto', label: 'Full auto' },
];

export interface PermissionSummary {
  label: string;
  detail: string;
  tone: 'calm' | 'plan' | 'caution';
}

/** Plain-language meaning and calm visual tone for each chat permission mode. */
export function permissionSummary(mode: ChatPermissionMode, provider?: ProviderId): PermissionSummary {
  switch (mode) {
    case 'acceptEdits':
      return {
        label: 'Accept edits',
        detail: 'Edits files automatically; still asks before running commands.',
        tone: 'caution',
      };
    case 'plan':
      return {
        label: 'Plan only',
        detail: 'Reads and plans without changing files or running commands.',
        tone: 'plan',
      };
    case 'auto':
      return {
        label: 'Auto',
        detail: 'Runs edits and commands automatically within Nightport safety rules.',
        tone: 'caution',
      };
    case 'fullAuto':
      return {
        label: 'Full auto',
        detail: 'Runs edits and commands without asking first.',
        tone: 'caution',
      };
    default:
      return {
        label: 'Ask first',
        detail: (provider && askFirstWords(provider)) ?? 'Asks before editing files or running commands.',
        tone: 'calm',
      };
  }
}

export interface ShortcutHint {
  key: string;
  label: string;
}

/** Context-aware composer shortcuts: idle omits stop advice; busy distinguishes Enter queue vs Ctrl+Enter send now. */
export function composerShortcutHints(busy: boolean): readonly ShortcutHint[] {
  if (busy) {
    return [
      { key: 'Enter', label: 'queue' },
      { key: 'Ctrl+Enter', label: 'send now' },
      { key: 'Shift+Enter', label: 'new line' },
      { key: 'Esc', label: 'stop in box / close details' },
    ];
  }
  return [
    { key: 'Enter', label: 'send' },
    { key: 'Shift+Enter', label: 'new line' },
    { key: '@', label: 'link file or chat' },
    { key: '/', label: 'commands' },
    { key: 'Esc', label: 'close details' },
  ];
}

/**
 * Progressively disclosed details strip shown above the composer only when the user opens Details.
 * Never steals focus from the message box.
 */
export function ComposerDetailsStrip({
  id,
  busy,
  aiLabel,
  modelLabel,
  permissionText,
  onClose,
}: {
  id: string;
  busy: boolean;
  aiLabel: string;
  modelLabel: string;
  permissionText: string;
  onClose(returnFocus: boolean): void;
}) {
  const shortcuts = composerShortcutHints(busy);
  return (
    <div className="cpr-details-wrap">
      <div
        id={id}
        className="cpr-details-panel"
        role="region"
        aria-label="Chat options and shortcuts"
        data-testid="composer-details-panel"
        data-busy={busy ? 'true' : 'false'}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose(true);
          }
        }}
      >
        <div className="cpr-details-head">
          <span className="cpr-details-title">Chat controls and shortcuts</span>
          <button
            type="button"
            className="ghost icon-only"
            aria-label="Close chat details"
            onClick={() => onClose(true)}
            data-testid="composer-details-close"
          >
            <Icon name="x" size={13} />
          </button>
        </div>
        <div className="cpr-details-grid">
          <div className="cpr-detail-item">
            <span className="cpr-detail-k">AI &amp; model</span>
            <span className="cpr-detail-v" data-testid="composer-details-model">
              {aiLabel} · {modelLabel}
            </span>
          </div>
          <div className="cpr-detail-item">
            <span className="cpr-detail-k">Permissions</span>
            <span className="cpr-detail-v" data-testid="composer-details-permissions">
              {permissionText}
            </span>
          </div>
        </div>
        <div className="cpr-shortcuts" aria-label="Composer shortcuts" data-testid="composer-details-shortcuts">
          {shortcuts.map((s) => (
            <span key={s.key}>
              <kbd>{s.key}</kbd> {s.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function credentialLabel(credential: string | null): string {
  switch (credential) {
    case null:
      return 'Not started';
    case 'ANTHROPIC_API_KEY':
    case 'apiKeyHelper':
      return 'API key';
    // Claude Code's own login. The SDK reports 'none' for a claude.ai plan sign-in (it names API
    // keys only), and Nightport never hands Claude a key, so 'none' is the plan too.
    case '/login managed key':
    case 'oauth':
    case 'none':
      return 'Claude plan (/login)';
    case 'fake':
      return 'Fake provider';
    default:
      return credential;
  }
}

function SessionBadge({ session, account }: { session: SessionInfo; account: string | null }) {
  const label = credentialLabel(session.credential);
  return (
    <span
      className="badge"
      data-testid="credential"
      title={`Credential source: ${session.credential ?? 'not reported yet'}`}
    >
      <span className="badge-words">
        {account ? (label === 'Claude plan (/login)' ? `Claude plan: ${account}` : `${label} (${account})`) : label}
      </span>
    </span>
  );
}

/** What I ask the main chat when a helper has commits: merge its branch. */
function mergeRequest(h: HelperInfo): string {
  const n = h.commits.length;
  const list = h.commits
    .slice(0, 5)
    .map((c) => c.subject)
    .join('; ');
  return (
    `Merge the helper's branch ${h.branch} into ${h.base} (${n} commit${n === 1 ? '' : 's'}: ${list}${n > 5 ? '; ...' : ''}). ` +
    'Resolve any conflicts, run the tests, and tell me what changed.'
  );
}

/**
 * This chat's subagents and background commands while they run, above the message box: what each
 * is for, what it's doing now, for how long, and its tokens so far (Claude Code reports them).
 */
function AgentsStrip({ tasks, onOpen }: { tasks: RunningTask[]; onOpen?(): void }) {
  const r = useRedactor();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!tasks.length) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [tasks.length]);
  if (!tasks.length) return null;
  return (
    <div className="agents-strip" data-testid="agents-strip">
      {tasks.map((t) => {
        const kind = t.kind === 'agent' ? 'Subagent' : t.kind === 'shell' ? 'Command' : 'Task';
        const doing = t.doing ?? (t.lastTool ? toolWords(t.lastTool) : null);
        const parts = [formatDuration(now - t.startedAt), progressWords(t) || null].filter(Boolean);
        return (
          <button
            key={t.taskId}
            type="button"
            className="agent-row"
            onClick={onOpen}
            title="Open Tasks: every chat's subagents and commands"
            data-testid={`agent-${t.taskId}`}
          >
            <span className="dot busy" aria-hidden="true" />
            <span className="agent-kind">{kind}</span>
            <span className={`agent-title ${t.kind === 'shell' ? 'mono' : ''}`}>{r.text(t.description)}</span>
            {doing && <span className="agent-doing">{r.text(doing)}</span>}
            <span className="agent-meta">{parts.join(' · ')}</span>
          </button>
        );
      })}
    </div>
  );
}

/** A schedule's chat: when it runs, and Run now, Pause or Resume, Edit, Stop scheduling. */
function ScheduleBanner({
  schedule: s,
  onEdit,
  onChanged,
  onError,
}: {
  schedule: Schedule;
  onEdit(): void;
  onChanged(): void;
  onError(message: string): void;
}) {
  const act = (p: Promise<unknown>) =>
    void p.then(onChanged).catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  const next = new Date(s.nextRunAt).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  return (
    <div className={`schedule-banner ${s.enabled ? '' : 'paused'}`} role="status" data-testid="schedule-banner">
      <Icon name="clock" size={15} />
      <span className="schedule-when">
        <strong>{cadenceText(s)}</strong>
        <span className="muted">
          {s.enabled ? ` · next ${next}` : ' · paused'}
          {s.lastRunAt
            ? ` · last ${new Date(s.lastRunAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
            : ''}
        </span>
      </span>
      <span className="spacer" />
      <button
        type="button"
        className="ghost small"
        onClick={() => act(unwrap(api.schedules.runNow({ id: s.id })))}
        data-testid="schedule-run-now"
      >
        <Icon name="play" size={13} />
        Run now
      </button>
      <button
        type="button"
        className="ghost small"
        onClick={() => act(unwrap(api.schedules.update({ id: s.id, enabled: !s.enabled })))}
        data-testid="schedule-pause"
      >
        <Icon name={s.enabled ? 'pause' : 'play'} size={13} />
        {s.enabled ? 'Pause' : 'Resume'}
      </button>
      <button type="button" className="ghost small" onClick={onEdit} data-testid="schedule-edit">
        <Icon name="pencil" size={13} />
        Edit
      </button>
      <button
        type="button"
        className="ghost small"
        title="Stop scheduling: the chat stays, as an ordinary chat"
        onClick={() =>
          void confirmDialog({
            title: `Stop "${s.name}" for good?`,
            body: 'It will not run again. This chat stays, as an ordinary chat. Pause it instead to keep the schedule.',
            confirm: 'Stop schedule',
            danger: true,
          }).then((ok) => ok && act(unwrap(api.schedules.remove({ id: s.id }))))
        }
        data-testid="schedule-remove"
      >
        <Icon name="x" size={13} />
        Stop scheduling
      </button>
    </div>
  );
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** "Every month on the 1st at 9:00 AM" (as the main process says it). */
function cadenceText(s: Schedule): string {
  const c = s.cadence;
  const time = new Date(2000, 0, 1, c.hour, c.minute).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  if (c.every === 'day') return `Every day at ${time}`;
  if (c.every === 'week') return `Every ${WEEKDAY_NAMES[c.weekday ?? 1]} at ${time}`;
  const d = Math.min(28, Math.max(1, c.day ?? 1));
  const suffix =
    d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th';
  return `Every month on the ${d}${suffix} at ${time}`;
}

/** How many transcript steps a chat mounts at first, and how many more each "Show earlier" adds. */
const TRANSCRIPT_PAGE = 60;

type SidePanel = 'changes' | 'files' | 'preview' | 'device';
/** The side panel each chat has open, while the app runs. */
const openSide = new Map<number, SidePanel>();
/** The chats whose terminal is open. */
const openTerminals = new Set<number>();

/** What Sum up asks a model that has no compacting of its own. */
const SUM_UP =
  'Sum up this chat so I can go on in a new one: where we are, what was decided, the files that changed, and what is left to do.';
// With the first terminal: most chats never open one.
const TerminalPanel = lazy(() => import('./TerminalPanel'));

const NO_CHATS: ReadonlyMap<number, Chat> = new Map();

export function ChatPane({
  chatId,
  silentChats,
  schedule,
  onEditSchedule,
  onSchedulesChanged,
  focusMessageId,
  project,
  roomMates = [],
  onRename,
  onStarred,
  onArchive,
  onDelete,
  onDeleteConfirmed,
  onOpenWorktreeCopy,
  simpleView = false,
  onOpenSplit,
  onChanged,
  onOpenNote,
  onOpenHandoff,
  onOpenChat,
  leadsProject = false,
  onOpenProject,
  huddle = null,
  onOpenHuddle,
  onHuddleEnded,
  onOpenPage,
  onError,
  tasks,
  onOpenTasks,
  onOpenUsage,
  onConnectAi,
  onSearchAll,
  allChats = [],
  chatsById = NO_CHATS,
  currentFolderName = null,
  secondary = false,
  onCloseSplit,
}: Props) {
  const keys = useKeybindings();
  // Capture the saved session reading position once per mount; explicit Search/deep-link jumps win.
  const initialSaved = useMemo(() => (focusMessageId ? null : getReadingPosition(chatId)), [chatId, focusMessageId]);
  const initialReach = useMemo(
    () => initialReachForSavedPosition(initialSaved, focusMessageId),
    [initialSaved, focusMessageId],
  );
  const {
    snap,
    replaceChat,
    loadMore,
    loadTo,
    loadingMore,
    loadEpoch,
    lastLoadFailed,
    failed,
    retry: loadAgain,
  } = useChat(chatId, onError, initialReach);
  // A second opinion on its way into this chat, on the review editor first.
  const [opinion, setOpinion] = useState<{ reviewer: ModelId; text: string } | null>(null);
  // Command cards for this chat, for as long as it's open. Never stored, never sent to a model.
  const [cards, setCards] = useState<OperatorCard[]>([]);
  const accounts = useClaudeAccounts();
  // The helpers this chat started (/helper), and what each has to merge: checked now and then.
  const [helpers, setHelpers] = useState<HelperInfo[]>([]);
  const [fill, setFill] = useState<{ text: string; n: number } | null>(null);
  useEffect(() => {
    let live = true;
    const sameHelpers = (a: HelperInfo[], b: HelperInfo[]) =>
      a.length === b.length &&
      a.every(
        (x, i) =>
          x.chatId === b[i]!.chatId &&
          x.busy === b[i]!.busy &&
          x.title === b[i]!.title &&
          x.commits.length === b[i]!.commits.length,
      );
    let mine = new Set([chatId]);
    const strip = new Rested(async () => {
      const h = await unwrap(api.chats.helpers({ chatId }));
      if (!live) return;
      mine = new Set([chatId, ...h.map((x) => x.chatId)]);
      setHelpers((prev) => (sameHelpers(prev, h) ? prev : h));
    }, HELPERS_MS);
    const seen = () => typeof document === 'undefined' || !document.hidden;
    const load = () => {
      if (seen()) strip.soon();
    };
    load();
    const t = setInterval(load, HELPERS_MS);
    document.addEventListener('visibilitychange', load);
    // What a turn here or in a helper left shows at once.
    const off = api.chats.onEvent(({ chatId: id, event }) => {
      if (event.kind === 'busy' && !event.busy && mine.has(id) && seen()) void strip.now();
    });
    return () => {
      live = false;
      strip.stop();
      clearInterval(t);
      document.removeEventListener('visibilitychange', load);
      off();
    };
  }, [chatId, cards.length]);
  const [title, setTitle] = useState('');
  const [modelList, setModelList] = useState<ModelListState>(INITIAL_MODEL_LIST_STATE);
  const models = modelList.models;
  const modelLoaderRef = useRef<ModelListController | null>(null);
  // One side panel at a time: git changes, this chat's files, or the embedded Android device.
  // Each chat's own stays open while I look at another chat.
  const [side, setSide] = useState<SidePanel | null>(
    () => besideChat(chatId, project.id) ?? openSide.get(chatId) ?? null,
  );
  useEffect(() => {
    if (side) openSide.set(chatId, side);
    else openSide.delete(chatId);
  }, [chatId, side]);
  const chatRef = useRef<HTMLElement>(null);
  const [terminal, setTerminal] = useState(() => !isRemote && openTerminals.has(chatId));
  const [terminalShare, setTerminalShare] = useSideShare('terminal', 0.36);
  const showTerminal = useCallback(
    (on: boolean) => {
      if (on) openTerminals.add(chatId);
      else openTerminals.delete(chatId);
      setTerminal(on);
      if (!on) chatRef.current?.querySelector<HTMLElement>('.composer textarea')?.focus();
    },
    [chatId],
  );
  // Ctrl+` (or the keys I gave it) opens the terminal, goes to it when it's open, and from inside it hides it
  // again. With two chats side by side, for the one I'm in.
  useEffect(() => {
    if (isRemote) return;
    const onKey = (e: KeyboardEvent) => {
      if (!matchesShortcut(e, keybindings().toggleTerminal)) return;
      if (document.querySelector('dialog:modal, [aria-modal="true"]')) return;
      if (!hasKeys(chatRef.current)) return;
      const panel = chatRef.current?.querySelector('.terminal-panel');
      e.preventDefault();
      if (!panel) showTerminal(true);
      else if (panel.contains(document.activeElement)) showTerminal(false);
      else panel.querySelector<HTMLElement>('.xterm-helper-textarea')?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showTerminal]);
  const [fileFocus, setFileFocus] = useState<{ path: string; n: number } | null>(null);
  // The side panel's share of the width, each its own: Files starts at half (previews need room), the others a bit less.
  const splitRef = useRef<HTMLDivElement>(null);
  const shares = {
    files: useSideShare('files', 0.5),
    changes: useSideShare('changes', 0.4),
    preview: useSideShare('preview', 0.4),
    device: useSideShare('device', 0.36),
  };
  const [sideShare, setSideShare, sideFallback] = shares[side ?? 'changes'];
  const openFile = useCallback((path: string) => {
    setFileFocus((cur) => ({ path, n: (cur?.n ?? 0) + 1 }));
    setSide('files');
  }, []);
  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);
  // A step's file, or a link to one in a message: Nightport's own viewer, in the Files pane.
  // A link in a message to a file or folder: Files, Windows or the text viewer, as main says.
  const [viewing, setViewing] = useState<{ path: string; text: string } | null>(null);
  const openMessageLink = useCallback(
    (href: string, place: LinkPlace) =>
      void unwrap(api.chats.openLink({ chatId, target: href, ...(place.from ? { from: place.from } : {}) }))
        .then((r) => {
          if (r.kind === 'chatFile') openFile(r.path);
          else if (r.kind === 'text') setViewing({ path: r.path, text: r.text });
        })
        .catch(report),
    [chatId, openFile, report],
  );
  const { redactor: rec, version: recordingVersion } = useRecording();
  // A file's right-click menu, from a step's card or a link in a message (fileMenuItems).
  const fileMenu = useContextMenu();
  const openFileMenu = fileMenu.open;
  const openMenuAt = fileMenu.openAt;
  const stepFiles = useMemo<StepFiles>(
    () => ({
      open: (file, reveal) =>
        void unwrap(api.chats.openPath({ chatId, path: file, reveal }))
          .then((r) => {
            if (r.chatFile) openFile(r.chatFile);
          })
          .catch(report),
      menu: (e, file) =>
        openFileMenu(
          e,
          `More for ${rec.path(fileName(file))}`,
          fileMenuItems({
            chatId,
            name: fileName(file),
            shownName: rec.path(fileName(file)),
            where: async () => (await unwrap(api.chats.openPath({ chatId, path: file }))).chatFile ?? file,
            onView: openFile,
            fullPath: file,
            onError,
            testId: 'step-file-menu',
          }),
        ),
    }),
    [chatId, openFile, openFileMenu, onError, rec, report],
  );
  const openLinkMenu = useCallback(
    (e: React.MouseEvent, href: string, place: LinkPlace) => {
      const at = menuPoint(e);
      // Main looks at what it points to first: a folder has its own two items.
      void unwrap(api.links.open({ chatId, target: href, from: place.from, how: 'look' }))
        .then((r) => {
          const name = fileName(r.path);
          const shownName = rec.path(name, r.kind === 'folder');
          const items =
            r.kind === 'folder'
              ? folderMenuItems(r.path, () => openMessageLink(encodeURIComponent(r.path), place), onError)
              : fileMenuItems({
                  chatId,
                  name,
                  shownName,
                  where: () => Promise.resolve(r.path),
                  onView: () => openMessageLink(href, place),
                  onError,
                  testId: 'link-file-menu',
                });
          openMenuAt(at.x, at.y, `More for ${shownName}`, items, at.from);
        })
        .catch(report);
    },
    [chatId, openMenuAt, openMessageLink, onError, rec, report],
  );
  const changeRoute = useCallback(
    (eventId: number, tier: Tier) =>
      void unwrap(api.routes.change({ eventId, tier }))
        .then((r) => onOpenChat(r.projectId, r.chatId))
        .catch(report),
    [onOpenChat, report],
  );
  // Asks first: a file in this chat's artifacts folder.
  const saveSnippet = useCallback(
    (lang: string | undefined, text: string) => {
      const lines = text.split('\n').length;
      void confirmDialog({
        title: 'Save this code block as a file?',
        body: `${lines} line${lines === 1 ? '' : 's'} of ${lang ?? 'text'}, saved in this chat's artifacts folder as a new file named with the date and time, then opened in Files.`,
        confirm: 'Save file',
      }).then((ok) => {
        if (ok) void unwrap(api.chatFiles.saveSnippet({ chatId, lang, text })).then(openFile).catch(report);
      });
    },
    [chatId, openFile, report],
  );
  /** Goes up when the copy was merged, discarded or put back, or files were rewound: its files are counted again. */
  const [copyMoves, setCopyMoves] = useState(0);
  /** Undo to an earlier point: open, or open at the point before a message. */
  const [undoOpen, setUndoOpen] = useState<boolean | number>(false);
  useEffect(() => {
    // The box at the top (Ctrl K) opens it by name.
    const open = (e: Event) => {
      if ((e as CustomEvent<number>).detail === chatId) setUndoOpen(true);
    };
    window.addEventListener('nightport:undo-point', open);
    return () => window.removeEventListener('nightport:undo-point', open);
  }, [chatId]);
  const copyMoved = useCallback(() => setCopyMoves((n) => n + 1), []);
  const retry = useCallback(() => void unwrap(api.chats.retry({ chatId })).catch(report), [chatId, report]);
  const openReviewOpinion = useCallback((op: { reviewer: ModelId; text: string }) => setOpinion(op), []);

  /** Escape in the title box: leaving it keeps the name it had. */
  const keepTitle = useRef(false);
  const chat = snap?.chat;
  useEffect(() => {
    if (chat) setTitle(chat.title);
  }, [chat?.title]); // eslint-disable-line react-hooks/exhaustive-deps

  // One panel under the header at a time: a second opinion, or research.
  const [panel, setPanel] = useState<'ask' | 'research' | null>(null);
  const showAsk = panel === 'ask';
  const togglePanel = (p: 'ask' | 'research') => setPanel((cur) => (cur === p ? null : p));
  // The chat's title and actions go in the window's top bar, as in Claude's app.
  const [topSlot, setTopSlot] = useState<HTMLElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setTopSlot(document.getElementById('topbar-slot'));
    setActionsSlot(document.getElementById('topbar-actions'));
  }, []);

  useEffect(() => {
    const controller = createModelListController(
      (provider) => unwrap(api.providers.models({ provider })),
      (next) => setModelList(next),
    );
    modelLoaderRef.current = controller;
    return () => {
      controller.dispose();
      if (modelLoaderRef.current === controller) modelLoaderRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!chat) return;
    void modelLoaderRef.current?.load(`${chat.id}:${chat.provider}`, chat.provider);
  }, [chat?.id, chat?.provider, snap?.session.model]); // eslint-disable-line react-hooks/exhaustive-deps

  const retryModels = useCallback(() => {
    if (!chat) return;
    void modelLoaderRef.current?.load(`${chat.id}:${chat.provider}`, chat.provider);
  }, [chat?.id, chat?.provider]); // eslint-disable-line react-hooks/exhaustive-deps

  // That AI's plan limits, beside the context ring: asked when the chat opens (working or not) and
  // again after each answer.
  const [limits, setLimits] = useState<PlanUsage | null>(null);
  const haveLimits = useRef(false);
  haveLimits.current = limits !== null;
  // Another AI or account: its own reading, not the last chat's while it's asked.
  const limitsAccount = (chat?.provider === 'codex' ? chat.codexAccount : chat?.claudeAccount) ?? null;
  const limitsFor = `${chat?.provider}:${limitsAccount ?? ''}`;
  useEffect(() => setLimits(null), [limitsFor]);
  useEffect(() => {
    if (!chat || (snap?.busy && haveLimits.current)) return;
    let live = true;
    unwrap(api.providers.limits({ provider: chat.provider, accountId: limitsAccount }))
      .then((l) => live && setLimits(l))
      .catch(() => live && setLimits(null));
    return () => {
      live = false;
    };
  }, [limitsFor, snap?.busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const [exported, setExported] = useState<string | null>(null);
  useEffect(() => {
    if (!exported) return;
    const t = setTimeout(() => setExported(null), 8000);
    return () => clearTimeout(t);
  }, [exported]);
  const [diff, setDiff] = useState<DiffStat | null>(null);
  /** The chat whose folder has no Git: what its answers changed comes from the saved copies. */
  const [noGitIn, setNoGitIn] = useState<number | null>(null);
  const busy = snap?.busy ?? false;
  // The panels beside the chat read the disk again as it works, but not at every step.
  const panelKey = useSettled(`${snap?.items.length ?? 0}:${busy}`, busy);
  const chatNow = useRef(chatId);
  chatNow.current = chatId;
  // Counted again when Changes opens or closes, where I commit and discard; the other panels change nothing.
  const changesOpen = side === 'changes';
  useEffect(() => {
    if (busy) return;
    // Shown even when the next turn has begun meanwhile (a queued message): that one counts again when it ends.
    const same = () => chatNow.current === chatId;
    unwrap(api.git.diffStat({ chatId }))
      .then(async (d) => {
        if (same()) setDiff(d);
        const without = d === null && !isRemote ? await api.git.status({ chatId }) : null;
        if (same()) setNoGitIn(without && !without.ok && isNoHistory(without.code) ? chatId : null);
      })
      .catch(() => same() && setDiff(null));
  }, [chatId, busy, changesOpen, copyMoves]);
  const ownCopy = Boolean(snap?.chat.worktreePath && snap.chat.branch && snap.chat.baseBranch);
  // Live turn info (real startedAt timestamp, current activity, and AI plan steps) from TaskBoard.
  const [chatWork, setChatWork] = useState<ChatWork | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      unwrap(api.tasks.chat({ chatId }))
        .then((w) => {
          if (alive && chatNow.current === chatId) setChatWork(w);
        })
        .catch(() => undefined);
    void load();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = api.chats.onEvent(({ chatId: id, event }) => {
      if (id !== chatId) return;
      if (event.kind !== 'tasks' && event.kind !== 'busy' && event.kind !== 'item') return;
      timer ??= setTimeout(() => {
        timer = null;
        void load();
      }, 60);
    });
    return () => {
      alive = false;
      off();
      if (timer) clearTimeout(timer);
    };
  }, [chatId, busy]);
  const focused = useRef<number | null>(null);
  const pendingRestoreRef = useRef<ChatReadingPosition | null>(initialSaved);
  const restoreLoadsRef = useRef(0);
  const pinAnchorRef = useRef<{ kind: AnchorKind; id: number; offsetPx: number; until: number } | null>(null);
  const armedSendRef = useRef<{ token: number; afterId: number | null; messageId: number | null } | null>(null);
  const lastSpotRef = useRef<{ anchor: ScrollAnchor; scrollTop: number } | null>(null);
  const captureFrameRef = useRef<number | null>(null);
  const ordsRef = useRef<ReadonlyMap<string, number>>(new Map());
  const itemsNow = useRef(snap?.items);
  itemsNow.current = snap?.items;
  const latestSeenNow = useRef<LatestSeen | null>(null);
  if (snap) latestSeenNow.current = captureLatestSeen(snap.items, snap.pending.length, snap.draft.length);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const disarmOwnSend = useCallback(() => {
    const armed = armedSendRef.current;
    if (!armed) return;
    armedSendRef.current = null;
    cancelOwnSendPosition(chatId, armed.token);
  }, [chatId]);

  const scheduleSpotCapture = useCallback(() => {
    if (captureFrameRef.current !== null || pendingRestoreRef.current !== null) return;
    captureFrameRef.current = window.requestAnimationFrame(() => {
      captureFrameRef.current = null;
      const el = scrollContainerRef.current;
      if (!el || scroll.followingRef.current || pendingRestoreRef.current !== null) return;
      const anchor = captureViewportAnchor(el, ordsRef.current);
      if (anchor) lastSpotRef.current = { anchor, scrollTop: el.scrollTop };
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onUserScrollInteract = useCallback(() => {
    pinAnchorRef.current = null;
    if (pendingRestoreRef.current !== null) pendingRestoreRef.current = null;
    if (!scroll.followingRef.current) scheduleSpotCapture();
  }, [scheduleSpotCapture]); // eslint-disable-line react-hooks/exhaustive-deps

  const onCatchUp = useCallback(() => {
    pinAnchorRef.current = null;
    pendingRestoreRef.current = null;
    lastSpotRef.current = null;
    disarmOwnSend();
    clearReadingPosition(chatId);
  }, [chatId, disarmOwnSend]);

  const onDetach = useCallback(() => {
    pinAnchorRef.current = null;
    disarmOwnSend();
    scheduleSpotCapture();
  }, [disarmOwnSend, scheduleSpotCapture]);

  // Following the chat (Discord-style): stays at the bottom while you're near the bottom, keeps your
  // reading position once you scroll up a decent amount, and shows a "New messages" pill on replies.
  const scroll = useSmartScroll({
    empty: Boolean(snap && snap.items.length === 0 && !snap.busy && !snap.draft),
    initialFollowing: initialSaved === null,
    onCatchUp,
    onDetach,
    onUserInteract: onUserScrollInteract,
  });
  scrollContainerRef.current = scroll.containerRef.current;
  const toLatest = scroll.toLatest;
  // A long chat mounts only its latest steps; older ones load as you scroll up (or all at once when
  // opened at a message from Search), so opening and typing stay quick.
  const [shown, setShown] = useState(TRANSCRIPT_PAGE);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const itemCountRef = useRef(0);
  itemCountRef.current = snap?.items.length ?? 0;
  const keepFromBottom = useRef<number | null>(null);
  const earlierRef = useRef<HTMLDivElement>(null);
  const hasEarlierRef = useRef(false);
  hasEarlierRef.current = Boolean(snap?.hasEarlier);
  const showEarlier = useCallback(() => {
    const el = scroll.containerRef.current;
    keepFromBottom.current = el ? el.scrollHeight - el.scrollTop : null;
    const nextShown = shownRef.current + TRANSCRIPT_PAGE;
    if (hasEarlierRef.current && nextShown >= itemCountRef.current) loadMore();
    setShown(nextShown);
  }, [scroll.containerRef, loadMore]);
  useLayoutEffect(() => {
    const el = scroll.containerRef.current;
    if (el && keepFromBottom.current !== null) el.scrollTop = el.scrollHeight - keepFromBottom.current;
    keepFromBottom.current = null;
  }, [shown, scroll.containerRef]);
  // Scrolling up near the oldest shown step loads the next batch.
  useEffect(() => {
    const target = earlierRef.current;
    const root = scroll.containerRef.current;
    if (!target || !root) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !scroll.followingRef.current && pendingRestoreRef.current === null)
          showEarlier();
      },
      { root, rootMargin: '600px 0px 0px 0px' },
    );
    io.observe(target);
    return () => io.disconnect();
  }, [shown, snap?.items.length, snap?.hasEarlier, showEarlier]); // eslint-disable-line react-hooks/exhaustive-deps
  const recOnRef = useRef(rec.on);
  recOnRef.current = rec.on;
  // Ctrl+F in this chat. An older message or tool step it goes to is loaded and put on the page.
  const [wanted, setWanted] = useState<{ kind: 'message' | 'tool'; id: number } | null>(null);
  useLayoutEffect(() => {
    const items = snap?.items ?? [];
    const at = wanted === null ? -1 : items.findIndex((i) => i.type === wanted.kind && i.id === wanted.id);
    const need = at < 0 ? 0 : items.length - at + 5;
    if (need <= shownRef.current) return;
    const el = scroll.containerRef.current;
    keepFromBottom.current = el ? el.scrollHeight - el.scrollTop : null;
    setShown(need);
  }, [wanted, snap?.items, scroll.containerRef]);
  const ords = useMemo(
    () => new Map<string, number>((snap?.items ?? []).map((i) => [`${i.type === 'tool' ? 't' : 'm'}:${i.id}`, i.ord])),
    [snap?.items],
  );
  ordsRef.current = ords;

  // Bind an armed own-send to its real message ID as soon as that message arrives in the transcript.
  useEffect(() => {
    const armed = armedSendRef.current;
    if (!armed || armed.messageId !== null || !snap?.items.length) return;
    for (let i = snap.items.length - 1; i >= 0; i--) {
      const item = snap.items[i]!;
      if (!isOwnUserMessage(item)) continue;
      if (armed.afterId === null || item.id > armed.afterId) {
        armed.messageId = item.id;
        resolveOwnSendPosition(chatId, armed.token, item.id);
      }
      break;
    }
  }, [chatId, snap?.items]);

  // Restore saved reading spot or last own-sent anchor once the transcript is mounted.
  useLayoutEffect(() => {
    if (focusMessageId) {
      pendingRestoreRef.current = null;
      return;
    }
    const saved = pendingRestoreRef.current;
    const el = scroll.containerRef.current;
    if (!saved || !snap || !el) return;
    const attempt = { pending: saved, loadsIssued: restoreLoadsRef.current };
    const target = stepReadingRestore(attempt, snap.items, {
      hasEarlier: Boolean(snap.hasEarlier),
      isLoading: loadingMore.current,
      loadFailed: lastLoadFailed.current,
      loadTo: (req) => loadTo.current(req),
      loadMore,
    });
    restoreLoadsRef.current = attempt.loadsIssued;
    if (!target || target.status === 'wait' || target.status === 'load-to' || target.status === 'load-more') return;
    if (target.status === 'found') {
      const anchorEl = findAnchorElement(el, target.kind, target.id);
      if (!anchorEl) {
        const at = snap.items.findIndex((i) => i.type === target.kind && i.id === target.id);
        const need = at < 0 ? 0 : snap.items.length - at + 10;
        if (need > shownRef.current) {
          setShown(need);
          return;
        }
        // Anchor item is inside a collapsed container or not renderable: finish cleanly at latest.
        pendingRestoreRef.current = null;
        clearReadingPosition(chatId);
        scroll.toLatest(false);
        return;
      }
      const top = computeRestoredScrollTop(el, anchorEl, target.offsetPx);
      const gapAfter = el.scrollHeight - top - el.clientHeight;
      const followAfter = saved.mode === 'own-send' && gapAfter <= REATTACH_GAP;
      scroll.restoreScroll(top, followAfter);
      if (!followAfter) {
        if (
          shouldMarkNewOnRestore(saved, {
            items: snap.items,
            draft: snap.draft,
            pendingCount: snap.pending.length,
            target: { kind: target.kind, id: target.id, exact: target.exact },
            gapAfter,
            reattachGap: REATTACH_GAP,
          })
        ) {
          scroll.markNew();
        }
        pinAnchorRef.current = {
          kind: target.kind,
          id: target.id,
          offsetPx: target.offsetPx,
          until: performance.now() + 500,
        };
      }
      pendingRestoreRef.current = null;
      if (saved.mode === 'own-send') clearReadingPosition(chatId);
      prevSeen.current = {
        seen: captureLatestSeen(snap.items, snap.pending.length, snap.draft.length),
        draft: snap.draft,
      };
      return;
    }
    if (target.status === 'fallback-scroll') {
      scroll.restoreScroll(target.scrollTop, false);
      const gapAfter = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (
        shouldMarkNewOnRestore(saved, {
          items: snap.items,
          draft: snap.draft,
          pendingCount: snap.pending.length,
          gapAfter,
          reattachGap: REATTACH_GAP,
        })
      ) {
        scroll.markNew();
      }
      pendingRestoreRef.current = null;
      prevSeen.current = {
        seen: captureLatestSeen(snap.items, snap.pending.length, snap.draft.length),
        draft: snap.draft,
      };
      return;
    }
    pendingRestoreRef.current = null;
    clearReadingPosition(chatId);
    scroll.toLatest(false);
  }, [chatId, focusMessageId, lastLoadFailed, loadEpoch, loadMore, loadTo, loadingMore, scroll, shown, snap]);

  // Brief post-restore layout guard: keeps the restored anchor steady if code blocks or images resize
  // right after mount, and cancels immediately on any user interaction.
  const transcriptEl = scroll.containerRef.current;
  useEffect(() => {
    if (!transcriptEl || typeof ResizeObserver === 'undefined') return;
    const stabilize = () => {
      const pin = pinAnchorRef.current;
      if (!pin) return;
      if (performance.now() > pin.until || scroll.followingRef.current) {
        pinAnchorRef.current = null;
        return;
      }
      const anchorEl = findAnchorElement(transcriptEl, pin.kind, pin.id);
      if (!anchorEl) return;
      const top = computeRestoredScrollTop(transcriptEl, anchorEl, pin.offsetPx);
      if (Math.abs(transcriptEl.scrollTop - top) >= 1) scroll.restoreScroll(top, false);
    };
    const ro = new ResizeObserver(stabilize);
    ro.observe(transcriptEl);
    for (const child of Array.from(transcriptEl.children)) ro.observe(child);
    return () => ro.disconnect();
  }, [scroll, transcriptEl]);

  // Persist reading spot (or keep armed own-send) in memory right before DOM teardown on chat switch.
  useLayoutEffect(() => {
    return () => {
      if (captureFrameRef.current !== null) {
        window.cancelAnimationFrame(captureFrameRef.current);
        captureFrameRef.current = null;
      }
      pinAnchorRef.current = null;
      // Switching away before a previous saved spot finished loading: preserve it untouched.
      if (pendingRestoreRef.current !== null) return;
      const armed = armedSendRef.current;
      if (armed && scroll.followingRef.current) {
        if (armed.messageId === null && itemsNow.current?.length) {
          for (let i = itemsNow.current.length - 1; i >= 0; i--) {
            const item = itemsNow.current[i]!;
            if (!isOwnUserMessage(item)) continue;
            if (armed.afterId === null || item.id > armed.afterId) {
              armed.messageId = item.id;
              resolveOwnSendPosition(chatId, armed.token, item.id);
            }
            break;
          }
        }
        return;
      }
      if (!scroll.followingRef.current) {
        const el = scrollContainerRef.current;
        const live = el ? captureViewportAnchor(el, ordsRef.current) : null;
        const anchor = live ?? lastSpotRef.current?.anchor ?? null;
        if (anchor) {
          saveReadingSpot(chatId, anchor, el?.scrollTop ?? lastSpotRef.current?.scrollTop ?? 0, {
            seen: latestSeenNow.current,
            hadUnread: scroll.hasNewRef.current,
          });
          return;
        }
      }
      clearReadingPosition(chatId);
    };
  }, [chatId]); // eslint-disable-line react-hooks/exhaustive-deps
  const findFollow = useCallback(
    (on: boolean) => {
      if (!on) {
        pendingRestoreRef.current = null;
        pinAnchorRef.current = null;
        disarmOwnSend();
      }
      scroll.follow(on);
    },
    [disarmOwnSend, scroll],
  );
  const find = useFind({
    box: scroll.containerRef,
    selector: '[data-mid], [data-tid]',
    idOf: (el) => (el.dataset.tid ? `t:${el.dataset.tid}` : el.dataset.mid ? `m:${el.dataset.mid}` : ''),
    containerOf: (key) =>
      key.startsWith('t:')
        ? (scroll.containerRef.current?.querySelector<HTMLElement>(`[data-tids~="${key.slice(2)}"]`) ?? null)
        : null,
    ordOf: (key) => ords.get(key),
    lookup: (query) => unwrap(api.chats.find({ chatId, query })),
    reach: (key) => {
      const kind = key.startsWith('t:') ? 'tool' : 'message';
      const id = Number(key.slice(2));
      if (!Number.isInteger(id) || id <= 0) return;
      const target = { kind, id } as const;
      setWanted(target);
      loadTo.current(target);
    },
    loading: () => loadingMore.current,
    follow: findFollow,
    version: `${ords.size}:${snap?.items.at(-1)?.id ?? 0}:${recordingVersion}`,
    onError: report,
  });
  const prevSeen = useRef<{ seen: LatestSeen; draft: string } | null>(null);
  const newestItem = snap?.items.at(-1);
  const newestKey = newestItem ? `${newestItem.type}:${newestItem.id}:${newestItem.ord}` : '';

  useEffect(() => {
    if (!snap) return;
    // The newest step: older ones that were loaded or rewound are nothing new.
    const currentSeen = captureLatestSeen(snap.items, snap.pending.length, snap.draft.length);
    if (focusMessageId && focused.current !== focusMessageId) {
      const el = chatRef.current?.querySelector(`[data-mid="${focusMessageId}"]`);
      if (el) {
        focused.current = focusMessageId;
        pendingRestoreRef.current = null;
        pinAnchorRef.current = null;
        // Opened at a message (from Search): reading there, not following.
        scroll.follow(false);
        el.scrollIntoView({ block: 'center' });
        el.classList.add('focus');
        setTimeout(() => el.classList.remove('focus'), 2500);
        prevSeen.current = { seen: currentSeen, draft: snap.draft };
        return;
      }
    }
    if (pendingRestoreRef.current !== null) return;
    const prev = prevSeen.current;
    prevSeen.current = { seen: currentSeen, draft: snap.draft };
    if (focused.current !== null && focused.current === focusMessageId) return;
    if (prev && !scroll.followingRef.current) {
      const grew = hasNewActivitySince(prev.seen, {
        items: snap.items,
        draft: snap.draft,
        pendingCount: snap.pending.length,
        prevDraft: prev.draft,
      });
      if (grew) scroll.markNew();
      return;
    }
    scroll.syncScroll();
  }, [newestKey, snap?.items.length, snap?.draft, snap?.pending.length, focusMessageId]); // eslint-disable-line react-hooks/exhaustive-deps

  const { loaded: profilesLoaded, profiles, profileById } = useProfilesStore();

  const chatProvider = chat?.provider ?? 'claude';
  const chatClaudeAccount = chat?.claudeAccount ?? null;
  const chatProfile = chat && chat.profileId ? (profileById.get(chat.profileId) ?? null) : null;
  const providerName = chatProfile ? chatProfile.name : aiDisplayName(chatProvider);
  const claude = chatProvider === 'claude';

  const switchProfile = useCallback(
    (profileId: string) =>
      unwrap(api.chats.setProfile({ id: chatId, profileId }))
        .then((c) => {
          replaceChat(c);
          onChanged(c);
        })
        .catch(report),
    [chatId, onChanged, replaceChat, report],
  );

  // Another AI for this same chat. It hasn't seen any of it, so it reads a recap first: asked, with
  // about how much that takes, unless nothing has been said yet.
  const answerers = useAnswerers();
  const others = useMemo(
    () =>
      isRemote || !chat
        ? []
        : answerers.filter((a) => !isAnswering(a, { ...chat, profileId: chatProfile?.id ?? null })),
    [answerers, chat, chatProfile],
  );
  // When it can't go on: another plan than the one it is on, and never a version (they are of these same AIs).
  const waysOn = useMemo(() => others.filter((a) => !isVersion(a) && !(chat && sameAi(a, chat))), [others, chat]);
  const hasMessages = (snap?.items.length ?? 0) > 0;
  const switchTo = useCallback(
    async (to: Answerer): Promise<boolean> => {
      try {
        // To or from my own version of the AI that answers already: it knows the chat, so nothing is read again.
        if (hasMessages && !(chat && sameAi(to, chat))) {
          const cost = await unwrap(api.chats.switchCost({ chatId, provider: to.provider }));
          if (!(await confirmDialog({ ...switchQuestion(to.name, cost), confirm: `Switch to ${to.name}` })))
            return false;
        }
        const { key: _key, name: _name, ...target } = to;
        const c = await unwrap(api.chats.switchTo({ chatId, ...target }));
        replaceChat(c);
        onChanged(c);
        return true;
      } catch (e) {
        report(e);
        return false;
      }
    },
    [chat, chatId, hasMessages, onChanged, replaceChat, report],
  );

  const setOptions = useCallback(
    (opts: {
      model?: string | null;
      effort?: EffortLevel | null;
      ultra?: boolean;
      permissionMode?: ChatPermissionMode;
      allowEdits?: boolean;
    }) =>
      unwrap(api.chats.setOptions({ chatId, ...opts }))
        .then((c) => {
          replaceChat(c);
          onChanged(c);
        })
        .catch(report),
    [chatId, onChanged, replaceChat, report],
  );

  const send = useCallback(
    async (text: string, attachmentIds: number[] = []) => {
      // /usage (and the old /budget) opens Account & Usage on this chat's account, as Claude's does.
      if (onOpenUsage && /^\/(usage|budget)(\s|$)/i.test(text)) {
        onOpenUsage(chatProvider === 'claude' ? chatClaudeAccount : null);
        return true;
      }
      // What I send, and the answer to it, come into view.
      pendingRestoreRef.current = null;
      pinAnchorRef.current = null;
      toLatest();
      const afterId = lastOwnUserMessageId(itemsNow.current ?? []);
      const token = armOwnSendPosition(chatId, afterId, OWN_SEND_TOP_INSET, latestSeenNow.current);
      armedSendRef.current = { token, afterId, messageId: null };
      try {
        const r = await unwrap(
          api.chats.send({ chatId, text, attachmentIds: attachmentIds.length ? attachmentIds : undefined }),
        );
        if (r.card) {
          cancelOwnSendPosition(chatId, token);
          if (armedSendRef.current?.token === token) armedSendRef.current = null;
          setCards((cur) => [...cur.slice(-4), r.card!]);
        } else if (r.chatId !== chatId) {
          // A prefix sent it to another chat: go there without leaving a stale anchor here.
          cancelOwnSendPosition(chatId, token);
          if (armedSendRef.current?.token === token) armedSendRef.current = null;
          onOpenChat(r.projectId, r.chatId);
        }
        return true;
      } catch (e) {
        cancelOwnSendPosition(chatId, token);
        if (armedSendRef.current?.token === token) armedSendRef.current = null;
        report(e);
        return false;
      }
    },
    [chatClaudeAccount, chatId, chatProvider, onOpenChat, onOpenUsage, report, toLatest],
  );

  /** Stops the running turn and sends at once. */
  const sendNow = useCallback(
    async (text: string, attachmentIds: number[] = []) => {
      pendingRestoreRef.current = null;
      pinAnchorRef.current = null;
      toLatest();
      const afterId = lastOwnUserMessageId(itemsNow.current ?? []);
      const token = armOwnSendPosition(chatId, afterId, OWN_SEND_TOP_INSET, latestSeenNow.current);
      armedSendRef.current = { token, afterId, messageId: null };
      try {
        const r = await unwrap(
          api.chats.sendNow({ chatId, text, attachmentIds: attachmentIds.length ? attachmentIds : undefined }),
        );
        if (r.card) {
          cancelOwnSendPosition(chatId, token);
          if (armedSendRef.current?.token === token) armedSendRef.current = null;
          setCards((cur) => [...cur.slice(-4), r.card!]);
        } else if (r.chatId !== chatId) {
          cancelOwnSendPosition(chatId, token);
          if (armedSendRef.current?.token === token) armedSendRef.current = null;
          onOpenChat(r.projectId, r.chatId);
        }
        return true;
      } catch (e) {
        cancelOwnSendPosition(chatId, token);
        if (armedSendRef.current?.token === token) armedSendRef.current = null;
        report(e);
        return false;
      }
    },
    [chatId, onOpenChat, report, toLatest],
  );

  const editMessage = useCallback(
    (messageId: number, text: string) => {
      pendingRestoreRef.current = null;
      pinAnchorRef.current = null;
      toLatest();
      const beforeEdited = (itemsNow.current ?? []).filter((i) => i.type !== 'message' || i.id < messageId);
      const afterId = lastOwnUserMessageId(beforeEdited);
      const token = armOwnSendPosition(chatId, afterId);
      armedSendRef.current = { token, afterId, messageId: null };
      return unwrap(api.chats.editResend({ chatId, messageId, text })).then(
        () => true,
        (e: unknown) => {
          cancelOwnSendPosition(chatId, token);
          if (armedSendRef.current?.token === token) armedSendRef.current = null;
          report(e);
          return false;
        },
      );
    },
    [chatId, report, toLatest],
  );

  const interrupt = useCallback(() => void unwrap(api.chats.interrupt({ chatId })).catch(report), [chatId, report]);
  /** What I wrote last here myself: not another chat's message, not a huddle's prompt. */
  const lastSent = useCallback(() => {
    const mine = itemsNow.current?.findLast((i) => isOwnUserMessage(i));
    return mine?.type === 'message' ? mine.text : null;
  }, []);

  const modes = useMemo(
    () =>
      claude
        ? MODES
        : chatProvider === 'gemini' || chatProvider === 'codex'
          ? MODES.filter((m) => m.value === 'default' || m.value === 'auto' || m.value === 'fullAuto')
          : [],
    [chatProvider, claude],
  );
  const sessionModel = snap?.session.model ?? null;
  const chatModel = chat?.model ?? null;
  const chatEffort = chat?.effort ?? null;
  const chatPermissionMode = chat?.permissionMode ?? 'default';
  const chatProfileId = chat?.profileId ?? null;
  const model = currentModel(models, chatModel, sessionModel);
  const efforts: readonly EffortLevel[] = useMemo(
    () => (model ? model.efforts : chatProvider === 'claude' ? EFFORT_LEVELS : []),
    [chatProvider, model],
  );
  const chatUltra = chat?.ultra ?? false;
  const ultra = useMemo<UltraChoice | null>(
    () =>
      !model?.ultra || (chatProvider !== 'claude' && chatProvider !== 'codex')
        ? null
        : { name: chatProvider === 'codex' ? 'Ultra' : 'Ultracode', on: chatUltra, isEffort: chatProvider === 'codex' },
    [chatProvider, chatUltra, model],
  );

  const answersOn = (chatProfile?.on ? null : chatProfile?.model) ?? chatModel ?? snap?.session.model ?? null;
  const claudeName = chatProvider === 'claude' ? accountName(accounts, chatClaudeAccount) : null;

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [aiPopOpen, setAiPopOpen] = useState(false);
  const [modePopOpen, setModePopOpen] = useState(false);
  const [ringPopOpen, setRingPopOpen] = useState(false);
  const [exactLevelsOpen, setExactLevelsOpen] = useState(false);
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const aiBtnRef = useRef<HTMLButtonElement>(null);
  const modeBtnRef = useRef<HTMLButtonElement>(null);
  const ringBtnRef = useRef<HTMLButtonElement>(null);
  const detailsId = useId();
  const detailsToggleRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setDetailsOpen(false);
    setAiPopOpen(false);
    setModePopOpen(false);
    setRingPopOpen(false);
  }, [chatId]);

  const permInfo = useMemo(
    () => permissionSummary(chatPermissionMode, chatProvider),
    [chatPermissionMode, chatProvider],
  );
  const activePerm = useMemo(
    () => activePermissionOption(chatProvider, chatPermissionMode),
    [chatProvider, chatPermissionMode],
  );
  // With several accounts of one AI, the name says which one answers.
  const answering = chat && !chatProfile ? answerers.find((a) => isAnswering(a, chat)) : undefined;
  const chatDisplayName = chatProfile
    ? rec.name(chatProfile.name)
    : answering && chatProvider !== 'api'
      ? answererDisplayName(answering)
      : aiDisplayName(chatProvider);

  const controls = useMemo(
    () => (
      <>
        <span className="chat20-chip-wrap">
          <button
            ref={aiBtnRef}
            type="button"
            className="chat20-chip"
            aria-haspopup="dialog"
            aria-expanded={aiPopOpen}
            title={`Who answers: ${chatDisplayName}`}
            onClick={() => setAiPopOpen((v) => !v)}
            data-testid="model-button"
          >
            {chatProfile ? (
              <span className="model-dot" style={{ background: chatProfile.color }} aria-hidden="true" />
            ) : (
              <ModelDot provider={chatProvider} account={chatClaudeAccount} />
            )}
            <span className="chat20-chip-label">{chatDisplayName}</span>
            <Icon name="chevronDown" size={14} />
          </button>
          {aiPopOpen && (
            <WhoAnswersPopover
              anchor={aiBtnRef.current}
              provider={chatProvider}
              profileId={chatProfileId}
              profileMissing={profilesLoaded && chatProvider === 'api' && !chatProfile}
              name={chatDisplayName}
              limits={limits}
              models={models}
              canPickModels={providerHasModelList(chatProvider)}
              loadingModels={modelList.loading}
              modelsFailed={modelList.failed}
              onRetryModels={retryModels}
              chosenModel={chatModel}
              effort={chatEffort}
              efforts={efforts}
              ultra={ultra}
              others={others}
              onSelectProvider={(to) => {
                if (chatProvider === 'api' && to.provider === 'api' && to.profileId) {
                  void switchProfile(to.profileId);
                } else {
                  void switchTo(to);
                }
              }}
              onSelectModel={(v) =>
                void setOptions({
                  model: v,
                  ...(ultra?.on && models.find((m) => m.value === v)?.ultra ? { ultra: true } : {}),
                })
              }
              onSelectEffort={(level) => void setOptions({ effort: level })}
              onSelectUltra={(on) => void setOptions({ ultra: on })}
              onClose={(giveBack) => {
                setAiPopOpen(false);
                if (giveBack) aiBtnRef.current?.focus();
              }}
            />
          )}
        </span>
        <span className="chat20-chip-wrap">
          <button
            ref={modeBtnRef}
            type="button"
            className="chat20-chip"
            aria-haspopup="dialog"
            aria-expanded={modePopOpen}
            title={`${activePerm.label}: ${activePerm.detail}`}
            onClick={() => setModePopOpen((v) => !v)}
            data-testid="mode-select"
          >
            <Icon name={activePerm.icon} size={14} />
            <span className="chat20-chip-label">{activePerm.label}</span>
            <Icon name="chevronDown" size={14} />
          </button>
          {modePopOpen && (
            <WhatMayItDoPopover
              anchor={modeBtnRef.current}
              provider={chatProvider}
              mode={chatPermissionMode}
              simpleView={simpleView}
              onSelectMode={(m) => void setOptions({ permissionMode: m })}
              onOpenExactLevels={() => setExactLevelsOpen(true)}
              onClose={(giveBack) => {
                setModePopOpen(false);
                if (giveBack) modeBtnRef.current?.focus();
              }}
            />
          )}
        </span>
        {chatProvider === 'api' && <WorkspaceAccessButton chatId={chatId} profileId={chatProfileId} onError={report} />}
      </>
    ),
    [
      activePerm,
      aiPopOpen,
      chatClaudeAccount,
      chatDisplayName,
      chatEffort,
      chatId,
      chatModel,
      chatPermissionMode,
      chatProfile,
      chatProfileId,
      chatProvider,
      efforts,
      limits,
      modePopOpen,
      modelList.failed,
      modelList.loading,
      models,
      others,
      profilesLoaded,
      report,
      retryModels,
      setOptions,
      simpleView,
      switchProfile,
      switchTo,
      ultra,
    ],
  );

  const [drawerTab, setDrawerTab] = useState<'terminal' | 'tasks'>('terminal');
  const openChatUsage = useMemo(
    () => (onOpenUsage ? () => onOpenUsage(chatClaudeAccount) : undefined),
    [chatClaudeAccount, onOpenUsage],
  );
  const snapUsage = snap?.usage;
  const knownMemory = Boolean(snapUsage?.contextUsed && snapUsage?.contextMax);
  const memPct = knownMemory ? Math.min(100, Math.round((snapUsage!.contextUsed! / snapUsage!.contextMax!) * 100)) : 0;
  const showMemoryChip = Boolean(snapUsage && (!simpleView || knownMemory));
  const meter = useMemo(
    () => (
      <span className="cpr-meta-group">
        {showMemoryChip && snapUsage && (
          <span className="chat20-chip-wrap">
            <button
              ref={ringBtnRef}
              type="button"
              className="chat20-chip"
              aria-haspopup="dialog"
              aria-expanded={ringPopOpen}
              aria-label={knownMemory ? `Memory ${memPct}% full` : 'Chat memory and plan'}
              onClick={() => setRingPopOpen((v) => !v)}
              data-testid="context-ring"
            >
              <span className="chat20-chip-label">{knownMemory ? `Memory ${memPct}% full` : 'Memory'}</span>
            </button>
            {ringPopOpen && (
              <MemoryRingPopover
                anchor={ringBtnRef.current}
                provider={chatProvider}
                usage={snapUsage}
                limits={limits}
                busy={Boolean(snap?.busy)}
                onShorten={() => {
                  if (chatProvider === 'claude') void send('/compact');
                  else setFill((f) => ({ text: SUM_UP, n: (f?.n ?? 0) + 1 }));
                }}
                onOpenUsage={openChatUsage}
                onClose={(giveBack) => {
                  setRingPopOpen(false);
                  if (giveBack) ringBtnRef.current?.focus();
                }}
              />
            )}
          </span>
        )}
        {!simpleView && (
          <button
            ref={detailsToggleRef}
            type="button"
            className="ghost small cpr-details-toggle"
            aria-expanded={detailsOpen}
            aria-controls={detailsId}
            title={detailsOpen ? 'Hide chat details and shortcuts' : 'Show chat details and shortcuts'}
            onClick={() => setDetailsOpen((o) => !o)}
            data-testid="composer-details-toggle"
          >
            <Icon name={detailsOpen ? 'chevronDown' : 'info'} size={13} />
            <span className="cpr-details-word">Details</span>
          </button>
        )}
      </span>
    ),
    [
      chatProvider,
      detailsId,
      detailsOpen,
      knownMemory,
      limits,
      memPct,
      openChatUsage,
      ringPopOpen,
      send,
      showMemoryChip,
      simpleView,
      snap?.busy,
      snapUsage,
    ],
  );

  // The next steps under the last answer. The same object while nothing in it changed: the transcript is memoized.
  const snapItems = snap?.items;
  const chatPaused = Boolean(chat?.pausedAt);
  const changedFiles = diff?.files ?? 0;
  const did = useMemo(() => (snapItems ? lastRun(snapItems) : null), [snapItems]);
  const answerCopies = useAnswerCopies(
    chatId,
    did?.changes ? did.messageId : null,
    noGitIn === chatId && !busy,
    `${panelKey}:${copyMoves}`,
  );
  const undoAnswer = useCallback(() => setUndoOpen(answerCopies?.messageId ?? true), [answerCopies]);
  /** The button that was pressed went with its line: the keyboard goes on in the message box. */
  const focusIfLost = useCallback(
    () =>
      setTimeout(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        chatRef.current?.querySelector<HTMLElement>('[data-testid="composer"]')?.focus();
      }, 50),
    [],
  );
  const shownCopies = useMemo(
    () =>
      answerCopies && (!answerCopies.none || did?.wrote)
        ? {
            ...answerCopies,
            keep: () => {
              answerCopies.keep();
              focusIfLost();
            },
          }
        : null,
    [answerCopies, did, focusIfLost],
  );
  const answerNext = useMemo(() => {
    if (!did || chatPaused) return undefined;
    const readOnlyAi = chatProvider === 'ollama' || chatProvider === 'api' || chatProvider === 'claude-api';
    return {
      onSend: (text: string) => void send(text),
      onAskOther: () => setPanel('ask'),
      changed: did.changes ? changedFiles : 0,
      onShowChanges: () => setSide('changes'),
      copies: shownCopies,
      onUndo: undoAnswer,
      onSeeLarge: isRemote ? undefined : () => setSide('preview'),
      onPreview: did.page && !isRemote ? () => setSide('preview') : undefined,
      readOnly: readOnlyAi,
      onSwitchEditor: readOnlyAi
        ? () => chatRef.current?.querySelector<HTMLButtonElement>('[data-testid="model-button"]')?.click()
        : undefined,
    };
  }, [did, chatPaused, changedFiles, send, chatProvider, shownCopies, undoAnswer]);

  if (!snap || !chat)
    return (
      <section
        className="chat chat-redesign"
        data-testid={secondary ? 'split-chat-pane' : 'chat-pane'}
        data-chat-page={chatId}
        ref={chatRef}
      >
        {failed && <LoadFailed what="this chat" onRetry={loadAgain} />}
      </section>
    );
  // Claude, Gemini and Codex change files; the others (Ollama, Claude through the API) only answer.
  const readOnly = !(EDITOR_PROVIDERS as readonly string[]).includes(chat.provider);
  const cwd = chat.worktreePath ?? project.path;
  // Changes and Preview: at the top right as in every chat, or in the rail where there is no header of its own (the
  // second of two chats, a phone).
  const inHeader = !secondary && !isRemote && Boolean(actionsSlot);
  // A new, empty chat has nothing to show in them: their room is kept, so the bar stays still when they come.
  const nothingYet = snap.items.length === 0 && !snap.draft && !snap.busy && !diff?.files && side === null;
  const waiting = nothingYet ? ' not-yet' : '';
  const panelButtons = (top: boolean) => [
    <button
      key="changes"
      type="button"
      className={
        top
          ? `ghost small head-panel ${side === 'changes' ? 'active' : ''}${waiting}`
          : `rail-btn ${side === 'changes' ? 'active' : ''}${waiting}`
      }
      onClick={() => setSide(side === 'changes' ? null : 'changes')}
      aria-pressed={side === 'changes'}
      title={
        diff && (diff.added || diff.removed)
          ? `Changes: ${diff.files} file${diff.files === 1 ? '' : 's'} changed, ${diff.added} lines added, ${diff.removed} removed${chat.worktreePath ? ` since ${chat.baseBranch ?? 'its base'}` : ', not committed yet'}`
          : 'Changes: what changed in your files, and how to keep or undo it'
      }
      aria-label="Changes"
      data-testid="toggle-changes"
    >
      <Icon name={top ? 'pencil' : 'panel'} size={top ? 14 : 17} />
      <span className={top ? 'btn-label' : 'rail-word'}>Changes</span>
      {top && diff !== null && diff.files > 0 && (
        <span className="head-count" data-testid="changes-count">
          {diff.files}
        </span>
      )}
      {!top && diff && (diff.added > 0 || diff.removed > 0) && (
        <span className="diffstat rail-diffstat" data-testid="chat-diffstat">
          <span className="added">+{diff.added}</span>
          <span className="removed">−{diff.removed}</span>
        </span>
      )}
    </button>,
    !isRemote && (
      <button
        key="preview"
        type="button"
        className={
          top
            ? `ghost small head-panel ${side === 'preview' ? 'active' : ''}${waiting}`
            : `rail-btn ${side === 'preview' ? 'active' : ''}${waiting}`
        }
        onClick={() => setSide(side === 'preview' ? null : 'preview')}
        aria-pressed={side === 'preview'}
        title="See it running: the page or app you are making, beside this chat"
        aria-label="Preview"
        data-testid="toggle-preview"
      >
        <Icon name="eye" size={top ? 14 : 17} />
        <span className={top ? 'btn-label' : 'rail-word'}>Preview</span>
      </button>
    ),
  ];

  const togglePause = () =>
    void unwrap(api.chats.setPaused({ chatId, paused: !chat.pausedAt }))
      .then((c) => {
        replaceChat(c);
        onChanged(c);
      })
      .catch(report);
  const held = snap.items.filter((i) => i.type === 'message' && i.held).length;

  // While recording mode is on the box shows a stand-in and can't be typed in: nothing to keep.
  const shownTitle = rec.on ? rec.name(chat.title) : title;
  const commitTitle = () => {
    if (rec.on) return;
    if (keepTitle.current) {
      keepTitle.current = false;
      setTitle(chat.title);
      return;
    }
    const t = title.trim();
    if (t && t !== chat.title) onRename(chat, t);
    else setTitle(chat.title);
  };

  const openLink = (link: CardLink) => {
    if (link.kind === 'chat') onOpenChat(link.projectId, link.chatId, link.messageId);
    else if (link.kind === 'note') onOpenNote(link.path);
    else if (link.kind === 'handoff') onOpenHandoff(link.id);
    else if (link.kind === 'chatFile') openFile(link.path);
    else onOpenPage(link.page, link.at);
  };

  // Retry: once the model has answered (or failed) my last message, and it isn't held or paused.
  const lastItem = snap.items.at(-1);
  const canRetry =
    !snap.busy &&
    !chat.pausedAt &&
    lastItem !== undefined &&
    !(lastItem.type === 'message' && lastItem.author === 'affluent') &&
    // A long chat opens with only its newest items: my message may sit before them.
    (snap.hasEarlier === true || snap.items.some((i) => i.type === 'message' && i.author === 'affluent' && !i.held));
  const retryInFooter = canRetry && lastItem?.type === 'message' && isModelId(lastItem.author);
  /** The error the last turn ended on: the card under it has the ways on. */
  const failedItem =
    lastItem?.type === 'message' && lastItem.author === 'app' && lastItem.kind === 'error' ? lastItem : null;
  /** A used-up plan is said once: by that card, which has the ways on, and not by a red line above it as well. */
  const planUsedUp = failedItem !== null && isPlanUsedUp(chat.provider, failedItem.text);
  const showAll = focusMessageId !== undefined && focusMessageId !== null;

  return (
    <section
      className={`chat chat-redesign ${secondary ? 'is-secondary' : ''}`}
      data-testid={secondary ? 'split-chat-pane' : 'chat-pane'}
      data-chat-page={chatId}
      ref={chatRef}
      style={terminal ? ({ '--terminal-h': `${terminalShare * 100}%` } as CSSProperties) : undefined}
    >
      {secondary && (
        <div className="split-chat-bar" data-testid="split-chat-header">
          <span className="split-chat-title">
            <ChatMark chat={chat} size={14} />
            <strong>{rec.name(chat.title)}</strong>
            <span className="muted small-label">{rec.name(project.name)}</span>
          </span>
          <div className="split-chat-actions">
            <button
              type="button"
              className="ghost small"
              onClick={() => onOpenChat(chat.projectId, chat.id)}
              title="Put this chat on the left, with its full bar and side panels"
              data-testid="swap-split-chat"
            >
              Swap sides
            </button>
            {onCloseSplit && (
              <button
                type="button"
                className="ghost icon-only"
                onClick={onCloseSplit}
                aria-label="Close split view"
                title={`Close split view (${keys.toggleSplit})`}
                data-testid="close-split-chat"
              >
                <Icon name="x" size={14} />
              </button>
            )}
          </div>
        </div>
      )}
      {!secondary &&
        topSlot &&
        createPortal(
          <header className="chat-header">
            {onOpenProject ? (
              <button
                type="button"
                className="ghost small chat-crew"
                data-testid="chat-open-crew"
                onClick={onOpenProject}
                aria-label={`${rec.name(project.name)}: open the project`}
                title={`Open ${rec.name(project.name)}: its chats and what they are doing\n${rec.path(project.path, true)}`}
              >
                <Icon name="users" size={14} />
                <span className="chat-crumb">{rec.name(project.name)}</span>
              </button>
            ) : (
              <span className="chat-crumb" title={rec.path(project.path, true)}>
                {rec.name(project.name)}
              </span>
            )}
            <span className="chat-crumb-sep" aria-hidden="true">
              /
            </span>
            <div className="chat-title-block">
              <input
                className="title-input"
                value={shownTitle}
                size={Math.max(8, shownTitle.length + 1)}
                maxLength={200}
                readOnly={rec.on}
                aria-label="Chat title"
                title={rec.on ? 'Turn recording mode off to rename this chat' : 'Rename this chat'}
                data-testid="chat-title"
                onChange={(e) => {
                  if (!rec.on) setTitle(e.target.value);
                }}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') {
                    keepTitle.current = true;
                    e.currentTarget.blur();
                  }
                }}
              />
              {chat.teamRoleName && (
                <span
                  className="chat-team-role"
                  title={chat.teamRolePrompt || chat.teamRoleName}
                  data-testid="chat-team-role"
                >
                  {chat.teamRoleName}
                </span>
              )}
              {leadsProject && !/^lead$/i.test(chat.teamRoleName ?? '') && (
                <span
                  className="chat-team-role is-lead"
                  title="It leads the project: the project's row in the sidebar opens it, and it hears what the other chats finish"
                  data-testid="chat-leads"
                >
                  Lead
                </span>
              )}
            </div>
            {roomMates.length > 1 && (
              <span className="room-faces chat-room-faces" role="group" aria-label="This work on other models">
                {roomMates.map((c) => {
                  const profile = c.profileId ? (profileById.get(c.profileId) ?? null) : null;
                  const name = profile ? profile.name : MODEL_NAMES[c.provider];
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`room-face ${c.id === chatId ? 'on' : ''}`}
                      aria-current={c.id === chatId ? 'page' : undefined}
                      aria-label={c.id === chatId ? `${name}: this chat` : `Open ${rec.name(c.title)} on ${name}`}
                      title={c.id === chatId ? `${name}: this chat` : `${rec.name(c.title)} on ${name}`}
                      onClick={() => c.id !== chatId && onOpenChat(c.projectId, c.id)}
                      data-testid={`chat-room-face-${c.id}`}
                    >
                      {profile ? (
                        <ProfileGlyph icon={profile.icon} color={profile.color} size={15} />
                      ) : (
                        <ModelIcon provider={c.provider} account={c.claudeAccount} size={15} />
                      )}
                    </button>
                  );
                })}
              </span>
            )}
            <div className="chat-meta">
              {readOnly && (
                <span
                  className="badge"
                  title="This model can read the repository but not change files or run commands that need approval."
                >
                  Read-only
                </span>
              )}
              {/* The sign-in, only when it isn't the usual one (an API key, the stand-in provider), nor the
                  profile's own name, which stands beside it already. */}
              {!['Claude plan (/login)', 'Not started', chatProfile?.name].includes(
                credentialLabel(snap.session.credential),
              ) && (
                <SessionBadge
                  session={snap.session}
                  account={
                    chat.provider === 'claude' && accounts.length > 1
                      ? rec.name(accountName(accounts, chat.claudeAccount)) || null
                      : null
                  }
                />
              )}
              {chat.branch && (
                <span className="badge" title={`Worktree: ${rec.path(chat.worktreePath, true)}`}>
                  <Icon name="branch" size={12} />
                  <span className="mono badge-words">{rec.name(chat.branch)}</span>
                </span>
              )}
            </div>
          </header>,
          topSlot,
        )}
      {/* The chat's own buttons go to the right of the bar, so the ask box keeps the middle. */}
      {!secondary &&
        actionsSlot &&
        createPortal(
          <div className="chat-actions">
            {snap.busy && (
              <button
                type="button"
                className="secondary small"
                onClick={interrupt}
                title="Stop working (Esc)"
                data-testid="header-stop"
              >
                <Icon name="stop" size={13} />
                <span className="btn-label">Stop</span>
              </button>
            )}
            {inHeader && panelButtons(true)}
            {/* Both are in the menu beside them too, so the simple view has only that. */}
            {!simpleView && (
              <>
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => void unwrap(api.chatFiles.reveal({ chatId })).catch(report)}
                  title={`Open this chat's folder in ${HERE.files}: its transcript, your notes, attachments and what the model made`}
                  aria-label="Open folder"
                  data-testid="open-chat-folder"
                >
                  <Icon name="folder" size={14} />
                  <span className="btn-label">Open folder</span>
                </button>
                <button
                  type="button"
                  className={`ghost icon-only star-toggle ${chat.starred ? 'is-starred' : ''}`}
                  aria-pressed={chat.starred}
                  aria-label={chat.starred ? 'Starred: remove from Favorites' : 'Star: add to Favorites'}
                  title={
                    chat.starred
                      ? 'Starred. Click to remove it from Favorites'
                      : 'Star this chat to keep it in Favorites'
                  }
                  onClick={() =>
                    void unwrap(api.chats.setStarred({ id: chat.id, starred: !chat.starred }))
                      .then((c) => {
                        replaceChat(c);
                        onStarred(c);
                      })
                      .catch(report)
                  }
                  data-testid="star-chat"
                >
                  <Icon name="star" size={15} />
                </button>
              </>
            )}
            <Menu
              label="More for this chat"
              testId="chat-more"
              items={[
                {
                  id: 'rename',
                  label: 'Rename',
                  icon: 'pencil',
                  disabled: rec.on,
                  testId: 'chatmenu-rename',
                  run: () => setRenameDialogOpen(true),
                },
                {
                  id: 'pin',
                  label: chat.starred ? 'Unpin from top' : 'Keep at the top',
                  icon: 'pin',
                  testId: 'chatmenu-pin',
                  run: () =>
                    void unwrap(api.chats.setStarred({ id: chat.id, starred: !chat.starred }))
                      .then((c) => {
                        replaceChat(c);
                        onStarred(c);
                      })
                      .catch(report),
                },
                {
                  id: 'ask',
                  label: showAsk ? 'Close the second opinion' : 'Ask other AIs about this',
                  icon: 'users',
                  testId: 'toggle-ask',
                  run: () => togglePanel('ask'),
                },
                {
                  id: 'checkpoints',
                  label: 'Undo to an earlier point',
                  icon: 'undo',
                  testId: 'checkpoints',
                  run: () => setUndoOpen(true),
                },
                {
                  id: 'archive',
                  separatorBefore: true,
                  label: 'Archive',
                  detail: 'Out of the list, still searchable',
                  icon: 'archive',
                  testId: 'archive-chat',
                  run: () => onArchive(chat),
                },
                {
                  id: 'delete',
                  label: 'Delete',
                  icon: 'trash',
                  danger: true,
                  testId: 'delete-chat',
                  run: () => setDeleteDialogOpen(true),
                },
                // Additional 1.8 chat tools live cleanly under More actions so nothing is lost.
                {
                  id: 'find',
                  label: 'Find in this chat',
                  icon: 'search',
                  hint: 'Ctrl+F',
                  secondary: true,
                  testId: 'find-in-chat',
                  run: find.start,
                },
                ...(onOpenSplit
                  ? [
                      {
                        id: 'open-split',
                        label: 'Open beside another chat',
                        icon: 'compare' as const,
                        secondary: true,
                        testId: 'chatmenu-split',
                        run: onOpenSplit,
                      },
                    ]
                  : []),
                ...(!isRemote && !project.general && !chat.worktreePath && onOpenWorktreeCopy
                  ? [
                      {
                        id: 'separate-copy',
                        label: 'Work in a separate copy',
                        icon: 'branch' as const,
                        secondary: true,
                        testId: 'chatmenu-copy',
                        run: () => setCopyDialogOpen(true),
                      },
                    ]
                  : []),
                ...(!isRemote
                  ? [
                      {
                        id: 'dock-terminal',
                        label: 'Terminal',
                        detail: 'Type commands yourself',
                        icon: 'terminal' as const,
                        secondary: true,
                        testId: 'chatmenu-terminal',
                        run: () => {
                          setDrawerTab('terminal');
                          showTerminal(!terminal);
                        },
                      },
                    ]
                  : []),
                {
                  id: 'research',
                  label: panel === 'research' ? 'Close research' : 'Research in Claude',
                  icon: 'search',
                  secondary: true,
                  testId: 'toggle-research',
                  run: () => togglePanel('research'),
                },
                ...(!isRemote && !rec.on
                  ? [
                      {
                        id: 'pick-element',
                        label: 'Pick element from browser',
                        hint: 'Selector & styles',
                        icon: 'eye' as const,
                        secondary: true,
                        testId: 'pick-browser-element',
                        run: () =>
                          void unwrap(api.browser.pickElement())
                            .then((picked) => {
                              if (recOnRef.current) return;
                              setFill((f) => ({ text: picked.text, n: (f?.n ?? 0) + 1 }));
                            })
                            .catch(report),
                      },
                    ]
                  : []),
                {
                  id: 'working',
                  label: `Open the ${chat.worktreePath ? 'worktree' : 'project'} in ${HERE.files}`,
                  icon: 'folder',
                  secondary: true,
                  testId: 'open-working-folder',
                  run: () => void unwrap(api.chats.openIn({ chatId, where: 'explorer' })).catch(report),
                },
                {
                  id: 'open-chat-dir',
                  label: `Open chat folder in ${HERE.files}`,
                  icon: 'folder',
                  secondary: true,
                  run: () => void unwrap(api.chatFiles.reveal({ chatId })).catch(report),
                },
                {
                  id: 'terminal',
                  label: 'Open a terminal window here',
                  icon: 'terminal',
                  secondary: true,
                  testId: 'open-terminal',
                  run: () => void unwrap(api.chats.openIn({ chatId, where: 'terminal' })).catch(report),
                },
                {
                  id: 'export',
                  label: 'Export as Markdown',
                  icon: 'exportIcon',
                  secondary: true,
                  testId: 'export-chat',
                  run: () =>
                    void unwrap(api.data.exportChat({ chatId }))
                      .then((file) => setExported(file))
                      .catch(report),
                },
              ]}
            />
          </div>,
          actionsSlot,
        )}

      {exported && (
        <div className="header-note" role="status" data-testid="exported-note">
          <Icon name="check" size={14} />
          <span className="spacer">Saved this chat to {rec.path(exported)}</span>
          <button type="button" className="ghost small" onClick={() => setExported(null)}>
            Dismiss
          </button>
        </div>
      )}
      {showAsk && (
        <AskPanel chatId={chatId} chatProvider={chat.provider} onError={onError} onClose={() => setPanel(null)} />
      )}
      {panel === 'research' && <ResearchPanel chatId={chatId} onError={onError} onClose={() => setPanel(null)} />}
      {opinion && (
        <SecondOpinionReview
          reviewer={opinion.reviewer}
          draft={opinion.text}
          target={`${providerName} in "${rec.name(chat.title)}"`}
          onClose={() => setOpinion(null)}
          onSend={async (text) => {
            if (await send(text)) setOpinion(null);
          }}
        />
      )}
      {schedule && (
        <ScheduleBanner
          schedule={schedule}
          onEdit={() => onEditSchedule?.(schedule)}
          onChanged={() => onSchedulesChanged?.()}
          onError={onError}
        />
      )}
      {ownCopy && diff !== null && diff.files > 0 && (
        <CopyBar
          chat={chat}
          base={chat.baseBranch!}
          files={diff.files}
          busy={snap.busy}
          onReview={() => setSide('changes')}
          onChanged={copyMoved}
          onError={onError}
        />
      )}
      {viewing && <TextViewer path={viewing.path} text={viewing.text} onClose={() => setViewing(null)} />}
      <div
        ref={splitRef}
        className="chat-split"
        style={
          side
            ? ({
                '--side-w': `${sideShare * 100}%`,
              } as CSSProperties)
            : undefined
        }
      >
        <div className="chat-main">
          <FindBar find={find} where="chat" onAllChats={onSearchAll} />
          <OpenLinkContext.Provider value={openMessageLink}>
            <LinkMenuContext.Provider value={openLinkMenu}>
              <SaveSnippetContext.Provider value={saveSnippet}>
                <StepFilesContext.Provider value={stepFiles}>
                  <div
                    className="transcript"
                    data-testid="transcript"
                    data-finding={find.open || undefined}
                    ref={scroll.containerRef}
                    {...scroll.scrollProps}
                  >
                    {snap.interrupted && !snap.busy && (
                      <div className="hint-box interrupted" data-testid="interrupted">
                        This chat was interrupted when Nightport closed in the middle of a turn.
                        <button
                          type="button"
                          className="secondary small"
                          onClick={() => void send('Continue where you left off.')}
                          data-testid="resume"
                        >
                          Resume
                        </button>
                      </div>
                    )}
                    <HandoffBanner chatId={chatId} onOpen={onOpenHandoff} />
                    {profilesLoaded && chat.provider === 'api' && !chatProfile && (
                      <div className="hint-box" role="status" data-testid="missing-profile-banner">
                        <span>
                          The AI this chat ran on was removed. Everything in the chat stays. To go on, choose another AI
                          {others.length ? ' here or under the message box' : ''}.
                        </span>
                        {(others.length > 0 || profiles.length > 0) && (
                          <Select
                            aria-label="Choose another AI for this chat"
                            value=""
                            onChange={(e) => {
                              const to = others.find((a) => a.key === e.target.value);
                              if (to?.provider === 'api' && to.profileId) void switchProfile(to.profileId);
                              else if (to) void switchTo(to);
                              else if (e.target.value) void switchProfile(e.target.value);
                            }}
                          >
                            <option value="">Choose an AI</option>
                            {others.length
                              ? others.map((a) => (
                                  <option key={a.key} value={a.key}>
                                    {answererDisplayName(a)}
                                  </option>
                                ))
                              : profiles.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name}
                                  </option>
                                ))}
                          </Select>
                        )}
                      </div>
                    )}
                    {snap.items.length === 0 && !snap.draft && (
                      <div className="transcript-empty">
                        <NewChatStart
                          chat={chat}
                          project={project}
                          cwd={cwd}
                          simpleView={simpleView}
                          permissionMode={chatPermissionMode}
                          onChanged={(c) => {
                            replaceChat(c);
                            onChanged(c);
                          }}
                          onOpenChat={onOpenChat}
                          onError={onError}
                        />
                      </div>
                    )}
                    {(() => {
                      const lastUserIdx = snap.items.findLastIndex(
                        (i) => i.type === 'message' && i.author === 'affluent',
                      );
                      const turnItems = lastUserIdx >= 0 ? snap.items.slice(lastUserIdx + 1) : snap.items;
                      const turnTools = turnItems.filter((i): i is ToolItem => i.type === 'tool');
                      const isTurnLive = snap.busy || snap.pending.length > 0;
                      const stepsModel = isTurnLive
                        ? buildStepsModel({
                            turnTools,
                            plan: chatWork?.plan ?? null,
                            busy: snap.busy,
                            pendingCount: snap.pending.length,
                          })
                        : null;
                      const showLiveSteps = Boolean(stepsModel && stepsModel.rows.length > 0);
                      const liveToolIds = showLiveSteps ? new Set(turnTools.map((t) => t.id)) : null;
                      const lastUserItem = lastUserIdx >= 0 ? snap.items[lastUserIdx] : null;
                      const parseTs = (v: unknown): number | null => {
                        if (typeof v === 'number' && Number.isFinite(v)) return v;
                        if (typeof v === 'string') {
                          const ms = Date.parse(v);
                          if (Number.isFinite(ms)) return ms;
                        }
                        return null;
                      };
                      const turnStartedAt =
                        chatWork?.turn?.startedAt ??
                        parseTs(lastUserItem?.createdAt) ??
                        parseTs(turnItems[0]?.createdAt) ??
                        Date.now();
                      const quiet =
                        snap.busy && chatWork?.turn?.activity.kind === 'quiet' ? chatWork.turn.activity : null;
                      const activePlanStep = chatWork?.plan?.steps.find((s) => s.status === 'in_progress');
                      const workingStepText =
                        activePlanStep?.doing ||
                        activePlanStep?.text ||
                        (chatWork?.turn ? activityWords(chatWork.turn.activity) : null);
                      const lookAtQuestion = () => {
                        const card = chatRef.current?.querySelector<HTMLElement>('[data-testid="permission-card"]');
                        if (!card) return;
                        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        card.focus();
                      };

                      return (
                        <>
                          <LiveStepsContext.Provider value={liveToolIds}>
                            <SettledTranscript
                              items={snap.items}
                              busy={snap.busy}
                              hasDraft={Boolean(snap.draft)}
                              hasEarlier={Boolean(snap.hasEarlier)}
                              saidBelow={planUsedUp && (canRetry || snap.busy) ? failedItem!.id : null}
                              paused={Boolean(chat.pausedAt)}
                              canRewind={isRemote ? claude : !readOnly}
                              providerName={providerName}
                              chatProvider={chat.provider}
                              chatProfile={chatProfile}
                              retryInFooter={retryInFooter}
                              shown={shown}
                              showAll={showAll}
                              earlierRef={earlierRef}
                              onShowEarlier={showEarlier}
                              onRetry={retry}
                              onEditMessage={editMessage}
                              onRewindMessage={setUndoOpen}
                              onOpenFile={openFile}
                              onChangeRoute={changeRoute}
                              onReviewOpinion={openReviewOpinion}
                              answerNext={answerNext}
                              iAnswered={snap.queue.some((q) => q.fromChat === null && !sentForMe(q.text))}
                            />
                          </LiveStepsContext.Provider>
                          <StreamingDraft
                            text={snap.draft}
                            huddle={Boolean(
                              (() => {
                                const last = snap.items.findLast(
                                  (i) => i.type === 'message' && i.author === 'affluent',
                                );
                                return last && huddlePromptOf(last) === 'round';
                              })(),
                            )}
                          />
                          {showLiveSteps && stepsModel && (
                            <StepsCard
                              model={stepsModel}
                              onOpenChanges={() => setSide('changes')}
                              onLookAtQuestion={lookAtQuestion}
                            />
                          )}
                          <CardGuard keys={snap.pending.map((p) => p.requestId)} label="What waits for your answer">
                            {snap.pending.map((p) => (
                              <PermissionCard
                                key={p.requestId}
                                request={p}
                                providerName={providerName}
                                provider={chat.provider}
                                chatId={chatId}
                                mode={chat.permissionMode}
                                cwd={cwd}
                                onAnswer={(a) =>
                                  unwrap(api.chats.answerPermission({ chatId, requestId: p.requestId, ...a })).catch(
                                    report,
                                  )
                                }
                              />
                            ))}
                          </CardGuard>
                          {cards.map((card, i) => (
                            <OperatorCardView
                              key={i}
                              card={card}
                              onLink={openLink}
                              onClose={() => setCards((cur) => cur.filter((c) => c !== card))}
                            />
                          ))}
                          {snap.notice && (
                            <div className="notice-line" role="status" data-testid="notice">
                              <Icon name="alert" size={13} />
                              {snap.notice}
                            </div>
                          )}
                          {chat.pausedAt ? (
                            <div className="hint-box paused" role="status" data-testid="paused-banner">
                              <span>
                                Paused. {providerName} won't answer until you resume. What you write here is kept.
                              </span>
                              <button type="button" className="secondary small" onClick={togglePause}>
                                <Icon name="play" size={13} />
                                Resume
                              </button>
                            </div>
                          ) : (
                            held > 0 &&
                            !snap.busy && (
                              <div className="hint-box paused" role="status" data-testid="held-banner">
                                <span>
                                  {held === 1 ? 'One message' : `${held} messages`} you wrote while paused{' '}
                                  {held === 1 ? "hasn't" : "haven't"} been sent.
                                </span>
                                <button
                                  type="button"
                                  className="secondary small"
                                  onClick={() => void unwrap(api.chats.sendHeld({ chatId })).catch(report)}
                                  data-testid="send-held"
                                >
                                  <Icon name="send" size={13} />
                                  Send to {providerName}
                                </button>
                              </div>
                            )
                          )}
                          {canRetry && failedItem !== null && (
                            <TroubleCard
                              chatId={chatId}
                              lastId={failedItem.id}
                              failure={failedItem.text}
                              planUsedUp={planUsedUp}
                              who={chat}
                              providerName={providerName}
                              others={waysOn}
                              onRetry={retry}
                              onConnect={onConnectAi}
                              onGoOnWith={(to) => void switchTo(to).then((ok) => ok && retry())}
                              onError={report}
                            />
                          )}
                          {canRetry && !retryInFooter && failedItem === null && (
                            <div className="retry-row">
                              <RetryButton providerName={providerName} onRetry={retry} />
                            </div>
                          )}
                          {quiet && (
                            <QuietCard
                              chatId={chatId}
                              since={quiet.since}
                              again={quiet.again}
                              name={chatDisplayName}
                              onError={report}
                            />
                          )}
                          {snap.busy && !quiet && snap.pending.length === 0 && !snap.draft && (
                            <WorkingBanner
                              provider={chat.provider}
                              providerName={chatDisplayName}
                              claudeAccount={chat.claudeAccount}
                              profileColor={chatProfile?.color ?? null}
                              startedAt={turnStartedAt}
                              stepText={workingStepText}
                              onStop={interrupt}
                            />
                          )}
                        </>
                      );
                    })()}
                    <div ref={scroll.bottomRef} />
                    {!scroll.isFollowing && (
                      <button
                        type="button"
                        className={`jump-latest${scroll.hasNew ? ' has-new' : ''}`}
                        onClick={() => toLatest(true)}
                        aria-label={scroll.hasNew ? 'New messages, jump to bottom' : 'Jump to the latest'}
                        title={scroll.hasNew ? 'Jump to new messages' : 'Jump to the latest, and follow the chat again'}
                        data-testid="jump-latest"
                        data-has-new={scroll.hasNew ? 'true' : undefined}
                      >
                        <Icon name="chevronDown" size={scroll.hasNew ? 15 : 18} />
                        {scroll.hasNew && <span>New messages</span>}
                      </button>
                    )}
                  </div>
                </StepFilesContext.Provider>
              </SaveSnippetContext.Provider>
            </LinkMenuContext.Provider>
          </OpenLinkContext.Provider>
          {fileMenu.menu}

          <AgentsStrip tasks={tasks ?? []} onOpen={onOpenTasks} />

          {huddle && (
            <div className="huddle-ending-chat">
              <HuddleEnding
                id={huddle.id}
                mode={huddle.mode}
                status={huddle.status}
                words={`The talk on "${rec.name(huddle.topic.trim().split(/\r?\n/)[0]!.slice(0, 80))}" waits for you.`}
                hint="Get it written up, or open it and keep talking."
                onOpen={onOpenHuddle && (() => onOpenHuddle(huddle))}
                onEnded={onHuddleEnded}
                onError={(e) => onError(e instanceof Error ? e.message : String(e))}
              />
            </div>
          )}

          <TeamStrip
            lead={leadState(snap)}
            chatId={chatId}
            chats={chatsById}
            silent={silentChats}
            onOpenChat={(id) => onOpenChat(chat.projectId, id)}
            onError={onError}
          />

          {helpers.length > 0 && (
            <div className="helpers" data-testid="helpers">
              {helpers.map((h) => (
                <div key={h.chatId} className="helper-row" data-testid={`helper-${h.chatId}`}>
                  <span className={`model-dot m-claude ${h.busy ? 'pulse' : ''}`} aria-hidden="true" />
                  <span className="helper-text" title={`Branch ${rec.name(h.branch)}, from ${h.base}`}>
                    <strong>{rec.name(h.title)}</strong>, on {rec.name(h.accountName)}:{' '}
                    {h.busy
                      ? 'working'
                      : h.commits.length
                        ? `${h.commits.length} commit${h.commits.length === 1 ? '' : 's'} ready to merge`
                        : 'nothing to merge yet'}
                  </span>
                  <button type="button" className="ghost small" onClick={() => onOpenChat(h.projectId, h.chatId)}>
                    Open
                  </button>
                  {h.commits.length > 0 && (
                    <button
                      type="button"
                      className="small"
                      title="Puts a merge request for this chat's model in the box; send it as it is, or edit it first"
                      onClick={() => setFill((f) => ({ text: mergeRequest(h), n: (f?.n ?? 0) + 1 }))}
                      data-testid={`helper-merge-${h.chatId}`}
                    >
                      Ask to merge
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          <FirstCopyLine chat={chat} />

          {/* Right on top of the message box: what I wrote and what goes out next, in one place. */}
          <QueueList
            chatId={chatId}
            queue={snap.queue}
            busy={snap.busy}
            providerName={providerName}
            chats={allChats}
            folderId={chat.listFolderId}
            projectId={chat.projectId}
            hereName={currentFolderName ?? project.name}
            onOpenFile={openFile}
            onOpenChat={onOpenChat}
            onPicking={() => onChanged(chat)}
            onError={onError}
          />

          {detailsOpen && (
            <ComposerDetailsStrip
              id={detailsId}
              busy={snap.busy}
              aiLabel={claudeName ? `${providerName} (${rec.name(claudeName)})` : providerName}
              modelLabel={
                chatProfile && !chatProfile.on
                  ? `${rec.name(chatProfile.name)} (${chatProfile.model})`
                  : `${model?.displayName ?? answersOn ?? 'Default model'}${
                      ultra?.on ? ` · ${ultra.name}` : chatEffort ? ` · ${EFFORT_WORDS[chatEffort]} effort` : ''
                    }`
              }
              permissionText={
                modes.length > 0
                  ? `${permInfo.label}: ${permInfo.detail}`
                  : readOnly
                    ? 'Read-only chat: cannot edit files or run commands.'
                    : permInfo.detail
              }
              onClose={(returnFocus) => {
                setDetailsOpen(false);
                if (returnFocus) detailsToggleRef.current?.focus();
              }}
            />
          )}

          <Composer
            chatId={chatId}
            cwd={cwd}
            fill={fill}
            busy={snap.busy}
            paused={Boolean(chat.pausedAt)}
            started={snap.items.length > 0}
            looking={side === 'preview'}
            providerName={providerName}
            chatCandidates={allChats}
            currentFolderId={chat.listFolderId}
            currentFolderName={currentFolderName}
            currentProjectId={chat.projectId}
            currentProjectName={project.name}
            controls={controls}
            meter={meter}
            onSend={send}
            onSendNow={sendNow}
            lastSent={lastSent}
            onInterrupt={interrupt}
            onError={onError}
            onOpenSettings={(at) => onOpenPage('settings', at)}
          />
        </div>
        {side && (
          <SideResizer
            share={sideShare}
            fallback={sideFallback}
            label={
              side === 'files' ? 'Files' : side === 'device' ? 'Device' : side === 'preview' ? 'Preview' : 'Changes'
            }
            container={splitRef}
            onShare={setSideShare}
          />
        )}
        {side === 'changes' && (
          <ChangesPane
            chat={chat}
            refreshKey={`${panelKey}:${copyMoves}`}
            busy={snap.busy}
            onAskChat={(text) => send(text)}
            onError={onError}
            items={snap.items}
            projectName={project.name}
            onClose={() => setSide(null)}
            onUndo={() => setUndoOpen(true)}
            copies={shownCopies}
            onUndoAnswer={undoAnswer}
          />
        )}
        {side === 'preview' && (
          <PreviewPane
            key={chatId}
            chatId={chatId}
            items={snap.items}
            onClose={() => setSide(null)}
            onDevices={() => setSide('device')}
            onError={onError}
          />
        )}
        {side === 'files' && (
          <OpenLinkContext.Provider value={openMessageLink}>
            <LinkMenuContext.Provider value={openLinkMenu}>
              <FilesPane
                chatId={chatId}
                refreshKey={panelKey}
                focus={fileFocus}
                onOpenNote={onOpenNote}
                onError={onError}
              />
            </LinkMenuContext.Provider>
          </OpenLinkContext.Provider>
        )}
        {side === 'device' && <DevicePane chatId={chatId} onError={onError} onClose={() => setSide(null)} />}
        {/* The rail: this chat's panels, one click each, beside the chat. Tasks lives once, in the header. */}
        <nav className="activity-rail" aria-label="Panels" data-testid="activity-rail">
          {!inHeader && panelButtons(false)[0]}
          <button
            type="button"
            className={`rail-btn ${side === 'files' ? 'active' : ''}`}
            onClick={() => setSide(side === 'files' ? null : 'files')}
            aria-pressed={side === 'files'}
            title="Files: what the model made and what you attached, in the app"
            aria-label="Files"
            data-testid="toggle-files"
          >
            <Icon name="file" size={17} />
            <span className="rail-word">Files</span>
          </button>
          {!inHeader && panelButtons(false)[1]}
          {!isRemote && (
            <button
              type="button"
              className={`rail-btn ${side === 'device' ? 'active' : ''}`}
              onClick={() => setSide(side === 'device' ? null : 'device')}
              aria-pressed={side === 'device'}
              title="Device: run and preview an Android emulator or USB phone beside this chat"
              aria-label="Device"
              data-testid="toggle-device"
            >
              <Icon name="phone" size={17} />
              <span className="rail-word">Device</span>
            </button>
          )}
          {!isRemote && (
            <button
              type="button"
              className={`rail-btn ${terminal ? 'active' : ''}`}
              onClick={() => showTerminal(!terminal)}
              aria-pressed={terminal}
              title={`Terminal: a shell in this chat's folder (${keys.toggleTerminal})`}
              aria-label="Terminal"
              data-testid="toggle-terminal"
            >
              <Icon name="terminal" size={17} />
              <span className="rail-word">Terminal</span>
            </button>
          )}
        </nav>
      </div>
      {undoOpen !== false && (
        <UndoDialog
          chat={chat}
          items={snap.items}
          busy={snap.busy}
          before={typeof undoOpen === 'number' ? undoOpen : null}
          onClose={() => {
            setUndoOpen(false);
            focusIfLost();
          }}
          onDone={copyMoved}
        />
      )}
      {terminal && (
        <Suspense fallback={null}>
          <SideResizer
            axis="bottom"
            share={terminalShare}
            fallback={0.36}
            label="Bottom drawer"
            container={chatRef}
            onShare={setTerminalShare}
          />
          <div className="bottom-drawer-shell" data-testid="bottom-drawer">
            {(tasks?.length ?? 0) > 0 && (
              <div className="bottom-drawer-tabs" role="tablist" aria-label="Bottom drawer">
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === 'terminal'}
                  className={`bottom-drawer-tab ${drawerTab === 'terminal' ? 'active' : ''}`}
                  onClick={() => setDrawerTab('terminal')}
                  data-testid="drawer-tab-terminal"
                >
                  Terminal
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === 'tasks'}
                  className={`bottom-drawer-tab ${drawerTab === 'tasks' ? 'active' : ''}`}
                  onClick={() => setDrawerTab('tasks')}
                  data-testid="drawer-tab-tasks"
                >
                  Background tasks ({tasks!.length})
                </button>
              </div>
            )}
            {drawerTab === 'tasks' && (tasks?.length ?? 0) > 0 ? (
              <div className="bottom-drawer-tasks" data-testid="drawer-tasks-list">
                {tasks!.map((t) => (
                  <div key={t.taskId} className="bottom-drawer-task-row">
                    <span className="dot busy" aria-hidden="true" />
                    <span className="label">{rec.text(t.description || t.kind)}</span>
                    {t.doing && <span className="muted small-label">{rec.text(t.doing)}</span>}
                    {onOpenTasks && (
                      <button type="button" className="ghost small" onClick={onOpenTasks}>
                        Details
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <TerminalPanel key={chatId} chatId={chatId} onError={onError} onClose={() => showTerminal(false)} />
            )}
          </div>
        </Suspense>
      )}
      {exactLevelsOpen && (
        <ExactLevelsDialog
          provider={chatProvider}
          mode={chatPermissionMode}
          supportedModes={modes.map((m) => m.value)}
          onSelectMode={(m) => void setOptions({ permissionMode: m })}
          onClose={() => setExactLevelsOpen(false)}
        />
      )}
      {copyDialogOpen && onOpenWorktreeCopy && (
        <SeparateCopyDialog
          projectName={rec.name(project.name)}
          onConfirm={() => onOpenWorktreeCopy(project.id, chatProvider)}
          onClose={() => setCopyDialogOpen(false)}
        />
      )}
      {renameDialogOpen && (
        <RenameChatDialog
          currentTitle={chat.title}
          onSave={(next) => {
            setTitle(next);
            onRename(chat, next);
          }}
          onClose={() => setRenameDialogOpen(false)}
        />
      )}
      {deleteDialogOpen && (
        <DeleteChatDialog
          chat={chat}
          onArchive={() => onArchive(chat)}
          onDelete={() => {
            if (onDeleteConfirmed) onDeleteConfirmed(chat);
            else onDelete(chat);
          }}
          onClose={() => setDeleteDialogOpen(false)}
        />
      )}
    </section>
  );
}

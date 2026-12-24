import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ChatCandidate } from '../../electron/shared/chat-resolver';
import type {
  DiffStat,
  CardLink,
  Chat,
  ChatPermissionMode,
  EffortLevel,
  HelperInfo,
  ModelOption,
  OperatorCard,
  PlanUsage,
  Project,
  RunningTask,
  SessionInfo,
  Tier,
  Schedule,
  HuddleSummary,
} from '../../electron/shared/types';
import { EDITOR_PROVIDERS, EFFORT_LEVELS } from '../../electron/shared/types';
import { accountName, useClaudeAccounts } from '../claudeAccounts';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { Rested } from '../rested';
import { useChat } from '../chat/useChat';
import { type StepFiles, StepFilesContext } from './ToolCard';
import { PermissionCard } from './PermissionCard';
import { Composer } from './Composer';
import { ContextRing } from './ContextRing';
import { ModelPicker, type UltraChoice, currentModel } from './ModelMenu';
import { NewChatSetup } from './NewChatSetup';
import { ChangesPane } from './ChangesPane';
import './studio.css';
import { huddlePromptOf } from './HuddleFold';
import { relayedMessages } from '../relayed';
import { LoadFailed } from './LoadFailed';
import { useSettled } from './useSettled';
import { DevicePane } from './DevicePane';
import { SideResizer, useSideShare } from './SideResizer';
import { isRemote } from '../remote/bridge';
import { isAnswering, switchQuestion, useAnswerers, type Answerer } from '../answerers';
import { AskPanel } from './AskPanel';
import { ResearchPanel } from './ResearchPanel';
import { Icon, MODEL_MAKERS, MODEL_NAMES, ModelDot, ModelIcon, ModelTag, isModelId, type ModelId } from './Icon';
import { ProfileChip, ProfileGlyph } from './ProfileGlyph';
import { useProfilesStore } from '../public-ui/profilesStore';
import { confirmDialog } from './ConfirmDialog';
import { WorkspaceAccessButton } from './WorkspaceAccess';
import { FilesPane, SaveSnippetContext, fileMenuItems, fileName } from './FilesPane';
import { LinkMenuContext, OpenLinkContext, type LinkPlace } from './snippetContext';
import { folderMenuItems, menuPoint } from './FileLinks';
import { useContextMenu } from './ContextMenu';
import { TextViewer } from './TextViewer';
import { HandoffBanner, SecondOpinionReview } from './Handoffs';
import { OperatorCardView } from './Router';
import { Menu } from './Menu';
import { HuddleEnding } from './HuddleEnding';
import { QueueList } from './QueueList';
import { TeamStrip } from './TeamBoard';
import { progressWords } from './TasksPanel';
import { formatDuration, toolWords } from '../words';
import { useSmartScroll } from './useSmartScroll';
import { RetryButton, SettledTranscript, StreamingDraft } from './ChatTranscript';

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
  /** The chat's options changed (model, effort, permissions). */
  onChanged(chat: Chat): void;
  /** A vault note (research that came back, a library copy), by its path in the vault. */
  onOpenNote(path: string): void;
  /** A handoff draft from this chat, on its review screen. */
  onOpenHandoff(id: number): void;
  /** Another chat (the router sent a message there, or a card links to it). */
  onOpenChat(projectId: number, chatId: number, messageId?: number): void;
  /** A huddle this chat leads whose rounds are over: it waits for me to end it or keep talking. */
  huddle?: HuddleSummary | null;
  onOpenHuddle?(h: HuddleSummary): void;
  onHuddleEnded?(): void;
  /** Claude Code's subagents and background commands running for this chat now. */
  tasks?: RunningTask[];
  /** Account & Usage, on a Claude account (null: the default). */
  onOpenUsage?(accountId: string | null): void;
  onOpenTasks?(): void;
  /** The Tasks panel's state and switch: no longer shown in the chat (Tasks lives once, in the header). */
  tasksOpen?: boolean;
  tasksCount?: number;
  onToggleTasks?(): void;
  /** A page an operator card links to. */
  /** A page, and for Settings the id of the part to show. */
  onOpenPage(page: 'handoffs' | 'notes' | 'settings', at?: string): void;
  /** All active visible chats across projects/folders, for chat hotlinks and two-tier @ autocomplete. */
  allChats?: readonly ChatCandidate[];
  /** The chats by id, for what this chat's team calls its builders. */
  chatsById?: ReadonlyMap<number, Chat>;
  /** Current chat's sidebar folder name when filed (null when unfiled). */
  currentFolderName?: string | null;
  /** A new chat with another model, in the same project (from the model menu). */
  onError(message: string): void;
}

const PROVIDER_NAMES: Record<Chat['provider'], string> = MODEL_NAMES;

/** How often the strip of helpers is read, at most. */
const HELPERS_MS = 5000;

const MODES: { value: ChatPermissionMode; label: string }[] = [
  { value: 'default', label: 'Ask first' },
  { value: 'acceptEdits', label: 'Accept edits' },
  { value: 'plan', label: 'Plan only' },
  { value: 'auto', label: 'Auto' },
];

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
      {account ? (label === 'Claude plan (/login)' ? `Claude plan: ${account}` : `${label} (${account})`) : label}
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
        const parts = [
          t.lastTool ? toolWords(t.lastTool) : null,
          formatDuration(now - t.startedAt),
          progressWords(t) || null,
        ].filter(Boolean);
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
            <span className={`agent-title ${t.kind === 'shell' ? 'mono' : ''}`}>{t.description}</span>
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

type SidePanel = 'changes' | 'files' | 'device';
/** The side panel each chat has open, while the app runs. */
const openSide = new Map<number, SidePanel>();

const NO_CHATS: ReadonlyMap<number, Chat> = new Map();

export function ChatPane({
  chatId,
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
  onChanged,
  onOpenNote,
  onOpenHandoff,
  onOpenChat,
  huddle = null,
  onOpenHuddle,
  onHuddleEnded,
  onOpenPage,
  onError,
  tasks,
  onOpenTasks,
  onOpenUsage,
  allChats = [],
  chatsById = NO_CHATS,
  currentFolderName = null,
}: Props) {
  const { snap, replaceChat, loadMore, failed, retry: loadAgain } = useChat(chatId, onError, focusMessageId ?? null);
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
  const [models, setModels] = useState<ModelOption[]>([]);
  // One side panel at a time: git changes, this chat's files, or the embedded Android device.
  // Each chat's own stays open while I look at another chat.
  const [side, setSide] = useState<SidePanel | null>(() => openSide.get(chatId) ?? null);
  useEffect(() => {
    if (side) openSide.set(chatId, side);
    else openSide.delete(chatId);
  }, [chatId, side]);
  const [fileFocus, setFileFocus] = useState<{ path: string; n: number } | null>(null);
  // The side panel's share of the width: Files starts at half (previews need room), Changes and Device a bit less.
  const splitRef = useRef<HTMLDivElement>(null);
  const [filesShare, setFilesShare] = useSideShare('files', 0.5);
  const [changesShare, setChangesShare] = useSideShare('changes', 0.4);
  const [deviceShare, setDeviceShare] = useSideShare('device', 0.36);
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
          `More for ${fileName(file)}`,
          fileMenuItems({
            chatId,
            name: fileName(file),
            where: async () => (await unwrap(api.chats.openPath({ chatId, path: file }))).chatFile ?? file,
            onView: openFile,
            fullPath: file,
            onError,
            testId: 'step-file-menu',
          }),
        ),
    }),
    [chatId, openFile, openFileMenu, onError, report],
  );
  const openLinkMenu = useCallback(
    (e: React.MouseEvent, href: string, place: LinkPlace) => {
      const at = menuPoint(e);
      // Main looks at what it points to first: a folder has its own two items.
      void unwrap(api.links.open({ chatId, target: href, from: place.from, how: 'look' }))
        .then((r) => {
          const name = fileName(r.path);
          const items =
            r.kind === 'folder'
              ? folderMenuItems(r.path, () => openMessageLink(encodeURIComponent(r.path), place), onError)
              : fileMenuItems({
                  chatId,
                  name,
                  where: () => Promise.resolve(r.path),
                  onView: () => openMessageLink(href, place),
                  onError,
                  testId: 'link-file-menu',
                });
          openMenuAt(at.x, at.y, `More for ${name}`, items, at.from);
        })
        .catch(report);
    },
    [chatId, openMenuAt, openMessageLink, onError, report],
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
  const rewind = useCallback(
    async (messageId: number) => {
      try {
        const preview = await unwrap(api.chats.rewind({ chatId, messageId, dryRun: true }));
        if (!preview.canRewind) {
          onError(preview.error ?? "There's nothing to rewind for that message.");
          return;
        }
        if (
          !(await confirmDialog({
            title: 'Restore files to before that message?',
            body: `${preview.filesChanged.length === 1 ? '1 file goes' : `${preview.filesChanged.length} files go`} back to how they were: ${preview.insertions} lines added and ${preview.deletions} removed since then are undone. The chat itself stays as it is.`,
            lists: [{ label: 'Files', items: preview.filesChanged }],
            confirm: 'Restore files',
            danger: true,
          }))
        )
          return;
        await unwrap(api.chats.rewind({ chatId, messageId, dryRun: false }));
      } catch (e) {
        report(e);
      }
    },
    [chatId, onError, report],
  );
  const editMessage = useCallback(
    (messageId: number, text: string) =>
      unwrap(api.chats.editResend({ chatId, messageId, text })).then(
        () => true,
        (e: unknown) => {
          report(e);
          return false;
        },
      ),
    [chatId, report],
  );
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
    if (!chat) return;
    unwrap(api.providers.models({ provider: chat.provider }))
      .then(setModels)
      .catch(() => setModels([]));
  }, [chat?.provider, snap?.session.model]); // eslint-disable-line react-hooks/exhaustive-deps

  // That AI's plan limits, beside the context ring: asked when the chat opens (working or not) and
  // again after each answer.
  const [limits, setLimits] = useState<PlanUsage | null>(null);
  const haveLimits = useRef(false);
  haveLimits.current = limits !== null;
  // Another AI or account: its own reading, not the last chat's while it's asked.
  const limitsFor = `${chat?.provider}:${chat?.claudeAccount ?? ''}`;
  useEffect(() => setLimits(null), [limitsFor]);
  useEffect(() => {
    if (!chat || (snap?.busy && haveLimits.current)) return;
    let live = true;
    unwrap(api.providers.limits({ provider: chat.provider, accountId: chat.claudeAccount ?? null }))
      .then((l) => live && setLimits(l))
      .catch(() => live && setLimits(null));
    return () => {
      live = false;
    };
  }, [chat?.provider, chat?.claudeAccount, snap?.busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const [exported, setExported] = useState<string | null>(null);
  useEffect(() => {
    if (!exported) return;
    const t = setTimeout(() => setExported(null), 8000);
    return () => clearTimeout(t);
  }, [exported]);
  const [diff, setDiff] = useState<DiffStat | null>(null);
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
      .then((d) => same() && setDiff(d))
      .catch(() => same() && setDiff(null));
  }, [chatId, busy, changesOpen]);
  const focused = useRef<number | null>(null);

  // Following the chat (Discord-style): stays at the bottom while you're near the bottom, keeps your
  // reading position once you scroll up a decent amount, and shows a "New messages" pill on replies.
  const scroll = useSmartScroll();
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
        if (entries.some((e) => e.isIntersecting) && !scroll.followingRef.current) showEarlier();
      },
      { root, rootMargin: '600px 0px 0px 0px' },
    );
    io.observe(target);
    return () => io.disconnect();
  }, [shown, snap?.items.length, snap?.hasEarlier, showEarlier]); // eslint-disable-line react-hooks/exhaustive-deps
  const prevSeen = useRef<{ items: number; draft: string; pending: number } | null>(null);

  useEffect(() => {
    if (!snap) return;
    if (focusMessageId && focused.current !== focusMessageId) {
      const el = document.querySelector(`[data-mid="${focusMessageId}"]`);
      if (el) {
        focused.current = focusMessageId;
        // Opened at a message (from Search): reading there, not following.
        scroll.follow(false);
        el.scrollIntoView({ block: 'center' });
        el.classList.add('focus');
        setTimeout(() => el.classList.remove('focus'), 2500);
        prevSeen.current = { items: snap.items.length, draft: snap.draft, pending: snap.pending.length };
        return;
      }
    }
    const prev = prevSeen.current;
    prevSeen.current = { items: snap.items.length, draft: snap.draft, pending: snap.pending.length };
    if (focused.current !== null && focused.current === focusMessageId) return;
    if (prev && !scroll.followingRef.current) {
      const grew =
        snap.items.length > prev.items ||
        (Boolean(snap.draft) && snap.draft !== prev.draft) ||
        snap.pending.length > prev.pending;
      if (grew) scroll.markNew();
      return;
    }
    scroll.syncScroll();
  }, [snap?.items.length, snap?.draft, snap?.pending.length, focusMessageId]); // eslint-disable-line react-hooks/exhaustive-deps

  const { loaded: profilesLoaded, profiles, profileById } = useProfilesStore();
  const rec = useRedactor();

  const chatProvider = chat?.provider ?? 'claude';
  const chatClaudeAccount = chat?.claudeAccount ?? null;
  const chatProfile =
    chat && chat.provider === 'api' && chat.profileId ? (profileById.get(chat.profileId) ?? null) : null;
  const providerName = chatProfile ? chatProfile.name : PROVIDER_NAMES[chatProvider];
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
    () => (isRemote || !chat ? [] : answerers.filter((a) => !isAnswering(a, chat, answerers))),
    [answerers, chat],
  );
  const hasMessages = (snap?.items.length ?? 0) > 0;
  const switchTo = useCallback(
    async (to: Answerer) => {
      try {
        if (hasMessages) {
          const cost = await unwrap(api.chats.switchCost({ chatId, provider: to.provider }));
          if (!(await confirmDialog({ ...switchQuestion(to.name, cost), confirm: `Switch to ${to.name}` }))) return;
        }
        const { key: _key, name: _name, ...target } = to;
        const c = await unwrap(api.chats.switchTo({ chatId, ...target }));
        replaceChat(c);
        onChanged(c);
      } catch (e) {
        report(e);
      }
    },
    [chatId, hasMessages, onChanged, replaceChat, report],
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
      toLatest();
      try {
        const r = await unwrap(
          api.chats.send({ chatId, text, attachmentIds: attachmentIds.length ? attachmentIds : undefined }),
        );
        if (r.card) setCards((cur) => [...cur.slice(-4), r.card!]);
        // A prefix sent it to another chat: go there.
        else if (r.chatId !== chatId) onOpenChat(r.projectId, r.chatId);
        return true;
      } catch (e) {
        report(e);
        return false;
      }
    },
    [chatClaudeAccount, chatId, chatProvider, onOpenChat, onOpenUsage, report, toLatest],
  );

  /** Stops the running turn and sends at once. */
  const sendNow = useCallback(
    async (text: string, attachmentIds: number[] = []) => {
      toLatest();
      try {
        const r = await unwrap(
          api.chats.sendNow({ chatId, text, attachmentIds: attachmentIds.length ? attachmentIds : undefined }),
        );
        if (r.card) setCards((cur) => [...cur.slice(-4), r.card!]);
        else if (r.chatId !== chatId) onOpenChat(r.projectId, r.chatId);
        return true;
      } catch (e) {
        report(e);
        return false;
      }
    },
    [chatId, onOpenChat, report, toLatest],
  );

  const interrupt = useCallback(() => void unwrap(api.chats.interrupt({ chatId })).catch(report), [chatId, report]);
  const itemsNow = useRef(snap?.items);
  itemsNow.current = snap?.items;
  /** What I wrote last here myself: not another chat's message, not a huddle's prompt. */
  const lastSent = useCallback(() => {
    const mine = itemsNow.current?.findLast(
      (i) => i.type === 'message' && i.author === 'affluent' && !huddlePromptOf(i) && !relayedMessages(i.text),
    );
    return mine?.type === 'message' ? mine.text : null;
  }, []);

  const modes = useMemo(
    () =>
      claude
        ? MODES
        : chatProvider === 'gemini' || chatProvider === 'codex'
          ? MODES.filter((m) => m.value === 'default' || m.value === 'auto')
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

  const controls = useMemo(
    () => (
      <>
        {chatProvider === 'api' ? (
          profiles.length > 0 && (
            <label className="control chat-profile-picker" title="Switch model profile for this chat">
              {chatProfile && <ProfileGlyph icon={chatProfile.icon} color={chatProfile.color} size={13} />}
              <select
                aria-label="Model profile"
                value={chatProfileId ?? ''}
                onChange={(e) => {
                  const v = e.target.value;
                  const other = others.find((o) => `to:${o.key}` === v);
                  if (other) void switchTo(other);
                  else if (v) void switchProfile(v);
                }}
                data-testid="chat-profile-select"
              >
                {!chatProfile && <option value="">Choose a profile...</option>}
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.model})
                  </option>
                ))}
                {others.length > 0 && (
                  <optgroup label="Switch to another AI">
                    {others.map((o) => (
                      <option key={o.key} value={`to:${o.key}`}>
                        {o.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
          )
        ) : (
          <ModelPicker
            providerName={providerName}
            models={models}
            chosen={chatModel}
            sessionModel={sessionModel}
            effort={chatEffort}
            efforts={efforts}
            ultra={ultra}
            // Ultra goes along to a model that has it too.
            onModel={(v) =>
              void setOptions({
                model: v,
                ...(ultra?.on && models.find((m) => m.value === v)?.ultra ? { ultra: true } : {}),
              })
            }
            onEffort={(level) => void setOptions({ effort: level })}
            onUltra={(on) => void setOptions({ ultra: on })}
            others={others}
            onSwitch={(to) => void switchTo(to)}
          />
        )}
        {chatProvider === 'api' && <WorkspaceAccessButton chatId={chatId} profileId={chatProfileId} onError={report} />}
        {modes.length > 0 && (
          <label className="control" title="Permissions: what the model may do without asking">
            <select
              aria-label="Permissions"
              value={chatPermissionMode}
              onChange={(e) => void setOptions({ permissionMode: e.target.value as ChatPermissionMode })}
              data-testid="mode-select"
            >
              {modes.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </>
    ),
    [
      chatEffort,
      chatId,
      chatModel,
      chatPermissionMode,
      chatProfile,
      chatProfileId,
      chatProvider,
      efforts,
      models,
      modes,
      others,
      profiles,
      providerName,
      report,
      sessionModel,
      setOptions,
      switchProfile,
      switchTo,
      ultra,
    ],
  );

  const openChatUsage = useMemo(
    () => (chatProvider === 'claude' && onOpenUsage ? () => onOpenUsage(chatClaudeAccount) : undefined),
    [chatClaudeAccount, chatProvider, onOpenUsage],
  );
  const snapUsage = snap?.usage;
  const snapCredential = snap?.session.credential ?? null;
  const meter = useMemo(
    () =>
      snapUsage ? (
        <ContextRing
          provider={chatProvider}
          usage={snapUsage}
          credential={snapCredential}
          limits={limits}
          onOpenUsage={openChatUsage}
        />
      ) : null,
    [chatProvider, limits, openChatUsage, snapCredential, snapUsage],
  );

  if (!snap || !chat)
    return (
      <section className="chat" data-testid="chat-pane">
        {failed && <LoadFailed what="this chat" onRetry={loadAgain} />}
      </section>
    );
  // Claude, Gemini and Codex change files; the others (Ollama, Claude through the API) only answer.
  const readOnly = !(EDITOR_PROVIDERS as readonly string[]).includes(chat.provider);
  const cwd = chat.worktreePath ?? project.path;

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
  const showAll = focusMessageId !== undefined && focusMessageId !== null;

  return (
    <section className="chat" data-testid="chat-pane">
      {topSlot &&
        createPortal(
          <header className="chat-header">
            <span className="chat-crumb" title={rec.path(project.path)}>
              {rec.name(project.name)}
            </span>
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
            </div>
            {roomMates.length > 1 && (
              <span className="room-faces chat-room-faces" role="group" aria-label="This work on other models">
                {roomMates.map((c) => {
                  const profile = c.provider === 'api' && c.profileId ? (profileById.get(c.profileId) ?? null) : null;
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
              {/* The sign-in, only when it isn't the usual one (an API key, the stand-in provider). */}
              {!['Claude plan (/login)', 'Not started'].includes(credentialLabel(snap.session.credential)) && (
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
                <span className="badge" title={`Worktree: ${rec.path(chat.worktreePath)}`}>
                  <Icon name="branch" size={12} />
                  <span className="mono">{rec.name(chat.branch)}</span>
                </span>
              )}
            </div>
            <div className="chat-actions chat-who-block">
              {/* Who I'm talking to, beside the title: profile name/color for API chats, else provider. */}
              <span
                className="chat-who"
                title={`${providerName}${(chatProfile?.model ?? chat.model ?? snap.session.model) ? `, ${chatProfile?.model ?? chat.model ?? snap.session.model}` : ''}. ${credentialLabel(snap.session.credential)}.`}
                data-testid="chat-who"
              >
                {chatProfile ? (
                  <>
                    <ProfileGlyph icon={chatProfile.icon} color={chatProfile.color} size={15} />
                    <span style={{ color: chatProfile.color }}>{chatProfile.name}</span>
                    <span className="chat-who-sub">({chatProfile.model})</span>
                  </>
                ) : (
                  <>
                    <ModelIcon provider={chat.provider} account={chat.claudeAccount} size={15} />
                    {providerName}
                    <span className="chat-who-sub">
                      (
                      {chat.provider === 'claude'
                        ? (accountName(accounts, chat.claudeAccount) ?? MODEL_MAKERS.claude)
                        : MODEL_MAKERS[chat.provider]}
                      )
                    </span>
                  </>
                )}
              </span>
              <button
                type="button"
                className={`ghost icon-only star-toggle ${chat.starred ? 'is-starred' : ''}`}
                aria-pressed={chat.starred}
                aria-label={chat.starred ? 'Starred: remove from Favorites' : 'Star: add to Favorites'}
                title={
                  chat.starred ? 'Starred. Click to remove it from Favorites' : 'Star this chat to keep it in Favorites'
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
            </div>
          </header>,
          topSlot,
        )}
      {/* The chat's own buttons go to the right of the bar, so the ask box keeps the middle. */}
      {actionsSlot &&
        createPortal(
          <div className="chat-actions">
            <button
              type="button"
              className="ghost small"
              onClick={() => void unwrap(api.chatFiles.reveal({ chatId })).catch(report)}
              title="Open this chat's folder in Explorer: its transcript, your notes, attachments and what the model made"
              aria-label="Open folder"
              data-testid="open-chat-folder"
            >
              <Icon name="folder" size={14} />
              <span className="btn-label">Open folder</span>
            </button>
            <Menu
              label="More for this chat"
              testId="chat-more"
              items={[
                {
                  id: 'ask',
                  label: showAsk ? 'Close the second opinion' : 'Second opinion',
                  icon: 'opinion',
                  testId: 'toggle-ask',
                  run: () => togglePanel('ask'),
                },
                {
                  id: 'research',
                  label: panel === 'research' ? 'Close research' : 'Research in Claude',
                  icon: 'search',
                  testId: 'toggle-research',
                  run: () => togglePanel('research'),
                },
                {
                  id: 'working',
                  separatorBefore: true,
                  label: chat.worktreePath ? 'Open the worktree in Explorer' : 'Open the project in Explorer',
                  icon: 'folder',
                  testId: 'open-working-folder',
                  run: () => void unwrap(api.chats.openIn({ chatId, where: 'explorer' })).catch(report),
                },
                {
                  id: 'terminal',
                  label: 'Open a terminal here',
                  icon: 'terminal',
                  testId: 'open-terminal',
                  run: () => void unwrap(api.chats.openIn({ chatId, where: 'terminal' })).catch(report),
                },
                {
                  id: 'export',
                  label: 'Export as Markdown',
                  icon: 'exportIcon',
                  separatorBefore: true,
                  testId: 'export-chat',
                  run: () =>
                    void unwrap(api.data.exportChat({ chatId }))
                      .then((file) => setExported(file))
                      .catch(report),
                },
                {
                  id: 'archive',
                  label: 'Archive chat',
                  icon: 'archive',
                  testId: 'archive-chat',
                  run: () => onArchive(chat),
                },
                {
                  id: 'delete',
                  label: 'Delete chat',
                  icon: 'trash',
                  danger: true,
                  testId: 'delete-chat',
                  run: () => onDelete(chat),
                },
              ]}
            />
          </div>,
          actionsSlot,
        )}

      {exported && (
        <div className="header-note" role="status" data-testid="exported-note">
          <Icon name="check" size={14} />
          <span className="spacer">Saved this chat to {exported}</span>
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
      {viewing && <TextViewer path={viewing.path} text={viewing.text} onClose={() => setViewing(null)} />}
      <div
        ref={splitRef}
        className="chat-split"
        style={
          side
            ? ({
                '--side-w': `${(side === 'files' ? filesShare : side === 'device' ? deviceShare : changesShare) * 100}%`,
              } as CSSProperties)
            : undefined
        }
      >
        <div className="chat-main">
          <OpenLinkContext.Provider value={openMessageLink}>
            <LinkMenuContext.Provider value={openLinkMenu}>
              <SaveSnippetContext.Provider value={saveSnippet}>
                <StepFilesContext.Provider value={stepFiles}>
                  <div
                    className="transcript"
                    data-testid="transcript"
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
                        <span>This chat's model profile was removed. Pick another profile to keep chatting.</span>
                        {profiles.length > 0 && (
                          <select
                            aria-label="Choose a replacement profile"
                            value=""
                            onChange={(e) => {
                              if (e.target.value) void switchProfile(e.target.value);
                            }}
                          >
                            <option value="">Choose a profile...</option>
                            {profiles.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.model})
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    )}
                    {snap.items.length === 0 && !snap.draft && (
                      <div className="transcript-empty">
                        {chatProfile ? (
                          <ProfileChip profile={chatProfile} />
                        ) : (
                          <ModelTag
                            provider={chat.provider}
                            account={chat.claudeAccount}
                            model={chat.model ?? snap.session.model}
                          />
                        )}
                        {chat.worktreePath ? (
                          <p>
                            Works in <span className="mono">{rec.path(cwd)}</span>
                          </p>
                        ) : (
                          <NewChatSetup
                            chat={chat}
                            cwd={cwd}
                            onChanged={(c) => {
                              replaceChat(c);
                              onChanged(c);
                            }}
                            onOpenChat={onOpenChat}
                            onError={onError}
                          />
                        )}
                      </div>
                    )}
                    <SettledTranscript
                      items={snap.items}
                      busy={snap.busy}
                      hasDraft={Boolean(snap.draft)}
                      hasEarlier={Boolean(snap.hasEarlier)}
                      paused={Boolean(chat.pausedAt)}
                      claude={claude}
                      providerName={providerName}
                      chatProfile={chatProfile}
                      retryInFooter={retryInFooter}
                      shown={shown}
                      showAll={showAll}
                      earlierRef={earlierRef}
                      onShowEarlier={showEarlier}
                      onRetry={retry}
                      onEditMessage={editMessage}
                      onRewindMessage={rewind}
                      onOpenFile={openFile}
                      onChangeRoute={changeRoute}
                      onReviewOpinion={openReviewOpinion}
                    />
                    <StreamingDraft text={snap.draft} />
                    {snap.pending.map((p) => (
                      <PermissionCard
                        key={p.requestId}
                        request={p}
                        providerName={providerName}
                        cwd={cwd}
                        onAnswer={(a) =>
                          void unwrap(api.chats.answerPermission({ chatId, requestId: p.requestId, ...a })).catch(
                            report,
                          )
                        }
                      />
                    ))}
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
                        <span>Paused. {providerName} won't answer until you resume. What you write here is kept.</span>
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
                    {canRetry && !retryInFooter && (
                      <div className="retry-row">
                        <RetryButton providerName={providerName} onRetry={retry} />
                      </div>
                    )}
                    {snap.busy && snap.pending.length === 0 && !snap.draft && (
                      <div className="working" data-testid="working">
                        {chatProfile ? (
                          <span
                            className="model-dot pulse"
                            style={{ background: chatProfile.color }}
                            aria-hidden="true"
                          />
                        ) : (
                          <ModelDot provider={chat.provider} account={chat.claudeAccount} pulse />
                        )}
                        {providerName} is working
                      </div>
                    )}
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

          <QueueList
            chatId={chatId}
            queue={snap.queue}
            busy={snap.busy}
            providerName={providerName}
            onOpenFile={openFile}
            onError={onError}
          />

          {huddle && (
            <div className="huddle-ending-chat">
              <HuddleEnding
                id={huddle.id}
                mode={huddle.mode}
                status={huddle.status}
                words={`The huddle on "${rec.name(huddle.topic.trim().split(/\r?\n/)[0]!.slice(0, 80))}" waits for you.`}
                hint="End it, or open it and keep talking."
                onOpen={onOpenHuddle && (() => onOpenHuddle(huddle))}
                onEnded={onHuddleEnded}
                onError={(e) => onError(e instanceof Error ? e.message : String(e))}
              />
            </div>
          )}

          <TeamStrip
            chatId={chatId}
            chats={chatsById}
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

          <Composer
            chatId={chatId}
            cwd={cwd}
            fill={fill}
            busy={snap.busy}
            paused={Boolean(chat.pausedAt)}
            started={snap.items.length > 0}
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
            share={side === 'files' ? filesShare : side === 'device' ? deviceShare : changesShare}
            fallback={side === 'files' ? 0.5 : side === 'device' ? 0.36 : 0.4}
            label={side === 'files' ? 'Files' : side === 'device' ? 'Device' : 'Changes'}
            container={splitRef}
            onShare={side === 'files' ? setFilesShare : side === 'device' ? setDeviceShare : setChangesShare}
          />
        )}
        {side === 'changes' && (
          <ChangesPane
            chat={chat}
            refreshKey={panelKey}
            busy={snap.busy}
            onAskChat={(text) => void send(text)}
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
          <button
            type="button"
            className={`rail-btn ${side === 'changes' ? 'active' : ''}`}
            onClick={() => setSide(side === 'changes' ? null : 'changes')}
            aria-pressed={side === 'changes'}
            title={
              diff && (diff.added || diff.removed)
                ? `Changes: ${diff.files} file${diff.files === 1 ? '' : 's'} changed, ${diff.added} lines added, ${diff.removed} removed${chat.worktreePath ? ` since ${chat.baseBranch ?? 'its base'}` : ', not committed yet'}`
                : 'Changes: changed files, diffs, commit and merge'
            }
            aria-label="Changes"
            data-testid="toggle-changes"
          >
            <Icon name="panel" size={17} />
            {diff && (diff.added > 0 || diff.removed > 0) && (
              <span className="diffstat rail-diffstat" data-testid="chat-diffstat">
                <span className="added">+{diff.added}</span>
                <span className="removed">−{diff.removed}</span>
              </span>
            )}
          </button>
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
          </button>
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
            </button>
          )}
        </nav>
      </div>
    </section>
  );
}

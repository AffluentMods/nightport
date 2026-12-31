import { BulkChats } from './BulkChats';
import { isRemote } from '../remote/bridge';
import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Select } from './Select';
import type { Crew } from '../../electron/shared/profiles';
import type { Chat, Project, ProjectFolder, ProviderId, Schedule, HuddleSummary } from '../../electron/shared/types';
import { FOLDER_COLORS } from '../../electron/shared/types';
import { checkTrio, type TrioAccount } from '../../electron/chat/trio';
import { useKeybindings } from '../keybindings';
import { Icon, MODEL_NAMES, ModelIcon, type IconName } from './Icon';
import { ProfileGlyph } from './ProfileGlyph';
import { agentLabel, plainNames, rowName } from '../agentLabel';
import { useProfilesStore } from '../public-ui/profilesStore';
import { Menu, type MenuItem } from './Menu';
import { isMenuKey, useContextMenu } from './ContextMenu';
import { initial, useProfile } from '../profile';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { groupRooms } from '../rooms';
import { filterSidebar } from '../sidebar-filter';
import { formatSnoozeUntil, isChatSnoozed, matchesInboxFilter, type InboxFilter } from '../inbox';
import { menuLabelForProject } from '../gameStudio/model';
import type { StudioStatus } from '../gameStudio/types';
import { useTeams } from '../teams';
import {
  byActivity,
  filterProjectRows,
  movedBefore,
  projectRows,
  rowsOfHuddle,
  type ProjectRow,
} from '../project-rows';
import {
  openProjectRow,
  OPEN_PROJECTS_KEY,
  useProjectNames,
  setProjectName,
  useKeptIds,
  useSidebarView,
} from '../sidebar-view';
import './project-rows.css';

/** Drag payloads: a project or a folder, by id. */
/** A chat being dragged onto one of my folders, or back to the list. */
const CHAT_DRAG = 'application/x-nightport-chat';
/** One of my folders being dragged to a new place in the list. */
const FOLDER_DRAG = 'application/x-nightport-folder';
/** A project's row being dragged to a new place among the projects. */
const PROJECT_DRAG = 'application/x-nightport-project';

/** Where a drop lands on a row: just above it, just below it, or into it (a folder). */
type Where = 'before' | 'after' | 'into';

/** Above or below a row, by which half of it the pointer is over. */
const half = (e: DragEvent): Where => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return e.clientY < r.top + r.height / 2 ? 'before' : 'after';
};

export type SidebarPage =
  | 'home'
  | 'orchestrator'
  | 'artwork'
  | 'create'
  | 'needs'
  | 'search'
  | 'notes'
  | 'handoffs'
  | 'tasks'
  | 'usage'
  | 'reminders'
  | 'skills'
  | 'city';

/** What a chat's right-click menu does. */
export type ChatAction =
  | 'rename'
  | 'star'
  | 'unstar'
  | 'reveal'
  | 'archive'
  | 'delete'
  | 'snooze1h'
  | 'snoozeTomorrow'
  | 'unsnooze'
  | 'sleep'
  | 'split';

/** A chat's markers: working, waiting for my OK, or finished while I was elsewhere (until I open it). */
export interface ChatActivity {
  busy: boolean;
  waiting: number;
  unseen?: boolean;
  /** Subagents and shell commands of this chat still running (they can outlive its turn). */
  background?: number;
}

/** How many background tasks, in words, for a tooltip. */
export const backgroundWords = (n: number) =>
  `${n} ${n === 1 ? 'subagent or command' : 'subagents or commands'} still running in the background`;

interface Props {
  /** A folder picked in Ctrl+K: it is shown and gets the focus, then onFolderJumped. */
  folderJump?: { id: number } | null;
  onFolderJumped?(): void;
  /** The sidebar's toolbar: the app, Ctrl+K, back and forward, the sidebar switch. */
  top: ReactNode;
  /** What the chats are doing, above my name (only while something is). */
  status: ReactNode;
  /** The plan's usage, under my name. */
  usage: ReactNode;
  projects: Project[];
  folders: ProjectFolder[];
  /** Every chat, by project. */
  chats: Record<number, Chat[]>;
  pinned: { starred: Chat[]; recent: Chat[] };
  selectedChatId: number | null;
  settingsOpen: boolean;
  /** Opens Get Started; the button shows only when it is given. */
  onOpenGetStarted?(): void;
  getStartedOpen?: boolean;
  onOpenHelp?(): void;
  helpOpen?: boolean;
  activity: Record<number, ChatActivity>;
  /** Apps shown at the top, in order, with their counts. `pressed` marks a panel that opens beside the page. */
  pages: { page: SidebarPage; count?: number; pressed?: boolean }[];
  current: string;
  /** Where New chat (Ctrl+N) works: the open chat's folder, or Chats. */
  newChatProject: Project | null;
  /** projectId null: in Chats. folderId: filed in that folder of mine. */
  onNewChat(
    projectId: number | null,
    worktree: boolean,
    /** null: whatever a new chat starts on (the first model profile, or Claude). */
    provider: ProviderId | null,
    claudeAccount?: string,
    title?: string,
    folderId?: number | null,
    /** Like another chat: its model profile, or its Codex account. */
    like?: { profileId?: string | null; codexAccount?: string | null },
  ): void;
  onOpenChat(chatId: number): void;
  onOpenPinned(chat: Chat): void;
  onOpenSettings(): void;
  onOpenPage(page: SidebarPage): void;
  onCreateFolder(name: string, withChat?: Chat): void;
  onRenameFolder(folder: ProjectFolder, name: string): void;
  /** A color I picked, or null for a new random one. */
  onColorFolder(folder: ProjectFolder, color: string | null): void;
  /** Add Trio: Gemini, Codex and Claude on each account, for the folder's repo. */
  onAddTrio(folder: ProjectFolder): void;
  /** New Hivemind: always available; opens folder + model picker (optionally targeting an existing folder). */
  onNewHivemind?(folder?: ProjectFolder): void;
  /** What else New starts, under its arrow: a team, a huddle, Compare, Broadcast. */
  newMenu?: MenuItem[];
  /** The same dialog on a team for this folder: one chat leads, the others build. */
  onNewTeam?(folder: ProjectFolder, projectId?: number): void;
  /** Add a saved crew of model profiles in order to this folder. */
  onAddCrew?(folder: ProjectFolder, crew: Crew): void;
  /** Opens the folder's huddle room (start one, or watch the one going). */
  onHuddle(folder: ProjectFolder): void;
  /** My Claude accounts: whether Add Trio has anything to add to a folder. */
  claudeAccounts?: TrioAccount[];
  /** Huddles this session: rows under their folders, after its chats. */
  huddles?: HuddleSummary[];
  selectedHuddleId?: number | null;
  onOpenHuddle?(h: HuddleSummary): void;
  /** Removes a huddle from the list (a running one is stopped first). */
  onDeleteHuddle?(h: HuddleSummary): void;
  /** A huddle on one chat: it takes part as itself, fresh chats on the other models join it. */
  onHuddleChat?(chat: Chat): void;
  /** Turns what a chat worked out into a card (a rule or a decision) in my notes. */
  onDistillChat?(chat: Chat): void;
  onDeleteFolder(folder: ProjectFolder): void;
  onToggleFolder(folder: ProjectFolder): void;
  /** Files a chat in a folder of mine, or (null) takes it out. Where it works doesn't change. */
  onMoveProjectChat?(chat: Chat, projectId: number): void;
  onMoveChat(chat: Chat, folderId: number | null): void;
  /** My schedules, by their chat. */
  schedules?: Map<number, Schedule>;
  /** New schedule, in a folder (its chats tell the repo) or none. */
  onNewSchedule?(folder: ProjectFolder | null, inside: Chat[]): void;
  /** Puts a chat in one of my folders just before another chat there (null: last). */
  onPlaceChat(chat: Chat, folderId: number, beforeId: number | null): void;
  /** Moves one of my folders just before another (null: last). */
  onMoveFolder(id: number, beforeId: number | null): void;
  /** Something done to a chat from its right-click menu. */
  onChatAction(chat: Chat, action: ChatAction, title?: string): void;
  onOpenArchived(): void;
  /** Project mode: the sidebar shows one project (null: every project, as before). */
  scope?: SidebarScope | null;
  onLeaveScope?(): void;
  /** A folder's Focus, and a project's row: project mode on it, at its crew. */
  onFocusProject?(projectId: number): void;
  /** Pins a project to the top, here and on the phone. */
  onPinProject?(project: Project, pinned: boolean): void;
  /** Which chat leads a project (null: none I picked). */
  onSetLead?(projectId: number, chatId: number | null): void;
  onOpenCrew?(): void;
  onOpenShip?(): void;
  onOpenChecks?(): void;
  studioStatuses?: Record<number, StudioStatus>;
  onOpenGameStudio?(projectId: number): void;
}

/** What the rows share: the right-click menu, and which chat's name is being typed. */
/** The project the sidebar is scoped to, and what it shows for it. */
export interface SidebarScope {
  project: Project;
  /** Its workspace profile's name (Mobile app, Game / Steam, ...), when it has one. */
  profileTitle: string | null;
  /** Ship / Store: only for a Mobile app or Game / Steam project. */
  ship: boolean;
  /** Its game checks, for a project that is a game: how many found problems. */
  checks: { failed: number } | null;
  studioStatus?: StudioStatus | null;
}

/** The project most of these chats are in, or null when there are none. */
export function mainProjectOf(chats: readonly Chat[]): number | null {
  const n = new Map<number, number>();
  for (const c of chats) n.set(c.projectId, (n.get(c.projectId) ?? 0) + 1);
  let best: number | null = null;
  let most = 0;
  for (const [id, count] of n)
    if (count > most) {
      best = id;
      most = count;
    }
  return best;
}

interface RowTools {
  picked: ReadonlySet<number>;
  leadByProject: ReadonlyMap<number, number>;
  openMenu(e: React.MouseEvent | React.KeyboardEvent, label: string, items: MenuItem[]): void;
  chatMenu(chat: Chat): MenuItem[];
  renamingChat: number | null;
  renamed(chat: Chat, title: string | null): void;
  /** The schedule a chat is, if it is one: drawn with a clock, smaller, with its next run. */
  scheduleOf(chatId: number): Schedule | undefined;
}

/** When a schedule runs next, short: "Today 9:00", "Fri", "Jan 1"; or paused. */
function nextWords(s: Schedule): string {
  if (!s.enabled) return 'paused';
  const d = new Date(s.nextRunAt);
  const now = new Date();
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (days <= 0) return time;
  if (days < 7) return d.toLocaleDateString('en-US', { weekday: 'short' });
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** The two ways to list the work, as the switch over the list names them. */
const LIST_VIEWS = [
  { id: 'projects', label: 'Projects', title: 'One row for each project, opened through the chat that leads it' },
  { id: 'folders', label: 'Folders', title: 'Your own folders, with every chat in them' },
] as const;

const PAGE_INFO: Record<SidebarPage, { icon: IconName; label: string; title: string; testId: string }> = {
  home: {
    icon: 'home',
    label: 'Home',
    title: 'Your waterfront: every project and chat, and what needs you',
    testId: 'home-button',
  },
  orchestrator: {
    icon: 'gauge',
    label: 'Usage limits',
    title: "Your plans' usage, and the limits you set for each project and chat",
    testId: 'orchestrator-button',
  },
  artwork: {
    icon: 'image',
    label: 'Assets',
    title: 'Assets: what your projects have, your packs, and making new ones',
    testId: 'artwork-vault-button',
  },
  create: {
    icon: 'sparkle',
    label: 'Make',
    title: 'Tripo3D, Meshy and ElevenLabs with spend caps and approval dialogs',
    testId: 'create-studio-button',
  },
  needs: {
    icon: 'eye',
    label: 'Needs you',
    title: 'Everything waiting on you: tools asking for a go-ahead, and work the chats handed in for review',
    testId: 'needs-you-button',
  },
  search: {
    icon: 'search',
    label: 'Search',
    title: 'Search every chat and note',
    testId: 'search-button',
  },
  notes: {
    icon: 'notes',
    label: 'Notes',
    title: 'Notes the models may read, and the ones waiting for your OK',
    testId: 'notes-button',
  },
  handoffs: {
    icon: 'handoff',
    label: 'Handoffs',
    title: 'Work a model proposed moving up a tier, waiting for you to send it or reject it',
    testId: 'handoffs-button',
  },
  tasks: {
    icon: 'activity',
    label: 'Tasks',
    title: "What's running in every chat, and what finished today",
    testId: 'tasks-button',
  },
  usage: {
    icon: 'gauge',
    label: 'Usage',
    title: 'Tokens, cost and plan limits for every model',
    testId: 'usage-button',
  },
  reminders: {
    icon: 'clock',
    label: 'Schedules',
    title: 'What goes into a chat later: schedules that repeat and reminders that go once, and any waiting for your OK',
    testId: 'reminders-button',
  },
  skills: { icon: 'book', label: 'Skills', title: 'Skills your chats can use', testId: 'skills-button' },
  city: {
    icon: 'city',
    label: 'Brain',
    title:
      "Nightport's neural core: every project, chat and doc, how they connect, what's working now, and an assistant to ask",
    testId: 'city-button',
  },
};

/** Said in a menu while recording mode is on: a rename box would show the real name. */
const RENAME_LOCKED = 'Turn off recording mode to rename';
const PINNED_FOLDERS_KEY = 'nightport:pinned-folders';

/** A name being typed in place (a new or renamed folder). Enter or leaving the box saves; Esc cancels. */
function NameInput({
  initial,
  label,
  max = 80,
  onDone,
}: {
  initial: string;
  label: string;
  max?: number;
  onDone(name: string | null): void;
}) {
  const [value, setValue] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    // Left as it was: nothing to save.
    onDone(name && name.trim() && name !== initial ? name.trim().slice(0, max) : null);
  };
  return (
    <input
      ref={input}
      className="text-input name-input"
      aria-label={label}
      value={value}
      maxLength={max}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(value);
        else if (e.key === 'Escape') finish(null);
        e.stopPropagation();
      }}
      onBlur={() => finish(value)}
      data-testid="folder-name-input"
    />
  );
}

function ChatRow({
  chat,
  selected,
  activity,
  note,
  onOpen,
  rows,
  slot,
  words,
  label,
  tag,
}: {
  chat: Chat;
  selected: boolean;
  activity?: ChatActivity;
  /** A quiet word after its name: "Lead", or the folder of mine it is in. */
  tag?: string;

  /** Say what it's doing in a word too ("Working", "Needs you", "Idle"), as project mode's agent list does. */
  words?: boolean;
  /** Shown instead of the title: project mode names an agent by role and model ("Builder · Claude"). */
  label?: string;
  /** A second, quieter line of context (the project, in Favorites and Recents). */
  note?: string;
  onOpen(): void;
  rows: RowTools;
  /** Drops above or below this chat (in a folder: my order). */
  slot?: { at: Where | null; props: ReturnType<typeof useSlot>['props'] };
}) {
  const { profileById } = useProfilesStore();
  const r = useRedactor();
  if (rows.renamingChat === chat.id && note === undefined && !r.on)
    return <NameInput initial={chat.title} label="Chat name" max={200} onDone={(t) => rows.renamed(chat, t)} />;
  const chatProfile = chat.provider === 'api' && chat.profileId ? (profileById.get(chat.profileId) ?? null) : null;
  const providerLabel = chatProfile ? chatProfile.name : MODEL_NAMES[chat.provider];
  const menu = (e: React.MouseEvent | React.KeyboardEvent) =>
    rows.openMenu(e, `Chat ${r.name(chat.title)}`, rows.chatMenu(chat));
  const schedule = rows.scheduleOf(chat.id);
  return (
    <div
      className={`row chat-line ${rows.picked.has(chat.id) ? 'batch-picked' : ''} ${selected ? 'selected' : ''} ${slot?.at ? `drop-${slot.at}` : ''} ${schedule ? 'schedule-line' : ''}`}
      draggable
      onDragStart={(e) => lift(e, CHAT_DRAG, chat.id)}
      {...slot?.props}
    >
      {rows.picked.size > 0 && (
        <button
          type="button"
          className="batch-tick"
          data-testid={note === undefined ? `pick-chat-${chat.id}` : undefined}
          aria-label={`Select ${r.name(chat.title)} for editing`}
          aria-pressed={rows.picked.has(chat.id)}
          title={rows.picked.has(chat.id) ? 'Remove from selection' : 'Add to selection'}
        >
          <span>{rows.picked.has(chat.id) && <Icon name="check" size={14} />}</span>
        </button>
      )}
      <button
        type="button"
        className={`row-main chat-row ${selected ? 'selected' : ''}`}
        data-batch-chat={chat.id}
        aria-pressed={rows.picked.size ? rows.picked.has(chat.id) : undefined}
        aria-current={selected ? 'page' : undefined}
        aria-haspopup="menu"
        onContextMenu={menu}
        onKeyDown={(e) => {
          if (isMenuKey(e)) menu(e);
        }}
        title={`${r.name(chat.title)}\n${providerLabel} chat${chat.branch ? ` on branch ${r.name(chat.branch)}` : ''}${note ? `\nWorks in ${r.name(note)}` : ''}\nCtrl-click to select chats. Shift-click for a range. Right-click for more.`}
        onClick={onOpen}
        data-testid={note === undefined ? `chat-${chat.id}` : undefined}
      >
        {schedule ? (
          <span className="schedule-icon" title={`Schedule, by ${providerLabel}`}>
            <Icon name="clock" size={13} />
          </span>
        ) : chatProfile ? (
          <ProfileGlyph icon={chatProfile.icon} color={chatProfile.color} size={14} />
        ) : (
          <ModelIcon provider={chat.provider} account={chat.claudeAccount} size={14} />
        )}
        <span className="label">{label ? r.name(label) : r.name(chat.title)}</span>
        {tag && <span className="row-tag">{tag}</span>}
        {schedule && (
          <span
            className={`schedule-next ${schedule.enabled ? '' : 'paused'}`}
            title={`Next run: ${new Date(schedule.nextRunAt).toLocaleString()}`}
          >
            {nextWords(schedule)}
          </span>
        )}
        {note && <span className="row-note">{r.name(note)}</span>}
        <span className="visually-hidden">, {providerLabel}</span>
        {chat.worktreePath && (
          <span title={`Worktree on branch ${r.name(chat.branch)}`}>
            <Icon name="branch" size={13} />
            <span className="visually-hidden">, worktree</span>
          </span>
        )}
        {words ? (
          <span
            className={`agent-state ${activity?.waiting ? 'is-waiting' : activity?.busy ? 'is-working' : 'is-idle'}`}
            aria-hidden="true"
          >
            {activity?.waiting ? 'Needs you' : activity?.busy ? 'Working' : 'Idle'}
          </span>
        ) : null}
        {activity?.waiting ? (
          <span
            className="dot waiting"
            title="Waiting for your OK"
            aria-label="Waiting for your OK"
            data-testid={note === undefined ? `waiting-${chat.id}` : undefined}
          />
        ) : activity?.busy ? (
          <span
            className="dot busy"
            title="Working"
            aria-label="Working"
            data-testid={note === undefined ? `busy-${chat.id}` : undefined}
          />
        ) : activity?.background ? (
          <span
            className="bg-running"
            title={backgroundWords(activity.background)}
            aria-label={backgroundWords(activity.background)}
            data-testid={note === undefined ? `background-${chat.id}` : undefined}
          >
            <span className="dot background" aria-hidden="true" />
            <span aria-hidden="true">{activity.background} running</span>
          </span>
        ) : activity?.unseen ? (
          <span
            className="dot unseen"
            title="Finished while you were elsewhere"
            aria-label="Finished, not opened yet"
            data-testid={note === undefined ? `unseen-${chat.id}` : undefined}
          />
        ) : null}
      </button>
      <span className="row-action">
        <Menu
          label={`More for ${r.name(chat.title)}`}
          items={rows.chatMenu(chat)}
          testId={note === undefined ? `chat-actions-${chat.id}` : undefined}
        />
      </span>
    </div>
  );
}

/**
 * A row that takes drops above, below or into it, and shows where (a line, or a highlight). The
 * innermost row that takes a drag wins: it stops the drag reaching the rows around it.
 */
function useSlot(
  accept: string[],
  where: (type: string, e: DragEvent) => Where | null,
  onDrop: (type: string, id: number, where: Where) => void,
) {
  const [at, setAt] = useState<Where | null>(null);
  const typeOf = (e: DragEvent) => accept.find((t) => e.dataTransfer.types.includes(t));
  return {
    at,
    props: {
      onDragOver: (e: DragEvent) => {
        const t = typeOf(e);
        const w = t ? where(t, e) : null;
        if (!t || !w) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        setAt(w);
      },
      onDragLeave: (e: DragEvent) => {
        if (!(e.currentTarget as Node).contains(e.relatedTarget as Node | null)) setAt(null);
      },
      onDrop: (e: DragEvent) => {
        const t = typeOf(e);
        const w = t ? where(t, e) : null;
        setAt(null);
        if (!t || !w) return;
        e.preventDefault();
        e.stopPropagation();
        const id = Number(e.dataTransfer.getData(t));
        if (Number.isInteger(id) && id > 0) onDrop(t, id, w);
      },
    },
  };
}

/** Marks what's being dragged, so it shows lifted while it moves. */
const lift = (e: DragEvent, type: string, id: number) => {
  e.dataTransfer.setData(type, String(id));
  e.dataTransfer.effectAllowed = 'move';
  const el = e.currentTarget as HTMLElement;
  el.classList.add('dragging');
  el.addEventListener('dragend', () => el.classList.remove('dragging'), { once: true });
};

/** Whether a section of the list is open, as I left it. */
function useKeptOpen(name: string): [boolean, (next: (open: boolean) => boolean) => void] {
  const key = `nightport:sidebar-folded:${name}`;
  const [open, setOpen] = useState(() => localStorage.getItem(key) !== '1');
  return [
    open,
    (next) =>
      setOpen((cur) => {
        const to = next(cur);
        if (to) localStorage.removeItem(key);
        else localStorage.setItem(key, '1');
        return to;
      }),
  ];
}

/** Highlights a drop target while something is dragged over it. */
function useDropTarget(accept: string[], onDrop: (type: string, id: number) => void) {
  const [over, setOver] = useState(false);
  const types = (e: DragEvent) => accept.find((t) => e.dataTransfer.types.includes(t));
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => {
        if (!types(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        const t = types(e);
        setOver(false);
        if (!t) return;
        e.preventDefault();
        e.stopPropagation();
        const id = Number(e.dataTransfer.getData(t));
        if (Number.isInteger(id) && id > 0) onDrop(t, id);
      },
    },
  };
}

/** A chat in one of my folders: a chat dropped on it goes just above or below it. */
function FolderChatRow(props: Omit<Parameters<typeof ChatRow>[0], 'slot'> & { onDrop(id: number, w: Where): void }) {
  const { onDrop, ...row } = props;
  const slot = useSlot(
    [CHAT_DRAG],
    (_t, e) => half(e),
    (_t, id, w) => onDrop(id, w),
  );
  return <ChatRow {...row} slot={slot} />;
}

const HUDDLE_WORDS: Record<HuddleSummary['status'], string> = {
  running: 'running',
  agreed: 'agreed',
  timeout: 'timed out',
  stopped: 'stopped',
};

/** A huddle under its folder: its topic's first words, dull, with running or when it started. */
function HuddleRow({
  huddle: h,
  selected,
  onOpen,
  onDelete,
}: {
  huddle: HuddleSummary;
  selected: boolean;
  onOpen(): void;
  onDelete?(): void;
}) {
  const r = useRedactor();
  const label = r.name(h.topic.replace(/\s+/g, ' ').trim());
  const time = new Date(h.startedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const state =
    h.status === 'running'
      ? h.paused
        ? 'paused'
        : 'running'
      : h.ready
        ? 'waiting for you'
        : `${HUDDLE_WORDS[h.status]} ${time}`;
  return (
    <div className={`row chat-line schedule-line huddle-line ${selected ? 'selected' : ''}`}>
      <button
        type="button"
        className={`row-main chat-row ${selected ? 'selected' : ''}`}
        aria-current={selected ? 'page' : undefined}
        title={`Huddle: ${label.slice(0, 200)} (${HUDDLE_WORDS[h.status]}, started ${time}${h.ready ? '; end it or keep talking' : ''})`}
        onClick={onOpen}
        data-testid={`huddle-row-${h.id}`}
      >
        <span className="schedule-icon huddle-icon">
          <Icon name="opinion" size={13} />
        </span>
        <span className="label">{label}</span>
        <span className={`schedule-next ${h.status === 'running' ? 'live' : ''}`}>{state}</span>
      </button>
      {onDelete && (
        <span className="row-action">
          <Menu
            label={`More for the huddle ${label.slice(0, 60)}`}
            testId={`actions-huddle-${h.id}`}
            items={[
              { id: 'delete', label: 'Delete huddle', danger: true, testId: `delete-huddle-${h.id}`, run: onDelete },
            ]}
          />
        </span>
      )}
    </div>
  );
}

/** One of my folders in the list: its chats under it, a drop target for more. */
function ChatFolder({
  folder: f,
  inside,
  all,
  rows,
  renaming,
  selectedChatId,
  activity,
  projectName,
  onOpenChat,
  onToggle,
  onRename,
  onRenamed,
  onColor,
  onAddTrio,
  onAddCrew,
  onHuddle,
  onNewTeam,
  onGameStudio,
  studioStatus,
  onFocus,
  focusName,
  claudeAccounts,
  huddles,
  selectedHuddleId,
  onOpenHuddle,
  onDeleteHuddle,
  onNewSchedule,
  onDelete,
  onNewChat,
  onPlaceChat,
  onMoveFolder,
  nextFolderId,
  pinned,
  onPin,
}: {
  folder: ProjectFolder;
  inside: Chat[];
  all: Chat[];
  rows: RowTools;
  renaming: boolean;
  selectedChatId: number | null;
  activity: Record<number, ChatActivity>;
  projectName(id: number): string;
  onOpenChat(chatId: number): void;
  onToggle(): void;
  onRename(name: string): void;
  onRenamed(): void;
  onColor(color: string | null): void;
  onAddTrio(): void;
  onAddCrew?(crew: Crew): void;
  onHuddle(): void;
  onNewTeam?(): void;
  onGameStudio?(): void;
  studioStatus?: StudioStatus | null;
  /** Project mode on this folder's main project (absent: no Focus item). */
  onFocus?(): void;
  focusName?: string | null;
  claudeAccounts: TrioAccount[];
  huddles: HuddleSummary[];
  selectedHuddleId: number | null;
  onOpenHuddle(h: HuddleSummary): void;
  onDeleteHuddle?(h: HuddleSummary): void;
  onNewSchedule(): void;
  onDelete(): void;
  onNewChat(): void;
  /** Puts a chat in a folder just before another chat there (null: last). */
  onPlaceChat(chat: Chat, folderId: number, beforeId: number | null): void;
  /** Moves this folder just before another (null: last). */
  onMoveFolder(id: number, beforeId: number | null): void;
  /** The folder after this one in the list (null: it's the last). */
  nextFolderId: number | null;
  /** Kept at the top of the list, under Pinned. */
  pinned: boolean;
  onPin(): void;
}) {
  const [editing, setEditing] = useState(false);
  const r = useRedactor();
  const hasTeam = useTeams().some((t) => t.folderId === f.id);
  const shownName = r.name(f.name);
  // A click on a closed folder opens it; on an open one it goes into the folder's project. A second
  // click soon after the first counts as open (its state may not be back yet), so a double click on
  // a closed folder opens it and goes in. The arrow on the left closes it.
  const expandedAt = useRef(0);
  const clickName = () => {
    if (!onFocus) return onToggle();
    if (open || Date.now() - expandedAt.current < 450) return onFocus();
    expandedAt.current = Date.now();
    onToggle();
  };
  const recordingOn = r.on;
  useEffect(() => {
    if (recordingOn) setEditing(false);
  }, [recordingOn]);
  // The whole folder (its row and its chats) takes another folder above or below it.
  const group = useSlot(
    [FOLDER_DRAG],
    (_t, e) => half(e),
    (_t, id, w) => {
      if (id !== f.id) onMoveFolder(id, w === 'before' ? f.id : nextFolderId === id ? null : nextFolderId);
    },
  );
  // Its row takes a chat into it, first.
  const drop = useSlot(
    [CHAT_DRAG],
    () => 'into',
    (_t, id) => {
      const moving = all.find((c) => c.id === id);
      const first = inside.find((c) => c.id !== id);
      if (moving) onPlaceChat(moving, f.id, first?.id ?? null);
    },
  );
  // The space under its chats takes one at the end.
  const tail = useSlot(
    [CHAT_DRAG],
    () => 'into',
    (_t, id) => {
      const moving = all.find((c) => c.id === id);
      if (moving) onPlaceChat(moving, f.id, null);
    },
  );
  /** Where a chat dropped above or below another in this folder goes: before which chat. */
  const beforeFor = (target: Chat, w: Where, moving: number): number | null => {
    if (w === 'before') return target.id;
    const rest = inside.filter((c) => c.id !== moving);
    return rest[rest.findIndex((c) => c.id === target.id) + 1]?.id ?? null;
  };
  const open = !f.collapsed;
  const some = (k: 'busy' | 'waiting' | 'unseen' | 'background') => inside.some((c) => activity[c.id]?.[k]);
  // In folder view a lead represents its project only when it is in this folder.
  const insideIds = new Set(inside.map((c) => c.id));
  const unread = inside.some((c) => {
    const lead = rows.leadByProject.get(c.projectId);
    return activity[c.id]?.unseen && (!lead || !insideIds.has(lead) || c.id === lead);
  });
  const working = inside.filter((c) => activity[c.id]?.busy).length;
  const current = inside.some((c) => c.id === selectedChatId);
  const { crews, edition, profileById } = useProfilesStore();
  // What its chats are called on their rows: never the folder's name again, unless I named one that.
  const names = plainNames(
    f.name,
    inside.map((c) => projectName(c.projectId)),
  );
  const nameOf = (c: Chat) =>
    rowName(c, names, c.provider === 'api' && c.profileId ? profileById.get(c.profileId)?.name : null);
  // The same rule main uses: grey when there's nothing to add, or no one repo to add it to.
  const trio = checkTrio(inside, projectName, claudeAccounts);
  const crewItems: MenuItem[] = onAddCrew
    ? crews.map((crew) => ({
        id: `crew-${crew.id}`,
        label: `Add crew: ${crew.name}`,
        hint: `${crew.profileIds.length} ${crew.profileIds.length === 1 ? 'profile' : 'profiles'}`,
        icon: 'compare',
        testId: `folder-add-crew-${f.id}-${crew.id}`,
        run: () => onAddCrew(crew),
      }))
    : [];
  const items: MenuItem[] = [
    { id: 'new', label: 'New chat in this folder', icon: 'plus', testId: `folder-new-chat-${f.id}`, run: onNewChat },
    ...crewItems,
    ...(edition === 'private'
      ? [
          {
            id: 'trio',
            label: 'Add Trio',
            hint: trio.ok ? 'Gemini, Codex, Claude' : trio.hint,
            icon: 'sparkle' as const,
            disabled: !trio.ok,
            testId: `folder-add-trio-${f.id}`,
            run: onAddTrio,
          },
        ]
      : []),
    {
      id: 'schedule',
      label: 'New schedule',
      hint: 'runs on its own',
      icon: 'clock',
      testId: `folder-schedule-${f.id}`,
      run: onNewSchedule,
    },
    {
      id: 'huddle',
      label: 'Huddle',
      hint: 'group chat',
      icon: 'opinion',
      disabled: inside.length < 2,
      testId: `folder-huddle-${f.id}`,
      run: onHuddle,
    },
    ...(onNewTeam
      ? [
          {
            id: 'team',
            label: 'Set up a team',
            hint: hasTeam ? 'it has one' : 'one leads, others build',
            icon: 'users' as const,
            disabled: hasTeam,
            testId: `folder-team-${f.id}`,
            run: onNewTeam,
          },
        ]
      : []),
    ...(onGameStudio
      ? [
          {
            id: 'game-studio',
            label: menuLabelForProject(studioStatus).label,
            hint: menuLabelForProject(studioStatus).hint,
            icon: 'sparkle' as const,
            testId: `folder-game-studio-${f.id}`,
            run: onGameStudio,
          },
        ]
      : []),
    ...(onFocus
      ? [
          {
            id: 'focus',
            label: 'Focus on this project',
            hint: focusName ? r.name(focusName) : undefined,
            icon: 'eye' as const,
            testId: `folder-focus-${f.id}`,
            run: onFocus,
          },
        ]
      : []),
    {
      id: 'pin',
      label: pinned ? 'Unpin from the top' : 'Pin to the top',
      icon: 'star',
      testId: `folder-pin-${f.id}`,
      run: onPin,
    },
    {
      id: 'edit',
      label: 'Edit folder',
      hint: r.on ? RENAME_LOCKED : 'name and color',
      icon: 'pencil',
      disabled: r.on,
      testId: `edit-folder-${f.id}`,
      run: () => {
        if (!r.on) setEditing(true);
      },
    },
    {
      id: 'delete',
      label: 'Delete folder (keeps its chats)',
      icon: 'trash',
      danger: true,
      separatorBefore: true,
      testId: `delete-folder-${f.id}`,
      run: onDelete,
    },
  ];
  return (
    <li
      className={`folder-group ${group.at ? `drop-${group.at}` : ''}`}
      data-testid={`folder-${f.id}`}
      {...group.props}
    >
      <div
        className={`row folder-row ${drop.at ? 'drop-into' : ''} ${current ? 'is-current' : ''} ${open ? 'is-open' : ''} ${working > 0 ? 'is-working' : ''}`}
        draggable={!renaming}
        onDragStart={(e) => lift(e, FOLDER_DRAG, f.id)}
        {...drop.props}
      >
        {renaming && !r.on ? (
          <span className="row-main folder-rename">
            <NameInput
              initial={f.name}
              label="Folder name"
              onDone={(name) => {
                if (name && name !== f.name) onRename(name);
                onRenamed();
              }}
            />
          </span>
        ) : (
          <>
            {/* The arrow shows or hides the folder's chats. The name opens a closed folder, and goes
                into an open one's project; a folder with no project only shows and hides. */}
            <button
              type="button"
              className="folder-twisty"
              aria-expanded={open}
              aria-label={`${open ? 'Hide' : 'Show'} the chats in ${shownName}`}
              title={open ? 'Hide its chats' : 'Show its chats'}
              onClick={onToggle}
              data-testid={`folder-toggle-${f.id}`}
            >
              <span className="chevron folder-chevron" aria-hidden="true">
                <Icon name="chevronRight" size={14} />
              </span>
            </button>
            <button
              type="button"
              className="row-main"
              title={
                onFocus
                  ? open
                    ? `Go into ${focusName ? r.name(focusName) : shownName}: its agents and work. The arrow on the left closes it.`
                    : `Show the chats in ${shownName}. Double-click to go into it.`
                  : `${shownName}: ${inside.length} chat${inside.length === 1 ? '' : 's'}. Drag chats here to file them; drag the folder to move it.`
              }
              onClick={clickName}
              onContextMenu={(e) => rows.openMenu(e, `More for the ${shownName} folder`, items)}
              onKeyDown={(e) => {
                if (isMenuKey(e)) rows.openMenu(e, `More for the ${shownName} folder`, items);
              }}
              data-testid={`folder-open-${f.id}`}
            >
              <span className="folder-icon" aria-hidden="true">
                <Icon name="folder" size={14} />
              </span>
              <span className="label">{shownName}</span>
              {onFocus && (
                <span className="folder-go" aria-hidden="true">
                  <Icon name="arrowRight" size={13} />
                </span>
              )}
              {/* The count stays when it opens, so the row doesn't jump; a working agent says so. */}
              {working > 0 ? (
                <span className="row-meta is-active" data-testid={`folder-active-${f.id}`}>
                  {working} active
                </span>
              ) : inside.length > 0 ? (
                <span className="row-meta" data-testid={`folder-count-${f.id}`}>
                  {inside.length}
                  <span className="visually-hidden"> {inside.length === 1 ? 'chat' : 'chats'}</span>
                </span>
              ) : null}
              {some('waiting') ? (
                <span
                  className="dot waiting"
                  title="A chat here is waiting for your OK"
                  aria-label="A chat here is waiting for your OK"
                />
              ) : working === 0 && some('background') ? (
                <span
                  className="dot background"
                  title="A chat here has subagents or commands running in the background"
                  aria-label="A chat here has subagents or commands running in the background"
                />
              ) : working === 0 && !open && unread ? (
                <span
                  className="dot unseen"
                  title="A chat here finished while you were elsewhere"
                  aria-label="A chat here finished, not opened yet"
                />
              ) : null}
            </button>
          </>
        )}
        <span className="row-action">
          <Menu label={`More for the ${shownName} folder`} testId={`folder-menu-${f.id}`} items={items} />
        </span>
      </div>
      {editing && !r.on && (
        <FolderEditor
          folder={f}
          onColor={onColor}
          onDone={(name) => {
            if (name && name !== f.name) onRename(name);
            setEditing(false);
          }}
        />
      )}
      {open && (
        <ul className={`tree nested ${tail.at ? 'drop-into' : ''}`} {...tail.props}>
          {huddles.map((h) => (
            <li key={`huddle-${h.id}`}>
              <HuddleRow
                huddle={h}
                selected={selectedHuddleId === h.id}
                onOpen={() => onOpenHuddle(h)}
                onDelete={onDeleteHuddle ? () => onDeleteHuddle(h) : undefined}
              />
            </li>
          ))}
          {/* One row per chat, one model icon and its own name. Same-work chats on different
              models (Add Trio) sit together in model order; the open chat's header switches
              between them. */}
          {groupRooms(inside, (c) => !!rows.scheduleOf(c.id))
            .flatMap((item) => (item.kind === 'chat' ? [item.chat] : item.chats))
            .map((c) => (
              <li key={c.id}>
                <FolderChatRow
                  chat={c}
                  label={nameOf(c)}
                  selected={selectedChatId === c.id}
                  activity={activity[c.id]}
                  onOpen={() => onOpenChat(c.id)}
                  rows={rows}
                  onDrop={(id, w) => {
                    const moving = all.find((x) => x.id === id);
                    if (moving && id !== c.id) onPlaceChat(moving, f.id, beforeFor(c, w, id));
                  }}
                />
              </li>
            ))}
          {inside.length === 0 && huddles.length === 0 && (
            <li className="hint">Empty. Drag a chat here, or use New chat in this folder in its menu.</li>
          )}
          {inside.length > 0 && (
            <li className="visually-hidden">Works in {r.name(projectName(inside[0]!.projectId))}</li>
          )}
        </ul>
      )}
    </li>
  );
}

/** Chats shown under a project before the rest are left to its own page. */
const MAX_UNDER = 15;

/**
 * One project in the list: its row opens the chat that leads it, the arrow on the right shows the rest.
 * What any of its chats needs, does or has finished is on the row, so nothing waits out of sight.
 */
function ProjectGroup({
  row,
  shown,
  forced,
  open,
  selectedChatId,
  activity,
  rows,
  huddles,
  selectedHuddleId,
  menu,
  onUpgrade,
  renaming,
  onRenamed,
  onToggle,
  onOpenChat,
  onFocus,
  onOpenHuddle,
  onDeleteHuddle,
  onPlace,
  onDropChat,
}: {
  onDropChat?(id: number): void;
  row: ProjectRow;
  /** Its chats that fit the filter; without one, all but the snoozed ones. */
  shown: Chat[];
  /** A filter is on: what fits it shows, open or not. */
  forced: boolean;
  open: boolean;
  selectedChatId: number | null;
  activity: Record<number, ChatActivity>;
  rows: RowTools;
  huddles: HuddleSummary[];
  selectedHuddleId: number | null;
  menu: MenuItem[];
  /** Its workspace has an upgrade: opens the review. */
  onUpgrade?(): void;
  renaming: boolean;
  onRenamed(name: string | null): void;
  onToggle(): void;
  onOpenChat(chatId: number): void;
  onFocus(): void;
  onOpenHuddle(h: HuddleSummary): void;
  onDeleteHuddle?(h: HuddleSummary): void;
  /** Another project's row dropped above or below this one. */
  onPlace(id: number, where: Where): void;
}) {
  const r = useRedactor();
  const { profileById } = useProfilesStore();
  const { lead, project } = row;
  const name = r.name(row.name);
  const waiting = shown.filter((c) => activity[c.id]?.waiting);
  const working = shown.filter((c) => activity[c.id]?.busy).length;
  const background = shown.some((c) => activity[c.id]?.background);
  const unseen = lead && lead.id !== selectedChatId && activity[lead.id]?.unseen;
  const wide = open || forced;
  const mine = shown.some((c) => c.id === selectedChatId);
  // Closed, the open chat still shows under it unless it is the one that leads, and so does one I rename.
  const under = wide
    ? shown.filter((c, i) => forced || i < MAX_UNDER || c.id === selectedChatId || c.id === rows.renamingChat)
    : shown.filter((c) => (c.id === selectedChatId && c.id !== lead?.id) || c.id === rows.renamingChat);
  const rooms = huddles.filter((h) => wide || h.status === 'running' || h.ready || h.id === selectedHuddleId);
  const selected = !wide && lead !== null && lead.id === selectedChatId;
  const slot = useSlot(
    onDropChat ? [PROJECT_DRAG, CHAT_DRAG] : [PROJECT_DRAG],
    (type, e) => (type === CHAT_DRAG ? 'into' : half(e)),
    (type, id, w) => {
      if (type === CHAT_DRAG) onDropChat?.(id);
      else if (id !== project.id) onPlace(id, w);
    },
  );
  const names = [row.name, project.name, ...row.folders.map((f) => f.name)];
  const labelOf = (c: Chat) =>
    rowName(c, names, c.provider === 'api' && c.profileId ? profileById.get(c.profileId)?.name : null);
  /** "Lead", or which folder of mine it is in when the project's chats are in several. */
  const tagOf = (c: Chat) => {
    if (c.id === lead?.id) return row.chats.length < 2 || /^lead$/i.test(labelOf(c)) ? undefined : 'Lead';
    const f = row.folders.length > 1 ? row.folders.find((x) => x.id === c.listFolderId) : undefined;
    return f && r.name(f.name);
  };
  const profile = lead?.provider === 'api' && lead.profileId ? (profileById.get(lead.profileId) ?? null) : null;
  const openMenu = (e: React.MouseEvent | React.KeyboardEvent) => rows.openMenu(e, `More for ${name}`, menu);
  const several = row.chats.length > 1;
  return (
    <li
      className={`folder-group project-group ${slot.at ? `drop-${slot.at}` : ''}`}
      data-testid={`project-${project.id}`}
      {...slot.props}
    >
      <div
        className={`row folder-row project-line ${selected ? 'selected' : ''} ${mine && !selected ? 'is-current' : ''} ${working ? 'is-working' : ''}`}
        draggable={!renaming}
        onDragStart={(e) => lift(e, PROJECT_DRAG, project.id)}
      >
        {renaming && !r.on ? (
          <span className="row-main folder-rename">
            <NameInput initial={row.name} label="Name in the sidebar" onDone={onRenamed} />
          </span>
        ) : (
          <button
            type="button"
            className="row-main"
            aria-current={selected ? 'page' : undefined}
            aria-haspopup="menu"
            title={
              lead
                ? `${name}: opens ${r.name(lead.title)}${several ? ', the chat that leads it' : ''}. Right-click for more.`
                : `${name}: no chat leads it yet. Opens the project, where you pick one.`
            }
            onClick={() => (lead ? onOpenChat(lead.id) : onFocus())}
            onContextMenu={openMenu}
            onKeyDown={(e) => {
              if (isMenuKey(e)) openMenu(e);
            }}
            data-testid={`project-open-${project.id}`}
          >
            {!lead ? (
              <span className="folder-icon" aria-hidden="true">
                <Icon name="folder" size={14} />
              </span>
            ) : profile ? (
              <ProfileGlyph icon={profile.icon} color={profile.color} size={14} />
            ) : (
              <ModelIcon provider={lead.provider} account={lead.claudeAccount} size={14} />
            )}
            <span className="label">{name}</span>
            {/* One that waits for me counts as at work too: "Needs you" says it, and the name keeps the room. */}
            {working > 0 && !waiting.length ? (
              <span className="row-meta is-active" data-testid={`project-active-${project.id}`}>
                {working} active
              </span>
            ) : null}
            {waiting.length || working ? null : background ? (
              <span
                className="dot background"
                title="A chat here has subagents or commands running in the background"
                aria-label="A chat here has subagents or commands running in the background"
              />
            ) : null}
            {unseen ? (
              <span
                className="dot unseen"
                title={several ? 'Unread reply from the lead' : 'Unread reply'}
                aria-label={several ? 'Unread reply from the lead' : 'Unread reply'}
                data-testid={`project-unseen-${project.id}`}
              />
            ) : null}
          </button>
        )}
        <span className="row-action">
          <Menu label={`More for ${name}`} testId={`project-menu-${project.id}`} items={menu} />
        </span>
        {waiting.length > 0 && (
          <button
            type="button"
            className="project-needs"
            title={`Open ${r.name(waiting[0]!.title)}, which waits for your OK`}
            onClick={() => onOpenChat(waiting[0]!.id)}
            data-testid={`project-needs-${project.id}`}
          >
            Needs you{waiting.length > 1 ? ` (${waiting.length})` : ''}
          </button>
        )}
        {!forced && (
          <button
            type="button"
            className="folder-twisty project-arrow"
            aria-expanded={open}
            aria-label={`${open ? 'Hide' : 'Show'} the chats of ${name}`}
            title={open ? 'Hide its chats' : several ? `Show its ${row.chats.length} chats` : 'Show its chat'}
            onClick={onToggle}
            data-testid={`project-toggle-${project.id}`}
          >
            <span className="chevron folder-chevron" aria-hidden="true">
              <Icon name="chevronRight" size={14} />
            </span>
          </button>
        )}
      </div>
      {(under.length > 0 || rooms.length > 0) && (
        <ul className="tree nested">
          {rooms.map((h) => (
            <li key={`huddle-${h.id}`}>
              <HuddleRow
                huddle={h}
                selected={selectedHuddleId === h.id}
                onOpen={() => onOpenHuddle(h)}
                onDelete={onDeleteHuddle ? () => onDeleteHuddle(h) : undefined}
              />
            </li>
          ))}
          {under.map((c) => (
            <li key={c.id}>
              <ChatRow
                chat={c}
                label={labelOf(c)}
                tag={tagOf(c)}
                selected={selectedChatId === c.id}
                activity={activity[c.id]}
                onOpen={() => onOpenChat(c.id)}
                rows={rows}
              />
            </li>
          ))}
          {open && !forced && onUpgrade && (
            <li>
              <button
                type="button"
                className="row-main project-go"
                onClick={onUpgrade}
                data-testid={`project-upgrade-${project.id}`}
              >
                <Icon name="sparkle" size={14} />
                <span className="label">Upgrade workspace</span>
              </button>
            </li>
          )}
          {open && !forced && (
            <li>
              <button
                type="button"
                className="row-main project-go"
                onClick={onFocus}
                data-testid={`project-crew-${project.id}`}
              >
                <Icon name="arrowRight" size={14} />
                <span className="label">
                  Open the project{shown.length > under.length ? `: all ${shown.length} chats` : ''}
                </span>
              </button>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

function Section({
  title,
  children,
  action,
  testId,
  dropProps,
  over,
  open,
  onToggle,
  toggleTestId,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  testId?: string;
  dropProps?: ReturnType<typeof useDropTarget>['props'];
  over?: boolean;
  /** A section that folds, as Pinned and Recents do in Claude's app: its title is the switch. */
  open?: boolean;
  onToggle?(): void;
  toggleTestId?: string;
}) {
  return (
    <section className="sidebar-section" data-testid={testId}>
      <div className={`section-title ${over ? 'drop-into' : ''}`} {...dropProps}>
        {onToggle ? (
          <button
            type="button"
            className="section-toggle"
            aria-expanded={open}
            onClick={onToggle}
            title={open ? `Hide ${title}` : `Show ${title}`}
            data-testid={toggleTestId}
          >
            <h2>{title}</h2>
            <span className="section-chevron" aria-hidden="true">
              <Icon name="chevronDown" size={13} />
            </span>
          </button>
        ) : (
          <h2>{title}</h2>
        )}
        {action}
      </div>
      {open === false ? null : children}
    </section>
  );
}

/** The folder most of a project's chats are filed in, for its Huddle (null: none with two or more). */
function huddleFolderOf(chats: readonly Chat[], folders: readonly ProjectFolder[]): ProjectFolder | null {
  const n = new Map<number, number>();
  for (const c of chats) if (c.listFolderId !== null) n.set(c.listFolderId, (n.get(c.listFolderId) ?? 0) + 1);
  let best: ProjectFolder | null = null;
  let most = 1;
  for (const [id, count] of n) {
    const f = folders.find((x) => x.id === id);
    if (f && count > most) {
      best = f;
      most = count;
    }
  }
  return best;
}

/**
 * Project mode: one project's pages and chats. Brain, Settings and search (Ctrl+K) stay where they
 * are; All projects goes back to everything.
 */
function ScopedBody({
  scope,
  chats,
  leadId,
  folders,
  current,
  selectedChatId,
  activity,
  rows,
  needsCount,
  onLeave,
  onNewChat,
  onOpenChat,
  onOpenPage,
  onOpenCrew,
  onOpenShip,
  onOpenChecks,
  onOpenGameStudio,
  onHuddle,
  newMenu,
}: {
  scope: SidebarScope;
  /** Its chats, the one that leads first. */
  chats: Chat[];
  /** The one that leads, when there are others too. */
  leadId: number | null;
  folders: readonly ProjectFolder[];
  current: string;
  selectedChatId: number | null;
  activity: Record<number, ChatActivity>;
  rows: RowTools;
  needsCount: number;
  onLeave(): void;
  onNewChat(): void;
  onOpenChat(chatId: number): void;
  onOpenPage(page: SidebarPage): void;
  onOpenCrew(): void;
  onOpenShip(): void;
  onOpenChecks(): void;
  onOpenGameStudio?(): void;
  onHuddle(folder: ProjectFolder): void;
  /** What New starts besides a chat; a huddle has its own button here. */
  newMenu: MenuItem[];
}) {
  const keys = useKeybindings();
  const r = useRedactor();
  const { profileById } = useProfilesStore();
  const huddleFolder = huddleFolderOf(chats, folders);
  const setup = menuLabelForProject(scope.studioStatus);
  const pages: { key: string; icon: IconName; label: string; testId: string; count?: number; run(): void }[] = [
    { key: 'home', icon: 'home', label: 'Overview', testId: 'home-button', run: () => onOpenPage('home') },
    { key: 'crew', icon: 'users', label: 'Crew', testId: 'crew-button', count: chats.length, run: onOpenCrew },
    {
      key: 'artwork',
      icon: 'image',
      label: 'Assets',
      testId: 'artwork-vault-button',
      run: () => onOpenPage('artwork'),
    },
    {
      key: 'needs',
      icon: 'alert',
      label: 'Needs you',
      testId: 'needs-you-button',
      count: needsCount,
      run: () => onOpenPage('needs'),
    },
    ...(scope.checks
      ? [
          {
            key: 'checks',
            icon: 'check' as IconName,
            label: 'Checks',
            testId: 'checks-button',
            count: scope.checks.failed,
            run: onOpenChecks,
          },
        ]
      : []),
    ...(scope.ship
      ? [{ key: 'ship', icon: 'shield' as IconName, label: 'Ship / Store', testId: 'ship-button', run: onOpenShip }]
      : []),
    { key: 'city', icon: 'city', label: 'Brain', testId: 'city-button', run: () => onOpenPage('city') },
  ];
  // The card's second line: the profile and the branch the open (or latest) agent works on.
  const branch = (chats.find((c) => c.id === selectedChatId) ?? chats.find((c) => c.branch))?.branch || null;
  return (
    <>
      <div className="sidebar-header scope-header" data-testid="scope-header">
        <div
          className="scope-card"
          onContextMenu={(e) => {
            if (!onOpenGameStudio) return;
            rows.openMenu(e, `More for ${r.name(scope.project.name)}`, [
              {
                id: 'scope-game-studio',
                label: setup.label,
                hint: setup.hint,
                icon: 'sparkle',
                testId: 'scope-menu-game-studio',
                run: onOpenGameStudio,
              },
            ]);
          }}
        >
          <button
            type="button"
            className="ghost small scope-back"
            onClick={onLeave}
            title="Back to every project"
            data-testid="scope-back"
          >
            <Icon name="chevronLeft" size={13} />
            All projects
          </button>
          <div className="scope-card-row">
            <span className="scope-name" title={r.name(scope.project.name)} data-testid="scope-name">
              {r.name(scope.project.name)}
            </span>
            {scope.profileTitle ? (
              <span className="scope-pill" data-testid="scope-profile">
                {scope.profileTitle}
              </span>
            ) : null}
          </div>
          <span className="scope-sub">
            {[`${chats.length} ${chats.length === 1 ? 'agent' : 'agents'}`, branch ? r.name(branch) : null]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
        <div className="sidebar-pages">
          {pages.map((pg) => {
            const active = current === pg.key;
            return (
              <button
                key={pg.key}
                type="button"
                className={`nav-item ${active ? 'active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={pg.run}
                data-testid={pg.testId}
              >
                <Icon name={pg.icon} />
                {pg.label}
                {pg.count ? (
                  // How many chats there are is no news: only what needs a look has the warning's color.
                  <span
                    className={`nav-count ${pg.key === 'crew' ? 'is-plain' : ''}`}
                    data-testid={`${pg.testId}-count`}
                  >
                    {pg.count}
                  </span>
                ) : null}
              </button>
            );
          })}
          {onOpenGameStudio && (
            <button
              type="button"
              className={`nav-item is-wide ${scope.studioStatus?.state === 'upgrade' ? 'has-upgrade' : ''}`}
              title={setup.hint}
              aria-haspopup="dialog"
              onClick={onOpenGameStudio}
              data-testid="scope-workspace"
            >
              <Icon name="sparkle" />
              {setup.label}
            </button>
          )}
        </div>
      </div>
      <div className="sidebar-scroll">
        <section className="sidebar-section scoped-agents" data-testid="scoped-chats">
          <div className="section-title">
            <h2>Specialist agents</h2>
          </div>
          {/* Over the list: under a long one they were out of sight. */}
          <div className="scope-actions">
            <button
              type="button"
              className="small"
              title={`New chat in ${r.name(scope.project.name)} (${keys.newChat})`}
              onClick={onNewChat}
              data-testid="nav-new-chat"
            >
              <Icon name="plus" size={14} />
              Add agent
            </button>
            <button
              type="button"
              className="secondary small"
              disabled={!huddleFolder}
              title={
                huddleFolder
                  ? `Huddle the chats in ${r.name(huddleFolder.name)}`
                  : "A huddle needs two or more of this project's chats in one folder"
              }
              onClick={() => huddleFolder && onHuddle(huddleFolder)}
              data-testid="scope-huddle"
            >
              <Icon name="opinion" size={14} />
              Huddle
            </button>
            {newMenu.length > 0 && (
              <Menu label="Start something else" items={newMenu} className="secondary small" testId="nav-new-menu">
                <Icon name="more" size={14} />
                <span className="visually-hidden">Start something else</span>
              </Menu>
            )}
          </div>
          <ul className="tree chat-list">
            {chats.map((c) => (
              <li key={c.id}>
                <ChatRow
                  chat={c}
                  selected={selectedChatId === c.id}
                  activity={activity[c.id]}
                  onOpen={() => onOpenChat(c.id)}
                  rows={rows}
                  words
                  tag={c.id === leadId && !/^lead$/i.test(c.teamRoleName ?? '') ? 'Lead' : undefined}
                  label={
                    agentLabel(
                      c,
                      [scope.project.name, ...folders.map((f) => f.name)],
                      c.provider === 'api' && c.profileId ? profileById.get(c.profileId)?.name : null,
                    ).text
                  }
                />
              </li>
            ))}
            {chats.length === 0 && <li className="hint">No agents in this project yet. Add agent starts one.</li>}
          </ul>
        </section>
      </div>
    </>
  );
}

export function Sidebar(props: Props) {
  const keys = useKeybindings();
  const profile = useProfile();
  const r = useRedactor();
  // Which Nightport this is, under Settings' button (the rest is in Settings, About and updates).
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    void unwrap(api.app.info())
      .then((i) => setVersion(i.version))
      .catch(() => undefined);
  }, []);
  const { projects, folders, pinned, activity, selectedChatId } = props;
  const all = Object.values(props.chats).flat();
  const [renaming, setRenaming] = useState<number | null>(null);
  const [renamingChat, setRenamingChat] = useState<number | null>(null);
  const [moving, setMoving] = useState<{ chat: Chat; to: number | null } | null>(null);
  const [renamingProject, setRenamingProject] = useState<number | null>(null);
  // Recording mode: a rename box would show the real name, so any open one is put away.
  const recordingOn = r.on;
  useEffect(() => {
    if (!recordingOn) return;
    setRenaming(null);
    setRenamingChat(null);
    setRenamingProject(null);
  }, [recordingOn]);
  const teams = useTeams();
  const [view, setView] = useSidebarView();
  const [openProjects, setOpenProjects] = useKeptIds(OPEN_PROJECTS_KEY);
  const [projectOrder, setProjectOrder] = useKeptIds('nightport:project-order');
  const [recentsOpen, setRecentsOpen] = useKeptOpen('recents');
  const [favoritesOpen, setFavoritesOpen] = useKeptOpen('favorites');
  // Folders I pinned, kept on this computer.
  const [pinnedIds, setPinnedIds] = useKeptIds(PINNED_FOLDERS_KEY);
  const pinnedFolders = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const togglePin = (id: number) =>
    setPinnedIds(pinnedFolders.has(id) ? pinnedIds.filter((x) => x !== id) : [...pinnedIds, id]);
  const { chats, schedules, studioStatuses } = props;
  const projectNames = useProjectNames();
  const everyRow = useMemo(
    () =>
      projectRows({
        projects,
        folders,
        chats,
        teams,
        statuses: studioStatuses,
        pinnedFolders,
        order: projectOrder,
        alone: (c) => schedules?.has(c.id) ?? false,
      }).map((row) => ({ ...row, name: projectNames.get(row.project.id) ?? row.name })),
    [projects, folders, chats, teams, studioStatuses, pinnedFolders, projectOrder, schedules, projectNames],
  );
  const context = useContextMenu();
  /** What a chat's menu has about its project: opening it, and who leads. */
  const leadItems = (c: Chat): MenuItem[] => {
    const row = everyRow.find((e) => e.project.id === c.projectId);
    if (!row) return [];
    const picked = row.project.leadChatId === c.id;
    const several = row.chats.filter((x) => !x.helperOf).length > 1;
    return [
      ...(props.onFocusProject && props.scope?.project.id !== c.projectId
        ? [
            {
              id: 'project',
              label: 'Open the project',
              icon: 'users' as const,
              testId: 'chat-menu-project',
              run: () => props.onFocusProject!(c.projectId),
            },
          ]
        : []),
      ...(props.onSetLead && several && !c.helperOf && (picked || row.lead?.id !== c.id)
        ? [
            {
              id: 'lead',
              label: picked ? 'Stop leading the project' : 'Make it lead the project',
              icon: 'star' as const,
              testId: 'chat-menu-lead',
              run: () => props.onSetLead!(c.projectId, picked ? null : c.id),
            },
          ]
        : []),
    ];
  };
  const [picked, setPicked] = useState(new Set<number>());
  const [editing, setEditing] = useState<{ chats: Chat[]; fromSelection: boolean } | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const scopeProjectId = props.scope?.project.id ?? null;
  useEffect(() => {
    setPicked(new Set());
    anchor.current = null;
  }, [scopeProjectId]);
  useEffect(() => {
    const live = new Set<number>(
      [...pinned.starred, ...pinned.recent, ...Object.values(chats).flat()].map((c) => c.id),
    );
    setPicked((cur) => {
      if (!cur.size) return cur;
      let changed = false;
      const next = new Set<number>();
      for (const id of cur) {
        if (live.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : cur;
    });
  }, [chats, pinned.starred, pinned.recent]);
  const clearSelection = () => {
    setPicked(new Set());
    anchor.current = null;
  };
  const selectRow = (event: React.MouseEvent<HTMLElement>) => {
    if (isRemote || editing) return;
    const target = event.target as Element;
    const tick = target.closest('.batch-tick');
    const row = tick
      ? tick.parentElement?.querySelector<HTMLElement>('[data-batch-chat]')
      : target.closest<HTMLElement>('[data-batch-chat]');
    if (!row) return;
    const toggle = event.ctrlKey || event.metaKey || (!!tick && !event.shiftKey);
    if (!toggle && !event.shiftKey) {
      clearSelection();
      anchor.current = row;
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const id = Number(row.dataset.batchChat);
    const next = toggle ? new Set(picked) : new Set<number>();
    const visible = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-batch-chat]')).filter(
      (el) => el.getClientRects().length,
    );
    const start = anchor.current ? visible.indexOf(anchor.current) : -1;
    const end = visible.indexOf(row);
    if (event.shiftKey && start >= 0 && end >= 0) {
      for (const el of visible.slice(Math.min(start, end), Math.max(start, end) + 1))
        next.add(Number(el.dataset.batchChat));
    } else {
      if (next.has(id)) next.delete(id);
      else next.add(id);
      anchor.current = row;
    }
    setPicked(next);
  };
  const projectName = (id: number) => projects.find((p) => p.id === id)?.name ?? '';
  // The list, as Claude's: my folders and the chats not in one, by their latest message.
  const known = new Set(folders.map((f) => f.id));
  const loose = all.filter((c) => c.listFolderId === null || !known.has(c.listFolderId)).sort(byActivity);
  // In a folder: my order (one not placed yet first), then the latest.
  const inFolder = (id: number) =>
    all
      .filter((c) => c.listFolderId === id)
      .sort((a, b) => (a.listOrd ?? -Infinity) - (b.listOrd ?? -Infinity) || byActivity(a, b));
  // Pinned folders sit on top; the rest keep the order I dragged them into (a new one at the top).
  // A folder at work stays where it is (its whole row turns blue instead), so the order never jumps.
  // Then the chats in no folder, latest first, under their own heading so they never look like part
  // of the last open folder.
  const [filter, setFilter] = useState('');
  const [inboxMode, setInboxMode] = useState<InboxFilter>('all');
  const [, setSnoozeTick] = useState(0);
  const nowMs = Date.now();
  // Wake the sidebar automatically when the nearest snoozed chat reaches its expiry time.
  let nextSnoozeExpiry = 0;
  for (const c of all) {
    if (!c.snoozedUntil) continue;
    const t = Date.parse(c.snoozedUntil);
    if (Number.isFinite(t) && t > nowMs && (nextSnoozeExpiry === 0 || t < nextSnoozeExpiry)) {
      nextSnoozeExpiry = t;
    }
  }
  useEffect(() => {
    if (!nextSnoozeExpiry) return;
    const delay = Math.min(Math.max(250, nextSnoozeExpiry - Date.now() + 250), 2_147_483_647);
    const id = window.setTimeout(() => setSnoozeTick((n) => n + 1), delay);
    return () => window.clearTimeout(id);
  }, [nextSnoozeExpiry]);
  const workingCount = all.filter((c) => matchesInboxFilter(c, 'working', activity, nowMs)).length;
  const needsCount = all.filter((c) => matchesInboxFilter(c, 'needs', activity, nowMs)).length;
  const snoozedCount = all.filter((c) => matchesInboxFilter(c, 'snoozed', activity, nowMs)).length;
  const activeInboxMode: InboxFilter = inboxMode === 'snoozed' && snoozedCount === 0 ? 'all' : inboxMode;
  const visibleByInbox = (list: Chat[]) => list.filter((c) => matchesInboxFilter(c, activeInboxMode, activity, nowMs));
  const filtering = filter.trim() !== '' || activeInboxMode !== 'all';
  // One row for each project, opened through the chat that leads it. My folders keep what is about no project.
  const byProject = view === 'projects';
  // Ctrl+K on a folder shows every chat in it: a filter goes, and in the list of projects the rows of the ones
  // in it open. The list stays the one I chose.
  const { folderJump, onFolderJumped } = props;
  useEffect(() => {
    if (!folderJump) return;
    if (filtering) {
      setFilter('');
      setInboxMode('all');
      return;
    }
    const inIt = byProject ? everyRow.filter((e) => e.chats.some((c) => c.listFolderId === folderJump.id)) : [];
    for (const e of inIt) openProjectRow(e.project.id);
    const frame = requestAnimationFrame(() => {
      const at = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
      // A folder that is only for projects isn't in that list itself: the first of them is.
      const toggle =
        at(`folder-toggle-${folderJump.id}`) ?? (inIt[0] ? at(`project-toggle-${inIt[0].project.id}`) : null);
      toggle?.scrollIntoView({ block: 'nearest' });
      toggle?.focus();
      onFolderJumped?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [folderJump, onFolderJumped, filtering, byProject, everyRow]);
  const shownRows = byProject
    ? filterProjectRows(filter, everyRow, (c) => matchesInboxFilter(c, activeInboxMode, activity, nowMs))
    : [];
  const inRows = new Set(byProject ? everyRow.map((e) => e.project.id) : []);
  const outside = (c: Chat) => !inRows.has(c.projectId);
  /** Folders of mine whose chats are all under their projects: gone from the list, not from Nightport. */
  const away = new Set(
    folders
      .filter((f) => {
        const inside = all.filter((c) => c.listFolderId === f.id);
        return inside.length > 0 && !inside.some(outside);
      })
      .map((f) => f.id),
  );
  const found = filterSidebar(
    filter,
    folders
      .filter((f) => !away.has(f.id))
      .map((f) => ({ folder: f, inside: visibleByInbox(inFolder(f.id).filter(outside)) }))
      .filter((e) => activeInboxMode === 'all' || e.inside.length > 0),
    visibleByInbox(loose.filter(outside)),
  );
  const folderEntries = found.folders;
  const topFolders = folderEntries.filter((e) => pinnedFolders.has(e.folder.id));
  const restFolders = folderEntries.filter((e) => !topFolders.includes(e));
  const outDrop = useDropTarget([CHAT_DRAG], (_t, id) => {
    const moving = all.find((c) => c.id === id);
    // One under its project stands in no folder here, so nothing here takes it out of the one it is in.
    if (moving && moving.listFolderId !== null && outside(moving)) props.onMoveChat(moving, null);
  });

  // A folder made a moment ago gets its name typed right away.
  const lastFolders = useRef(folders.map((f) => f.id));
  useEffect(() => {
    const added = folders.find((f) => !lastFolders.current.includes(f.id));
    lastFolders.current = folders.map((f) => f.id);
    if (added && added.name === 'New folder' && !r.on) setRenaming(added.id);
  }, [folders]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleProject = (id: number) =>
    setOpenProjects(openProjects.includes(id) ? openProjects.filter((x) => x !== id) : [...openProjects, id]);
  /** Drops a project above or below another: from then on the list keeps the order I gave it. */
  const placeProject = (id: number, at: number, where: Where) => {
    const ids = everyRow.map((e) => e.project.id);
    setProjectOrder(movedBefore(ids, id, where === 'before' ? at : (ids[ids.indexOf(at) + 1] ?? null)));
  };
  const rowsOf = (h: HuddleSummary) => (byProject ? rowsOfHuddle(h, everyRow, away) : []);
  const huddlesOf = (row: ProjectRow) => (props.huddles ?? []).filter((h) => rowsOf(h).includes(row));
  const huddlesIn = (folderId: number) =>
    (props.huddles ?? []).filter((h) => h.folderId === folderId && !rowsOf(h).length);
  const pinRow = (row: ProjectRow) => {
    // Pinned as a folder earlier, or as a project (which the phone shows too): unpinned, it is neither.
    if (row.pinned && row.named && pinnedFolders.has(row.named.id)) togglePin(row.named.id);
    if (Boolean(row.project.pinned) === row.pinned) props.onPinProject?.(row.project, !row.pinned);
  };
  /** A project's row has its own menu: nothing in it renames, archives or deletes the chat that leads. */
  const projectMenu = (row: ProjectRow): MenuItem[] => {
    const { project, lead } = row;
    const id = project.id;
    const several = row.chats.length > 1;
    const room = huddleFolderOf(row.chats, folders);
    const at = row.folders.length === 1 ? row.folders[0]! : null;
    const hasTeam = teams.some((t) => t.projectId === id);
    const setup = menuLabelForProject(props.studioStatuses?.[id]);
    const focus = () => props.onFocusProject?.(id);
    return [
      ...(lead
        ? [
            {
              id: 'open',
              label: 'Open',
              hint: several ? 'its lead chat' : undefined,
              icon: 'chevronRight' as const,
              testId: 'project-menu-open',
              run: () => props.onOpenChat(lead.id),
            },
          ]
        : []),
      {
        id: 'project',
        label: 'Open the project',
        hint: `${row.chats.length} ${several ? 'chats' : 'chat'}`,
        icon: 'folder',
        testId: 'project-menu-crew',
        run: focus,
      },
      ...(several && props.onSetLead
        ? [
            {
              id: 'lead',
              label: lead ? 'Change its lead chat' : 'Pick its lead chat',
              icon: 'users' as const,
              testId: 'project-menu-lead',
              run: focus,
            },
          ]
        : []),
      {
        id: 'new',
        label: 'New chat in this project',
        icon: 'plus',
        separatorBefore: true,
        testId: 'project-menu-new',
        run: () => props.onNewChat(id, false, null, undefined, undefined, at?.id ?? null),
      },
      {
        id: 'huddle',
        label: 'Huddle',
        hint: 'group chat',
        icon: 'opinion',
        disabled: !room,
        testId: 'project-menu-huddle',
        run: () => room && props.onHuddle(room),
      },
      ...(props.onNewTeam && at
        ? [
            {
              id: 'team',
              label: 'Set up a team',
              hint: hasTeam ? 'it has one' : 'one leads, others build',
              icon: 'users' as const,
              disabled: hasTeam,
              testId: 'project-menu-team',
              run: () => props.onNewTeam!(at, id),
            },
          ]
        : []),
      ...(props.onNewSchedule
        ? [
            {
              id: 'schedule',
              label: 'New schedule',
              hint: 'runs on its own',
              icon: 'clock' as const,
              testId: 'project-menu-schedule',
              run: () => props.onNewSchedule!(at, row.chats),
            },
          ]
        : []),
      ...(props.onOpenGameStudio
        ? [
            {
              id: 'workspace',
              label: setup.label,
              hint: setup.hint,
              icon: 'sparkle' as const,
              testId: 'project-menu-workspace',
              run: () => props.onOpenGameStudio!(id),
            },
          ]
        : []),
      {
        id: 'rename',
        label: 'Rename',
        hint: r.on ? RENAME_LOCKED : undefined,
        icon: 'pencil' as const,
        separatorBefore: true,
        disabled: r.on,
        testId: 'project-menu-rename',
        run: () => {
          if (!r.on) setRenamingProject(id);
        },
      },
      ...(props.onPinProject
        ? [
            {
              id: 'pin',
              label: row.pinned ? 'Unpin from the top' : 'Pin to the top',
              icon: 'star' as const,
              separatorBefore: false,
              testId: 'project-menu-pin',
              run: () => pinRow(row),
            },
          ]
        : []),
    ];
  };

  const newChatHere = props.newChatProject;
  const scope = props.scope ?? null;
  const scopeRow = scope && everyRow.find((e) => e.project.id === scope.project.id);
  const scopeLead = scopeRow && scopeRow.chats.length > 1 ? (scopeRow.lead?.id ?? null) : null;
  const available = new Map([...pinned.starred, ...pinned.recent, ...all].map((c) => [c.id, c]));
  const visibleChatIds = new Set<number>();
  if (scope) {
    for (const c of all) if (c.projectId === scope.project.id) visibleChatIds.add(c.id);
  } else {
    if (favoritesOpen) for (const c of pinned.starred) visibleChatIds.add(c.id);
    if (recentsOpen) {
      for (const { row, shown } of shownRows) {
        const wide = openProjects.includes(row.project.id) || filtering;
        const under = wide
          ? shown.filter((c, i) => filtering || i < MAX_UNDER || c.id === selectedChatId || c.id === renamingChat)
          : shown.filter((c) => (c.id === selectedChatId && c.id !== row.lead?.id) || c.id === renamingChat);
        for (const c of under) visibleChatIds.add(c.id);
      }
      for (const e of folderEntries) if (!e.folder.collapsed) for (const c of e.inside) visibleChatIds.add(c.id);
      for (const c of found.loose) visibleChatIds.add(c.id);
    }
  }
  const chosen = [...picked].flatMap((id) => (visibleChatIds.has(id) ? (available.get(id) ?? []) : []));
  const visiblePicked = new Set(chosen.map((c) => c.id));
  const rows: RowTools = {
    picked: visiblePicked,
    leadByProject: new Map(everyRow.flatMap((row) => (row.lead ? [[row.project.id, row.lead.id] as const] : []))),
    openMenu: context.open,
    scheduleOf: (id) => props.schedules?.get(id),
    renamingChat,
    renamed: (chat, title) => {
      setRenamingChat(null);
      if (title && title !== chat.title) props.onChatAction(chat, 'rename', title);
    },
    chatMenu: (c) => {
      const group = visiblePicked.has(c.id) && chosen.length > 1;
      const edit: MenuItem = {
        id: 'edit',
        label: group ? `Edit ${chosen.length} chats` : 'Edit chat',
        icon: 'settings',
        testId: 'chat-menu-edit',
        run: () => setEditing({ chats: group ? chosen : [c], fromSelection: visiblePicked.has(c.id) }),
      };
      if (group) return [edit, { id: 'clear', label: 'Clear selection', run: clearSelection }];
      const items: MenuItem[] = [
        {
          id: 'open',
          label: 'Open',
          icon: 'chevronRight',
          testId: 'chat-menu-open',
          run: () => props.onOpenChat(c.id),
        },
        ...(!isRemote ? [edit] : []),
        ...leadItems(c),
        ...(props.onMoveProjectChat
          ? [
              {
                id: 'move-project',
                label: 'Move to project...',
                icon: 'folder' as const,
                testId: 'chat-menu-move-project',
                run: () => setMoving({ chat: c, to: null }),
              },
            ]
          : []),
        {
          id: 'rename',
          label: 'Rename',
          hint: r.on ? RENAME_LOCKED : undefined,
          icon: 'pencil',
          disabled: r.on,
          testId: 'chat-menu-rename',
          run: () => {
            if (r.on) return;
            const f = folders.find((x) => x.id === c.listFolderId);
            if (f?.collapsed && outside(c)) props.onToggleFolder(f);
            setRenamingChat(c.id);
          },
        },
        {
          id: 'star',
          label: c.starred ? 'Remove from Favorites' : 'Add to Favorites',
          icon: 'star',
          testId: 'chat-menu-star',
          run: () => props.onChatAction(c, c.starred ? 'unstar' : 'star'),
        },
        {
          id: 'folder',
          label: 'Show its files',
          icon: 'folder',
          testId: 'chat-menu-folder',
          run: () => props.onChatAction(c, 'reveal'),
        },
        {
          id: 'split',
          label: 'Open in split view',
          icon: 'panel',
          testId: 'chat-menu-split',
          run: () => props.onChatAction(c, 'split'),
        },
        ...(isChatSnoozed(c, activity[c.id])
          ? [
              {
                id: 'unsnooze',
                label: 'Wake from snooze',
                hint: c.snoozedUntil ? formatSnoozeUntil(c.snoozedUntil) : undefined,
                icon: 'clock' as const,
                testId: 'chat-menu-unsnooze',
                run: () => props.onChatAction(c, 'unsnooze'),
              },
            ]
          : [
              {
                id: 'snooze-1h',
                label: 'Snooze 1 hour',
                icon: 'clock' as const,
                testId: 'chat-menu-snooze-1h',
                run: () => props.onChatAction(c, 'snooze1h'),
              },
              {
                id: 'snooze-tomorrow',
                label: 'Snooze until tomorrow 9 AM',
                icon: 'clock' as const,
                testId: 'chat-menu-snooze-tomorrow',
                run: () => props.onChatAction(c, 'snoozeTomorrow'),
              },
            ]),
        {
          id: 'sleep',
          label: 'Put to sleep',
          hint: activity[c.id]?.busy ? 'working' : 'frees memory',
          disabled: Boolean(activity[c.id]?.busy || (activity[c.id]?.waiting ?? 0) > 0),
          icon: 'pause',
          testId: 'chat-menu-sleep',
          run: () => props.onChatAction(c, 'sleep'),
        },
        ...((c.provider === 'claude' || c.provider === 'codex' || c.provider === 'gemini' || c.provider === 'api') &&
        !c.helperOf &&
        props.onHuddleChat
          ? [
              {
                id: 'huddle',
                label: 'Huddle',
                icon: 'opinion' as const,
                testId: 'chat-menu-huddle',
                run: () => props.onHuddleChat?.(c),
              },
            ]
          : []),
        ...(props.onDistillChat
          ? [
              {
                id: 'distill',
                label: 'Save what it learned as a note',
                icon: 'notes' as const,
                testId: 'chat-menu-distill',
                run: () => props.onDistillChat?.(c),
              },
            ]
          : []),
        {
          id: 'new-here',
          label: `New chat in ${r.name(projectName(c.projectId)) || 'this folder'}`,
          icon: 'plus',
          separatorBefore: true,
          testId: 'chat-menu-new-here',
          run: () =>
            props.onNewChat(c.projectId, false, c.provider, c.claudeAccount ?? undefined, undefined, c.listFolderId, c),
        },
        {
          id: 'worktree',
          label: 'New worktree chat here',
          icon: 'branch',
          testId: 'chat-menu-worktree',
          run: () =>
            props.onNewChat(c.projectId, true, c.provider, c.claudeAccount ?? undefined, undefined, c.listFolderId, c),
        },
        {
          id: 'archive',
          label: 'Archive',
          icon: 'archive',
          separatorBefore: true,
          testId: 'chat-menu-archive',
          run: () => props.onChatAction(c, 'archive'),
        },
        {
          id: 'delete',
          label: 'Delete',
          icon: 'trash',
          danger: true,
          separatorBefore: true,
          testId: 'chat-menu-delete',
          run: () => props.onChatAction(c, 'delete'),
        },
      ];
      const main = ['open', 'edit', 'rename', 'star', 'split', 'huddle', 'unsnooze', 'archive'];
      return items.map((item) => (main.includes(item.id) ? item : { ...item, secondary: true }));
    },
  };
  return (
    <nav
      onClickCapture={selectRow}
      onKeyDown={(e) => {
        if (
          e.defaultPrevented ||
          editing ||
          e.key !== 'Escape' ||
          !picked.size ||
          (e.target as HTMLElement).closest('input, textarea, select, dialog, [role=menu]')
        )
          return;
        clearSelection();
      }}
      className="sidebar"
      data-testid="sidebar"
      aria-label="Projects and chats"
    >
      {context.menu}
      {moving && props.onMoveProjectChat && (
        <MoveChatDialog
          chat={moving.chat}
          initial={moving.to}
          projects={projects}
          cancel={() => setMoving(null)}
          move={(id) => {
            setMoving(null);
            props.onMoveProjectChat?.(moving.chat, id);
          }}
        />
      )}
      {props.top}
      {chosen.length > 0 && (
        <div className="batch-bar">
          <button
            className="primary small"
            data-testid="bulk-edit"
            onClick={() => setEditing({ chats: chosen, fromSelection: true })}
          >
            Edit {chosen.length} selected
          </button>
          <button className="secondary small" onClick={clearSelection}>
            Clear
          </button>
        </div>
      )}
      {editing && (
        <BulkChats
          chats={editing.chats}
          busy={(id) => !!(activity[id]?.busy || activity[id]?.background || activity[id]?.waiting)}
          close={(done) => {
            const shouldClear = done && editing.fromSelection;
            setEditing(null);
            if (shouldClear) clearSelection();
          }}
        />
      )}
      {scope ? (
        <ScopedBody
          scope={{
            ...scope,
            project: { ...scope.project, name: projectNames.get(scope.project.id) ?? scope.project.name },
          }}
          chats={all
            .filter((c) => c.projectId === scope.project.id)
            .sort((a, b) => Number(b.id === scopeLead) - Number(a.id === scopeLead) || byActivity(a, b))}
          leadId={scopeLead}
          folders={folders}
          current={props.current}
          selectedChatId={selectedChatId}
          activity={activity}
          rows={rows}
          needsCount={props.pages.find((p) => p.page === 'needs')?.count ?? 0}
          onLeave={() => props.onLeaveScope?.()}
          onNewChat={() => props.onNewChat(scope.project.id, false, null)}
          onOpenChat={props.onOpenChat}
          onOpenPage={props.onOpenPage}
          onOpenCrew={() => props.onOpenCrew?.()}
          onOpenShip={() => props.onOpenShip?.()}
          onOpenChecks={() => props.onOpenChecks?.()}
          onOpenGameStudio={props.onOpenGameStudio ? () => props.onOpenGameStudio?.(scope.project.id) : undefined}
          onHuddle={props.onHuddle}
          newMenu={(props.newMenu ?? []).filter((i) => i.id !== 'huddle')}
        />
      ) : (
        <>
          <div className="sidebar-header">
            <div className="sidebar-primary-row">
              <button
                type="button"
                className="nav-item nav-primary"
                title={
                  newChatHere
                    ? `New chat in ${r.name(newChatHere.name)} (${keys.newChat})`
                    : `New chat, not in a project (${keys.newChat})`
                }
                onClick={() => props.onNewChat(newChatHere?.id ?? null, false, null)}
                data-testid="nav-new-chat"
              >
                <Icon name="plus" />
                New chat
              </button>
              {props.newMenu && props.newMenu.length > 0 && (
                <Menu
                  label="Start something else"
                  items={props.newMenu}
                  className="nav-item nav-primary nav-new-more"
                  testId="nav-new-menu"
                >
                  <Icon name="chevronDown" size={16} />
                  <span className="visually-hidden">Start something else</span>
                </Menu>
              )}
            </div>
            <div className="sidebar-pages">
              {(() => {
                const navPages = props.pages.some((p) => p.page === 'skills')
                  ? props.pages
                  : (() => {
                      const idx = props.pages.findIndex((p) => p.page === 'city');
                      const next = [...props.pages];
                      next.splice(idx >= 0 ? idx + 1 : next.length, 0, { page: 'skills' });
                      return next;
                    })();
                return navPages.map(({ page, count, pressed }) => {
                  const info = PAGE_INFO[page];
                  const active =
                    pressed ?? (props.current === page || (page === 'handoffs' && props.current === 'handoff'));
                  return (
                    <button
                      key={page}
                      type="button"
                      className={`nav-item ${active ? 'active' : ''}`}
                      aria-current={pressed === undefined && active ? 'page' : undefined}
                      aria-pressed={pressed}
                      title={page === 'search' ? `${info.title} (${keys.searchAll})` : info.title}
                      onClick={() => props.onOpenPage(page)}
                      data-testid={info.testId}
                    >
                      <Icon name={info.icon} />
                      {info.label}
                      {count ? (
                        <>
                          <span
                            className={`nav-count ${page === 'tasks' ? 'is-info' : ''}`}
                            data-testid={`${info.testId}-count`}
                          >
                            {count}
                          </span>
                          <span className="visually-hidden">{page === 'tasks' ? ' running' : ' waiting'}</span>
                        </>
                      ) : null}
                    </button>
                  );
                });
              })()}
            </div>
          </div>

          <div className="sidebar-scroll">
            {pinned.starred.length > 0 && (
              <Section
                title="Favorites"
                testId="favorites"
                open={favoritesOpen}
                onToggle={() => setFavoritesOpen((o) => !o)}
                toggleTestId="favorites-toggle"
              >
                <ul className="tree">
                  {pinned.starred.map((c) => (
                    <li key={c.id}>
                      <ChatRow
                        chat={c}
                        selected={selectedChatId === c.id}
                        activity={activity[c.id]}
                        note={projectName(c.projectId)}
                        onOpen={() => props.onOpenPinned(c)}
                        rows={rows}
                      />
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            <Section
              title="Projects and chats"
              testId="recents"
              open={recentsOpen}
              onToggle={() => setRecentsOpen((o) => !o)}
              toggleTestId="recents-toggle"
              dropProps={outDrop.props}
              over={outDrop.over}
              action={
                <span className="section-actions">
                  {props.onNewSchedule && (
                    <button
                      type="button"
                      className="ghost small icon-only"
                      onClick={() => props.onNewSchedule?.(null, [])}
                      aria-label="New schedule"
                      title="New schedule: a chat that gets your instructions on its own, every day, week or month"
                      data-testid="new-schedule"
                    >
                      <Icon name="clock" size={15} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="ghost small icon-only"
                    onClick={() => props.onCreateFolder('New folder')}
                    aria-label="New folder"
                    title="New folder: a folder of your own to group chats in. Drag chats onto it."
                    data-testid="new-folder"
                  >
                    <Icon name="folderPlus" size={15} />
                  </button>
                </span>
              }
            >
              {everyRow.length > 0 && (
                <div className="sidebar-views" role="group" aria-label="List by">
                  {LIST_VIEWS.map((v) => {
                    const on = (byProject ? 'projects' : 'folders') === v.id;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        aria-pressed={on}
                        title={v.title}
                        onClick={() => setView(v.id)}
                        // The one that switches the list carries the switch's own test id.
                        data-testid={on ? 'sidebar-view-on' : 'sidebar-view'}
                      >
                        {v.label}
                      </button>
                    );
                  })}
                </div>
              )}
              {(folders.length > 0 || all.length > 7 || filtering) && (
                <div className="sidebar-filter">
                  <input
                    type="search"
                    className="text-input"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Escape' || !filter) return;
                      e.stopPropagation();
                      setFilter('');
                    }}
                    placeholder="Filter projects and chats"
                    aria-label="Filter projects and chats"
                    data-testid="sidebar-filter"
                  />
                </div>
              )}
              {(all.length > 0 || snoozedCount > 0) && (
                <div className="inbox-pills" role="group" aria-label="Filter chats by status" data-testid="inbox-pills">
                  {(
                    [
                      { id: 'all', label: 'All', count: 0 },
                      { id: 'working', label: 'Working', count: workingCount },
                      { id: 'needs', label: 'Needs', count: needsCount },
                      { id: 'snoozed', label: 'Snoozed', count: snoozedCount },
                    ] as const
                  ).map((pill) => (
                    <button
                      key={pill.id}
                      type="button"
                      className={`inbox-pill ${activeInboxMode === pill.id ? 'on' : ''}`}
                      aria-pressed={activeInboxMode === pill.id}
                      onClick={() => setInboxMode(pill.id)}
                      data-testid={`inbox-filter-${pill.id}`}
                    >
                      <span>{pill.label}</span>
                      {pill.count > 0 && <span className="inbox-pill-count">{pill.count}</span>}
                    </button>
                  ))}
                </div>
              )}
              <ul className="tree chat-list" {...outDrop.props}>
                {shownRows.map(({ row, shown }, i) => (
                  <Fragment key={`p${row.project.id}`}>
                    {/* The pinned ones first, under their own word; the rest needs one only then. */}
                    {i === 0 && row.pinned && (
                      <li className="tree-subhead" data-testid="projects-pinned">
                        <span>Pinned</span>
                      </li>
                    )}
                    {i > 0 && !row.pinned && shownRows[i - 1]!.row.pinned && (
                      <li className="tree-subhead" data-testid="projects-rest">
                        <span>Projects</span>
                      </li>
                    )}
                    <ProjectGroup
                      row={row}
                      shown={shown}
                      forced={filtering}
                      open={openProjects.includes(row.project.id)}
                      selectedChatId={selectedChatId}
                      activity={activity}
                      rows={rows}
                      huddles={huddlesOf(row)}
                      selectedHuddleId={props.selectedHuddleId ?? null}
                      menu={projectMenu(row)}
                      onUpgrade={
                        props.onOpenGameStudio && props.studioStatuses?.[row.project.id]?.state === 'upgrade'
                          ? () => props.onOpenGameStudio?.(row.project.id)
                          : undefined
                      }
                      renaming={renamingProject === row.project.id}
                      onRenamed={(name) => {
                        setRenamingProject(null);
                        if (!name || r.on || name === row.name) return;
                        if (row.named && !projectNames.has(row.project.id)) props.onRenameFolder(row.named, name);
                        else
                          setProjectName(row.project.id, name === (row.named?.name ?? row.project.name) ? null : name);
                      }}
                      onToggle={() => toggleProject(row.project.id)}
                      onOpenChat={props.onOpenChat}
                      onFocus={() => props.onFocusProject?.(row.project.id)}
                      onOpenHuddle={(h) => props.onOpenHuddle?.(h)}
                      onDeleteHuddle={props.onDeleteHuddle}
                      onDropChat={
                        props.onMoveProjectChat
                          ? (id) => {
                              const c = all.find((x) => x.id === id);
                              if (c && c.projectId !== row.project.id) setMoving({ chat: c, to: row.project.id });
                            }
                          : undefined
                      }
                      onPlace={(id, where) => placeProject(id, row.project.id, where)}
                    />
                  </Fragment>
                ))}
                {topFolders.length > 0 && (
                  <li className="tree-subhead" data-testid="sidebar-group-pinned">
                    <span>{shownRows.length ? 'Pinned folders' : 'Pinned'}</span>
                  </li>
                )}
                {topFolders.map((e) => (
                  <ChatFolder
                    key={`f${e.folder.id}`}
                    folder={e.folder}
                    inside={e.inside}
                    all={all}
                    rows={rows}
                    renaming={renaming === e.folder.id}
                    selectedChatId={selectedChatId}
                    activity={activity}
                    projectName={projectName}
                    onOpenChat={props.onOpenChat}
                    onToggle={() => !filtering && props.onToggleFolder(e.folder)}
                    onRename={(name) => props.onRenameFolder(e.folder, name)}
                    onRenamed={() => setRenaming(null)}
                    onColor={(c) => props.onColorFolder(e.folder, c)}
                    onAddTrio={() => props.onAddTrio(e.folder)}
                    onAddCrew={props.onAddCrew ? (crew) => props.onAddCrew!(e.folder, crew) : undefined}
                    onHuddle={() => props.onHuddle(e.folder)}
                    onNewTeam={
                      props.onNewTeam && (() => props.onNewTeam!(e.folder, mainProjectOf(e.inside) ?? undefined))
                    }
                    onGameStudio={(() => {
                      const main = mainProjectOf(e.inside);
                      return main !== null && props.onOpenGameStudio ? () => props.onOpenGameStudio?.(main) : undefined;
                    })()}
                    studioStatus={(() => {
                      const main = mainProjectOf(e.inside);
                      return main !== null ? (props.studioStatuses?.[main] ?? null) : null;
                    })()}
                    onFocus={(() => {
                      const main = mainProjectOf(e.inside);
                      return main !== null && props.onFocusProject ? () => props.onFocusProject?.(main) : undefined;
                    })()}
                    focusName={(() => {
                      const main = mainProjectOf(e.inside);
                      return main === null ? null : projectName(main);
                    })()}
                    claudeAccounts={props.claudeAccounts ?? []}
                    huddles={huddlesIn(e.folder.id)}
                    selectedHuddleId={props.selectedHuddleId ?? null}
                    onOpenHuddle={(h) => props.onOpenHuddle?.(h)}
                    onDeleteHuddle={props.onDeleteHuddle}
                    onNewSchedule={() => props.onNewSchedule?.(e.folder, e.inside)}
                    onDelete={() => props.onDeleteFolder(e.folder)}
                    onNewChat={() =>
                      props.onNewChat(
                        mainProjectOf(e.inside) ?? props.newChatProject?.id ?? null,
                        false,
                        null,
                        undefined,
                        undefined,
                        e.folder.id,
                      )
                    }
                    onPlaceChat={props.onPlaceChat}
                    onMoveFolder={props.onMoveFolder}
                    nextFolderId={folders[folders.findIndex((x) => x.id === e.folder.id) + 1]?.id ?? null}
                    pinned={pinnedFolders.has(e.folder.id)}
                    onPin={() => togglePin(e.folder.id)}
                  />
                ))}
                {(topFolders.length > 0 || shownRows.length > 0) && restFolders.length > 0 && (
                  <li className="tree-subhead" data-testid="sidebar-group-projects">
                    <span>{shownRows.length ? 'Folders' : 'Projects'}</span>
                  </li>
                )}
                {restFolders.map((e) => (
                  <ChatFolder
                    key={`f${e.folder.id}`}
                    folder={e.folder}
                    inside={e.inside}
                    all={all}
                    rows={rows}
                    renaming={renaming === e.folder.id}
                    selectedChatId={selectedChatId}
                    activity={activity}
                    projectName={projectName}
                    onOpenChat={props.onOpenChat}
                    onToggle={() => !filtering && props.onToggleFolder(e.folder)}
                    onRename={(name) => props.onRenameFolder(e.folder, name)}
                    onRenamed={() => setRenaming(null)}
                    onColor={(c) => props.onColorFolder(e.folder, c)}
                    onAddTrio={() => props.onAddTrio(e.folder)}
                    onAddCrew={props.onAddCrew ? (crew) => props.onAddCrew!(e.folder, crew) : undefined}
                    onHuddle={() => props.onHuddle(e.folder)}
                    onNewTeam={
                      props.onNewTeam && (() => props.onNewTeam!(e.folder, mainProjectOf(e.inside) ?? undefined))
                    }
                    onGameStudio={(() => {
                      const main = mainProjectOf(e.inside);
                      return main !== null && props.onOpenGameStudio ? () => props.onOpenGameStudio?.(main) : undefined;
                    })()}
                    studioStatus={(() => {
                      const main = mainProjectOf(e.inside);
                      return main !== null ? (props.studioStatuses?.[main] ?? null) : null;
                    })()}
                    onFocus={(() => {
                      const main = mainProjectOf(e.inside);
                      return main !== null && props.onFocusProject ? () => props.onFocusProject?.(main) : undefined;
                    })()}
                    focusName={(() => {
                      const main = mainProjectOf(e.inside);
                      return main === null ? null : projectName(main);
                    })()}
                    claudeAccounts={props.claudeAccounts ?? []}
                    huddles={huddlesIn(e.folder.id)}
                    selectedHuddleId={props.selectedHuddleId ?? null}
                    onOpenHuddle={(h) => props.onOpenHuddle?.(h)}
                    onDeleteHuddle={props.onDeleteHuddle}
                    onNewSchedule={() => props.onNewSchedule?.(e.folder, e.inside)}
                    onDelete={() => props.onDeleteFolder(e.folder)}
                    onNewChat={() =>
                      props.onNewChat(
                        mainProjectOf(e.inside) ?? props.newChatProject?.id ?? null,
                        false,
                        null,
                        undefined,
                        undefined,
                        e.folder.id,
                      )
                    }
                    onPlaceChat={props.onPlaceChat}
                    onMoveFolder={props.onMoveFolder}
                    nextFolderId={folders[folders.findIndex((x) => x.id === e.folder.id) + 1]?.id ?? null}
                    pinned={pinnedFolders.has(e.folder.id)}
                    onPin={() => togglePin(e.folder.id)}
                  />
                ))}
                {(folderEntries.length > 0 || shownRows.length > 0) && found.loose.length > 0 && (
                  <li className="tree-subhead" data-testid="sidebar-group-direct">
                    <span>Direct chats</span>
                  </li>
                )}
                {found.loose.map((c) => {
                  const e = { chat: c };
                  return (
                    <Fragment key={`c${e.chat.id}`}>
                      <li>
                        <ChatRow
                          chat={e.chat}
                          selected={selectedChatId === e.chat.id}
                          activity={activity[e.chat.id]}
                          onOpen={() => props.onOpenChat(e.chat.id)}
                          rows={rows}
                        />
                      </li>
                      {/* Its huddles (right-click Huddle), when it's in no folder to list them under. */}
                      {(props.huddles ?? [])
                        .filter((h) => h.folderId === 0 && h.chatId === e.chat.id)
                        .map((h) => (
                          <li key={`huddle-${h.id}`}>
                            <HuddleRow
                              huddle={h}
                              selected={props.selectedHuddleId === h.id}
                              onOpen={() => props.onOpenHuddle?.(h)}
                              onDelete={props.onDeleteHuddle ? () => props.onDeleteHuddle!(h) : undefined}
                            />
                          </li>
                        ))}
                    </Fragment>
                  );
                })}
                {all.length === 0 && <li className="hint">No chats yet. New chat starts one.</li>}
                {filtering && !shownRows.length && folderEntries.length === 0 && found.loose.length === 0 && (
                  <li className="hint" data-testid="sidebar-filter-none">
                    Nothing here has that name. {keys.palette} searches everything.
                  </li>
                )}
                <li>
                  <button
                    type="button"
                    className="row-main archived-link"
                    onClick={props.onOpenArchived}
                    title="Chats you archived: bring one back, or delete it for good"
                    data-testid="open-archived"
                  >
                    <Icon name="archive" size={14} />
                    <span className="label">Archived chats</span>
                  </button>
                </li>
              </ul>
            </Section>
          </div>
        </>
      )}

      {props.status}
      <div className="sidebar-footer">
        <div className="sidebar-footer-profile">
          <span className="profile">
            <span className="avatar" aria-hidden="true" data-testid="profile-avatar">
              {profile?.picture ? (
                <img className="recording-cover" src={profile.picture} alt="" />
              ) : (
                initial(profile?.name ? r.name(profile.name) : 'You')
              )}
            </span>
            <span className="profile-text">
              <span
                className="profile-name"
                title="You. Change your name and picture in Settings."
                data-testid="profile-name"
              >
                {profile?.name ? r.name(profile.name) : 'You'}
              </span>
              {props.usage}
            </span>
          </span>
          {version && (
            <span className="app-version" title={`Nightport ${version}`} data-testid="app-version">
              v{version}
            </span>
          )}
        </div>
        <div className="sidebar-footer-actions">
          {props.onOpenGetStarted && (
            <button
              type="button"
              className={`ghost sidebar-footer-btn ${props.getStartedOpen ? 'active' : ''}`}
              aria-current={props.getStartedOpen ? 'page' : undefined}
              title="Get started: what you have and who does what"
              onClick={props.onOpenGetStarted}
              data-testid="get-started-button"
            >
              <Icon name="sparkle" size={14} />
              <span>Get started</span>
            </button>
          )}
          {props.onOpenHelp && (
            <button
              type="button"
              className={`ghost sidebar-footer-btn ${props.helpOpen ? 'active' : ''}`}
              aria-current={props.helpOpen ? 'page' : undefined}
              title="Help: how to do anything here, step by step"
              onClick={props.onOpenHelp}
              data-testid="help-button"
            >
              <Icon name="book" size={14} />
              <span>Help</span>
            </button>
          )}
          <button
            type="button"
            className={`ghost sidebar-footer-btn ${props.settingsOpen ? 'active' : ''}`}
            aria-current={props.settingsOpen ? 'page' : undefined}
            title={`Settings (${keys.settings})`}
            onClick={props.onOpenSettings}
            data-testid="settings-button"
          >
            <Icon name="settings" size={14} />
            <span>Settings</span>
          </button>
        </div>
      </div>
    </nav>
  );
}

/**
 * Editing a folder, in one place under its row: its name (Enter or Done keeps it, Esc doesn't) and
 * its color (the palette, one of my own, or a new random one), which changes as I pick.
 */
function FolderEditor({
  folder,
  onColor,
  onDone,
}: {
  folder: ProjectFolder;
  onColor(color: string | null): void;
  onDone(name: string | null): void;
}) {
  const [name, setName] = useState(folder.name);
  const r = useRedactor();
  const done = () => onDone(name.trim() || null);
  return (
    <div
      className="folder-editor"
      role="group"
      aria-label={`Edit the ${r.name(folder.name)} folder`}
      data-testid={`folder-edit-${folder.id}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onDone(null);
        }
      }}
    >
      <input
        className="folder-edit-name"
        value={name}
        maxLength={80}
        aria-label="Folder name"
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') done();
        }}
        data-testid="folder-edit-name"
      />
      {/* The color shows only in the Brain (its lobe there), not in the sidebar. */}
      <span className="folder-colors-note">Color in the Brain</span>
      <FolderColorPicker folder={folder} onPick={onColor} />
      <div className="folder-edit-actions">
        <button type="button" className="small" onClick={done} data-testid="folder-edit-done">
          Done
        </button>
        <button type="button" className="ghost small" onClick={() => onDone(null)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** A folder's color: the palette, a color of my own, or a new random one. */
function FolderColorPicker({ folder, onPick }: { folder: ProjectFolder; onPick(color: string | null): void }) {
  const r = useRedactor();
  return (
    <div
      className="folder-colors"
      role="group"
      aria-label={`Color in the Brain for the ${r.name(folder.name)} folder`}
      data-testid={`folder-colors-${folder.id}`}
    >
      {FOLDER_COLORS.map((c, i) => (
        <button
          key={c}
          type="button"
          className="folder-color"
          style={{ background: c }}
          aria-label={`Color ${i + 1}`}
          aria-pressed={folder.color === c}
          autoFocus={folder.color === c}
          onClick={() => onPick(c)}
        />
      ))}
      <label className="folder-color custom" title="A color of your own">
        <input
          type="color"
          value={folder.color}
          aria-label="A color of your own"
          onChange={(e) => onPick(e.target.value)}
        />
      </label>
      <button type="button" className="ghost small" onClick={() => onPick(null)} title="Pick a new one at random">
        Random
      </button>
    </div>
  );
}

function MoveChatDialog({
  chat,
  initial,
  projects,
  cancel,
  move,
}: {
  chat: Chat;
  initial: number | null;
  projects: Project[];
  cancel(): void;
  move(id: number): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const r = useRedactor();
  const [to, setTo] = useState(initial);
  const options = projects.filter((p) => p.id !== chat.projectId);
  const target = options.find((p) => p.id === to);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="palette-backdrop confirm-backdrop"
      aria-labelledby="move-chat-title"
      onCancel={cancel}
      onClick={(e) => {
        if (e.target === e.currentTarget) cancel();
      }}
    >
      <div className="confirm">
        <h2 id="move-chat-title">Move {r.name(chat.title)} to another project?</h2>
        {options.length ? (
          <label>
            Destination project
            <Select
              data-testid="move-chat-target"
              style={{ display: 'block', width: '100%' }}
              value={target?.id ?? ''}
              onChange={(e) => setTo(Number(e.target.value))}
            >
              <option value="" disabled>
                Choose a project...
              </option>
              {options.map((p) => (
                <option key={p.id} value={p.id}>
                  {r.name(p.name)} ({r.path(p.path)})
                </option>
              ))}
            </Select>
          </label>
        ) : (
          <p>Add another project first.</p>
        )}
        {target && (
          <p className="mono" style={{ overflowWrap: 'anywhere' }}>
            {r.path(target.path)}
          </p>
        )}
        <p>
          The chat keeps its history and model. Its next message starts a fresh session in the selected folder with
          permissions reset to Ask first. Project files stay where they are.
        </p>
        {chat.listFolderId !== null && <p>The chat also leaves its current sidebar folder.</p>}
        <div className="confirm-actions">
          <button type="button" className="secondary" onClick={cancel}>
            Cancel
          </button>
          <button
            type="button"
            data-testid="move-chat-confirm"
            disabled={!target}
            onClick={() => target && move(target.id)}
          >
            Move chat
          </button>
        </div>
      </div>
    </dialog>
  );
}

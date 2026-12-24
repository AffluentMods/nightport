import { Fragment, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import type { Crew } from '../../electron/shared/profiles';
import type { Chat, Project, ProjectFolder, ProviderId, Schedule, HuddleSummary } from '../../electron/shared/types';
import { FOLDER_COLORS } from '../../electron/shared/types';
import { checkTrio, type TrioAccount } from '../../electron/chat/trio';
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
import { useTeams } from '../teams';

/** Drag payloads: a project or a folder, by id. */
/** A chat being dragged onto one of my folders, or back to the list. */
const CHAT_DRAG = 'application/x-nightport-chat';
/** One of my folders being dragged to a new place in the list. */
const FOLDER_DRAG = 'application/x-nightport-folder';

/** Where a drop lands on a row: just above it, just below it, or into it (a folder). */
type Where = 'before' | 'after' | 'into';

/** Above or below a row, by which half of it the pointer is over. */
const half = (e: DragEvent): Where => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return e.clientY < r.top + r.height / 2 ? 'before' : 'after';
};

/** When a chat last spoke (or was made, before its first message): the list's order. */
const lastActive = (c: Chat) => c.activeAt ?? c.createdAt;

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
export type ChatAction = 'rename' | 'star' | 'unstar' | 'reveal' | 'archive' | 'delete';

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
  /** A folder's Focus: project mode on the project most of its chats are in. */
  onFocusProject?(projectId: number): void;
  onOpenCrew?(): void;
  onOpenShip?(): void;
}

/** What the rows share: the right-click menu, and which chat's name is being typed. */
/** The project the sidebar is scoped to, and what it shows for it. */
export interface SidebarScope {
  project: Project;
  /** Its workspace profile's name (Mobile app, Game / Steam, ...), when it has one. */
  profileTitle: string | null;
  /** Ship / Store: only for a Mobile app or Game / Steam project. */
  ship: boolean;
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
    title: 'Assets: Project Assets, Vault & Store, and Create',
    testId: 'artwork-vault-button',
  },
  create: {
    icon: 'sparkle',
    label: 'Create',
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
    title: 'Search every chat and note (Ctrl+Shift+F)',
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
    label: 'Reminders',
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
}: {
  chat: Chat;
  selected: boolean;
  activity?: ChatActivity;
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
      className={`row chat-line ${selected ? 'selected' : ''} ${slot?.at ? `drop-${slot.at}` : ''} ${schedule ? 'schedule-line' : ''}`}
      draggable
      onDragStart={(e) => lift(e, CHAT_DRAG, chat.id)}
      {...slot?.props}
    >
      <button
        type="button"
        className={`row-main chat-row ${selected ? 'selected' : ''}`}
        aria-current={selected ? 'page' : undefined}
        aria-haspopup="menu"
        onContextMenu={menu}
        onKeyDown={(e) => {
          if (isMenuKey(e)) menu(e);
        }}
        title={`${r.name(chat.title)}\n${providerLabel} chat${chat.branch ? ` on branch ${r.name(chat.branch)}` : ''}${note ? `\nWorks in ${r.name(note)}` : ''}\nDrag it onto a folder to file it. Right-click for more.`}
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
  const label = h.topic.replace(/\s+/g, ' ').trim();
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
                  <span className="visually-hidden"> chats</span>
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
              ) : working === 0 && !open && some('unseen') ? (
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
          {inside.length === 0 && <li className="hint">Empty. Drag a chat here, or use a chat's menu.</li>}
          {inside.length > 0 && (
            <li className="visually-hidden">Works in {r.name(projectName(inside[0]!.projectId))}</li>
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
  onHuddle,
}: {
  scope: SidebarScope;
  chats: Chat[];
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
  onHuddle(folder: ProjectFolder): void;
}) {
  const r = useRedactor();
  const { profileById } = useProfilesStore();
  const huddleFolder = huddleFolderOf(chats, folders);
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
        <div className="scope-card">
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
            {scope.profileTitle && (
              <span className="scope-pill" data-testid="scope-profile">
                {scope.profileTitle}
              </span>
            )}
          </div>
          <span className="scope-sub">
            {[`${chats.length} ${chats.length === 1 ? 'agent' : 'agents'}`, branch ? r.name(branch) : null]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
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
                <span className="nav-count" data-testid={`${pg.testId}-count`}>
                  {pg.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <div className="sidebar-scroll">
        <section className="sidebar-section scoped-agents" data-testid="scoped-chats">
          <div className="section-title">
            <h2>Specialist agents</h2>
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
          <div className="scope-actions">
            <button
              type="button"
              className="small"
              title={`New chat in ${r.name(scope.project.name)} (Ctrl+N)`}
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
          </div>
        </section>
      </div>
    </>
  );
}

export function Sidebar(props: Props) {
  const profile = useProfile();
  const r = useRedactor();
  // Which Nightport this is, under Settings' button (the rest is in Settings > About this build).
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
  // Recording mode: a rename box would show the real name, so any open one is put away.
  const recordingOn = r.on;
  useEffect(() => {
    if (!recordingOn) return;
    setRenaming(null);
    setRenamingChat(null);
  }, [recordingOn]);
  const [recentsOpen, setRecentsOpen] = useKeptOpen('recents');
  const [favoritesOpen, setFavoritesOpen] = useKeptOpen('favorites');
  const context = useContextMenu();
  const rows: RowTools = {
    openMenu: context.open,
    scheduleOf: (id) => props.schedules?.get(id),
    renamingChat,
    renamed: (chat, title) => {
      setRenamingChat(null);
      if (title && title !== chat.title) props.onChatAction(chat, 'rename', title);
    },
    chatMenu: (c) => [
      {
        id: 'open',
        label: 'Open',
        icon: 'chevronRight',
        testId: 'chat-menu-open',
        run: () => props.onOpenChat(c.id),
      },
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
          if (f?.collapsed) props.onToggleFolder(f);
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
        testId: 'chat-menu-delete',
        run: () => props.onChatAction(c, 'delete'),
      },
    ],
  };
  const projectName = (id: number) => projects.find((p) => p.id === id)?.name ?? '';
  // The list, as Claude's: my folders and the chats not in one, by their latest message.
  const byActivity = (a: Chat, b: Chat) => lastActive(b).localeCompare(lastActive(a)) || b.id - a.id;
  const known = new Set(folders.map((f) => f.id));
  const loose = all.filter((c) => c.listFolderId === null || !known.has(c.listFolderId)).sort(byActivity);
  // In a folder: my order (one not placed yet first), then the latest.
  const inFolder = (id: number) =>
    all
      .filter((c) => c.listFolderId === id)
      .sort((a, b) => (a.listOrd ?? -Infinity) - (b.listOrd ?? -Infinity) || byActivity(a, b));
  // Folders I pinned, kept on this computer.
  const [pinnedFolders, setPinnedFolders] = useState<Set<number>>(() => {
    try {
      return new Set((JSON.parse(localStorage.getItem(PINNED_FOLDERS_KEY) ?? '[]') as unknown[]).map(Number));
    } catch {
      return new Set();
    }
  });
  const togglePin = (id: number) =>
    setPinnedFolders((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      localStorage.setItem(PINNED_FOLDERS_KEY, JSON.stringify([...next]));
      return next;
    });
  // Pinned folders sit on top; the rest keep the order I dragged them into (a new one at the top).
  // A folder at work stays where it is (its whole row turns blue instead), so the order never jumps.
  // Then the chats in no folder, latest first, under their own heading so they never look like part
  // of the last open folder.
  const folderEntries = folders.map((f) => ({ folder: f, inside: inFolder(f.id) }));
  const topFolders = folderEntries.filter((e) => pinnedFolders.has(e.folder.id));
  const restFolders = folderEntries.filter((e) => !topFolders.includes(e));
  const outDrop = useDropTarget([CHAT_DRAG], (_t, id) => {
    const moving = all.find((c) => c.id === id);
    if (moving && moving.listFolderId !== null) props.onMoveChat(moving, null);
  });

  // A folder made a moment ago gets its name typed right away.
  const lastFolders = useRef(folders.map((f) => f.id));
  useEffect(() => {
    const added = folders.find((f) => !lastFolders.current.includes(f.id));
    lastFolders.current = folders.map((f) => f.id);
    if (added && added.name === 'New folder' && !r.on) setRenaming(added.id);
  }, [folders]); // eslint-disable-line react-hooks/exhaustive-deps

  const newChatHere = props.newChatProject;
  const scope = props.scope ?? null;
  return (
    <nav className="sidebar" data-testid="sidebar" aria-label="Projects and chats">
      {context.menu}
      {props.top}
      {scope ? (
        <ScopedBody
          scope={scope}
          chats={all.filter((c) => c.projectId === scope.project.id).sort(byActivity)}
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
          onHuddle={props.onHuddle}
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
                    ? `New chat in ${r.name(newChatHere.name)} (Ctrl+N)`
                    : 'New chat, not in a project (Ctrl+N)'
                }
                onClick={() => props.onNewChat(newChatHere?.id ?? null, false, null)}
                data-testid="nav-new-chat"
              >
                <Icon name="plus" />
                New chat
              </button>
              {props.onNewHivemind && (
                <button
                  type="button"
                  className="nav-item nav-hivemind"
                  title="New Hivemind: choose a project folder and which AIs to include"
                  onClick={() => props.onNewHivemind?.()}
                  data-testid="nav-new-hivemind"
                >
                  <Icon name="sparkle" />
                  Hivemind
                </button>
              )}
            </div>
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
                    title={info.title}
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
              title="Recents"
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
              <ul className="tree chat-list" {...outDrop.props}>
                {topFolders.length > 0 && (
                  <li className="tree-subhead" data-testid="sidebar-group-pinned">
                    <span>Pinned</span>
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
                    onToggle={() => props.onToggleFolder(e.folder)}
                    onRename={(name) => props.onRenameFolder(e.folder, name)}
                    onRenamed={() => setRenaming(null)}
                    onColor={(c) => props.onColorFolder(e.folder, c)}
                    onAddTrio={() => props.onAddTrio(e.folder)}
                    onAddCrew={props.onAddCrew ? (crew) => props.onAddCrew!(e.folder, crew) : undefined}
                    onHuddle={() => props.onHuddle(e.folder)}
                    onNewTeam={
                      props.onNewTeam && (() => props.onNewTeam!(e.folder, mainProjectOf(e.inside) ?? undefined))
                    }
                    onFocus={(() => {
                      const main = mainProjectOf(e.inside);
                      return main !== null && props.onFocusProject ? () => props.onFocusProject?.(main) : undefined;
                    })()}
                    focusName={(() => {
                      const main = mainProjectOf(e.inside);
                      return main === null ? null : projectName(main);
                    })()}
                    claudeAccounts={props.claudeAccounts ?? []}
                    huddles={(props.huddles ?? []).filter((h) => h.folderId === e.folder.id)}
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
                {topFolders.length > 0 && restFolders.length > 0 && (
                  <li className="tree-subhead" data-testid="sidebar-group-projects">
                    <span>Projects</span>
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
                    onToggle={() => props.onToggleFolder(e.folder)}
                    onRename={(name) => props.onRenameFolder(e.folder, name)}
                    onRenamed={() => setRenaming(null)}
                    onColor={(c) => props.onColorFolder(e.folder, c)}
                    onAddTrio={() => props.onAddTrio(e.folder)}
                    onAddCrew={props.onAddCrew ? (crew) => props.onAddCrew!(e.folder, crew) : undefined}
                    onHuddle={() => props.onHuddle(e.folder)}
                    onNewTeam={
                      props.onNewTeam && (() => props.onNewTeam!(e.folder, mainProjectOf(e.inside) ?? undefined))
                    }
                    onFocus={(() => {
                      const main = mainProjectOf(e.inside);
                      return main !== null && props.onFocusProject ? () => props.onFocusProject?.(main) : undefined;
                    })()}
                    focusName={(() => {
                      const main = mainProjectOf(e.inside);
                      return main === null ? null : projectName(main);
                    })()}
                    claudeAccounts={props.claudeAccounts ?? []}
                    huddles={(props.huddles ?? []).filter((h) => h.folderId === e.folder.id)}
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
                {folders.length > 0 && loose.length > 0 && (
                  <li className="tree-subhead" data-testid="sidebar-group-direct">
                    <span>Direct chats</span>
                  </li>
                )}
                {loose.map((c) => {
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
          <button
            type="button"
            className={`ghost sidebar-footer-btn ${props.settingsOpen ? 'active' : ''}`}
            aria-current={props.settingsOpen ? 'page' : undefined}
            title="Settings (Ctrl+,)"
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

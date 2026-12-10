import { Fragment, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import type { Crew } from '../../electron/shared/profiles';
import type { Chat, Project, ProjectFolder, ProviderId, Schedule, HuddleSummary } from '../../electron/shared/types';
import { FOLDER_COLORS } from '../../electron/shared/types';
import { checkTrio, type TrioAccount } from '../../electron/chat/trio';
import { Icon, MODEL_NAMES, ModelIcon, type IconName } from './Icon';
import { ProfileGlyph } from './ProfileGlyph';
import { useProfilesStore } from '../public-ui/profilesStore';
import { Menu, type MenuItem } from './Menu';
import { isMenuKey, useContextMenu } from './ContextMenu';
import { initial, useProfile } from '../profile';
import { api, unwrap } from '../api';
import { groupRooms, roomLead, type FolderItem } from '../rooms';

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
    provider: ProviderId,
    claudeAccount?: string,
    title?: string,
    folderId?: number | null,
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
}

/** What the rows share: the right-click menu, and which chat's name is being typed. */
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
    label: 'Team routing',
    title: "Each project's goal, budget and routed team, your plans' usage, roles and model order",
    testId: 'orchestrator-button',
  },
  artwork: {
    icon: 'image',
    label: 'Assets',
    title: 'All project assets, Asset Vault, and Create Studio',
    testId: 'artwork-vault-button',
  },
  create: {
    icon: 'sparkle',
    label: 'Create Studio',
    title: 'Tripo3D, Meshy, ElevenLabs, and local ComfyUI with spend caps and approval dialogs',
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
    title: 'Search every chat and note (Ctrl+F)',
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

/** A name being typed in place (a new or renamed folder). Enter or leaving the box saves; Esc cancels. */
function NameInput({ initial, label, onDone }: { initial: string; label: string; onDone(name: string | null): void }) {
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
    onDone(name && name.trim() ? name.trim().slice(0, 80) : null);
  };
  return (
    <input
      ref={input}
      className="text-input name-input"
      aria-label={label}
      value={value}
      maxLength={80}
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
}: {
  chat: Chat;
  selected: boolean;
  activity?: ChatActivity;
  /** A second, quieter line of context (the project, in Favorites and Recents). */
  note?: string;
  onOpen(): void;
  rows: RowTools;
  /** Drops above or below this chat (in a folder: my order). */
  slot?: { at: Where | null; props: ReturnType<typeof useSlot>['props'] };
}) {
  const { profileById } = useProfilesStore();
  if (rows.renamingChat === chat.id && note === undefined)
    return <NameInput initial={chat.title} label="Chat name" onDone={(t) => rows.renamed(chat, t)} />;
  const chatProfile = chat.provider === 'api' && chat.profileId ? (profileById.get(chat.profileId) ?? null) : null;
  const providerLabel = chatProfile ? chatProfile.name : MODEL_NAMES[chat.provider];
  const menu = (e: React.MouseEvent | React.KeyboardEvent) =>
    rows.openMenu(e, `Chat ${chat.title}`, rows.chatMenu(chat));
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
        title={`${chat.title}\n${providerLabel} chat${chat.branch ? ` on branch ${chat.branch}` : ''}${note ? `\nWorks in ${note}` : ''}\nDrag it onto a folder to file it. Right-click for more.`}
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
        <span className="label">{chat.title}</span>
        {schedule && (
          <span
            className={`schedule-next ${schedule.enabled ? '' : 'paused'}`}
            title={`Next run: ${new Date(schedule.nextRunAt).toLocaleString()}`}
          >
            {nextWords(schedule)}
          </span>
        )}
        {note && <span className="row-note">{note}</span>}
        <span className="visually-hidden">, {providerLabel}</span>
        {chat.worktreePath && (
          <span title={`Worktree on branch ${chat.branch ?? ''}`}>
            <Icon name="branch" size={13} />
            <span className="visually-hidden">, worktree</span>
          </span>
        )}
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
          label={`More for ${chat.title}`}
          items={rows.chatMenu(chat)}
          testId={note === undefined ? `chat-actions-${chat.id}` : undefined}
        />
      </span>
    </div>
  );
}

/**
 * A room: a folder's chats that are the same work on different models, as one row (rooms.ts).
 * Its name opens the one I was in last; each face opens that model's chat (right-click for its
 * menu, drag it like a chat row) with its own working or waiting dot. The chevron shows them as
 * ordinary rows.
 */
function RoomRow({
  room,
  selectedChatId,
  activity,
  rows,
  open,
  onToggle,
  onOpenChat,
}: {
  room: Extract<FolderItem, { kind: 'room' }>;
  selectedChatId: number | null;
  activity: Record<number, ChatActivity>;
  rows: RowTools;
  open: boolean;
  onToggle(): void;
  onOpenChat(chatId: number): void;
}) {
  const { profileById } = useProfilesStore();
  const lead = roomLead(room.chats, selectedChatId);
  const selected = room.chats.some((c) => c.id === selectedChatId);
  const nameOf = (c: Chat) => {
    const p = c.provider === 'api' && c.profileId ? profileById.get(c.profileId) : null;
    return p ? p.name : MODEL_NAMES[c.provider];
  };
  const some = (k: 'busy' | 'waiting' | 'unseen' | 'background') => room.chats.some((c) => activity[c.id]?.[k]);
  const first = room.chats[0]!.id;
  return (
    <div className={`row chat-line room-line ${selected ? 'selected' : ''}`}>
      <span className="room-faces" role="group" aria-label={`${room.title}: one chat per model`}>
        {room.chats.map((c) => {
          const a = activity[c.id];
          const profile = c.provider === 'api' && c.profileId ? (profileById.get(c.profileId) ?? null) : null;
          const state = a?.waiting
            ? 'waiting'
            : a?.busy
              ? 'busy'
              : a?.background
                ? 'background'
                : a?.unseen
                  ? 'unseen'
                  : '';
          const menu = (e: React.MouseEvent | React.KeyboardEvent) =>
            rows.openMenu(e, `Chat ${c.title}`, rows.chatMenu(c));
          return (
            <button
              key={c.id}
              type="button"
              className={`room-face ${c.id === selectedChatId ? 'on' : ''}`}
              aria-current={c.id === selectedChatId ? 'page' : undefined}
              aria-label={`${c.title} on ${nameOf(c)}${state ? `, ${state === 'busy' ? 'working' : state === 'waiting' ? 'waiting for your OK' : state === 'unseen' ? 'finished, not opened yet' : 'running in the background'}` : ''}`}
              title={`${c.title} on ${nameOf(c)}`}
              draggable
              onDragStart={(e) => lift(e, CHAT_DRAG, c.id)}
              onClick={() => onOpenChat(c.id)}
              onContextMenu={menu}
              onKeyDown={(e) => {
                if (isMenuKey(e)) menu(e);
              }}
              data-testid={open ? undefined : `chat-${c.id}`}
            >
              {profile ? (
                <ProfileGlyph icon={profile.icon} color={profile.color} size={14} />
              ) : (
                <ModelIcon provider={c.provider} account={c.claudeAccount} size={14} />
              )}
              {state && (
                <span
                  className={`room-face-dot ${state}`}
                  aria-hidden="true"
                  data-testid={
                    open
                      ? undefined
                      : state === 'busy' || state === 'waiting' || state === 'unseen'
                        ? `${state}-${c.id}`
                        : undefined
                  }
                />
              )}
            </button>
          );
        })}
      </span>
      <button
        type="button"
        className={`row-main chat-row room-row ${selected ? 'selected' : ''}`}
        aria-current={selected ? 'page' : undefined}
        title={`${room.title}: ${room.chats.map(nameOf).join(', ')}. Opens ${nameOf(lead)}, the one you were in last; a face opens that model.`}
        onClick={() => onOpenChat(lead.id)}
        data-testid={`room-${first}`}
      >
        <span className="label">{room.title}</span>
        {!open && some('waiting') ? (
          <span className="visually-hidden">, one is waiting for your OK</span>
        ) : !open && some('busy') ? (
          <span className="visually-hidden">, one is working</span>
        ) : null}
      </button>
      <button
        type="button"
        className="room-toggle"
        aria-expanded={open}
        aria-label={open ? `Show ${room.title} as one row` : `Show ${room.title}'s chats`}
        title={open ? 'Show as one row' : 'Show its chats'}
        onClick={onToggle}
        data-testid={`room-toggle-${first}`}
      >
        <Icon name="chevronRight" size={13} className={open ? 'room-toggle-open' : ''} />
      </button>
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
  const state = h.status === 'running' ? (h.paused ? 'paused' : 'running') : `${HUDDLE_WORDS[h.status]} ${time}`;
  return (
    <div className={`row chat-line schedule-line huddle-line ${selected ? 'selected' : ''}`}>
      <button
        type="button"
        className={`row-main chat-row ${selected ? 'selected' : ''}`}
        aria-current={selected ? 'page' : undefined}
        title={`Huddle: ${label.slice(0, 200)} (${HUDDLE_WORDS[h.status]}, started ${time})`}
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
  onNewHivemind,
  onAddCrew,
  onHuddle,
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
  onNewHivemind?(): void;
  onAddCrew?(crew: Crew): void;
  onHuddle(): void;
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
}) {
  const [editing, setEditing] = useState(false);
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
  // Rooms I've opened out into their chats, kept per folder across restarts.
  const roomsKey = `nightport:rooms-open:${f.id}`;
  const [openRooms, setOpenRooms] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(roomsKey) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  const toggleRoom = (key: string) =>
    setOpenRooms((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      localStorage.setItem(roomsKey, JSON.stringify([...next]));
      return next;
    });
  const some = (k: 'busy' | 'waiting' | 'unseen' | 'background') => inside.some((c) => activity[c.id]?.[k]);
  const { crews, edition } = useProfilesStore();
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
    {
      id: 'edit',
      label: 'Edit folder',
      hint: 'name and color',
      icon: 'pencil',
      testId: `edit-folder-${f.id}`,
      run: () => setEditing(true),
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
        className={`row folder-row ${drop.at ? 'drop-into' : ''}`}
        draggable={!renaming}
        onDragStart={(e) => lift(e, FOLDER_DRAG, f.id)}
        {...drop.props}
      >
        {renaming ? (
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
          <button
            type="button"
            className="row-main"
            aria-expanded={open}
            title={`${f.name}: ${inside.length} chat${inside.length === 1 ? '' : 's'}. Drag chats here to file them; drag the folder to move it.`}
            onClick={onToggle}
            onContextMenu={(e) => rows.openMenu(e, `More for the ${f.name} folder`, items)}
            onKeyDown={(e) => {
              if (isMenuKey(e)) rows.openMenu(e, `More for the ${f.name} folder`, items);
            }}
            data-testid={`folder-toggle-${f.id}`}
          >
            <span className="folder-icon" aria-hidden="true">
              <Icon name="folder" size={14} />
            </span>
            <span className="label">{f.name}</span>
            <span className="chevron folder-chevron" aria-hidden="true">
              <Icon name="chevronRight" size={14} />
            </span>
            {!open && inside.length > 0 && (
              <span className="row-meta">
                {inside.length}
                <span className="visually-hidden"> chats</span>
              </span>
            )}
            {!open && some('waiting') ? (
              <span
                className="dot waiting"
                title="A chat here is waiting for your OK"
                aria-label="A chat here is waiting for your OK"
              />
            ) : !open && some('busy') ? (
              <span className="dot busy" title="A chat here is working" aria-label="A chat here is working" />
            ) : !open && some('background') ? (
              <span
                className="dot background"
                title="A chat here has subagents or commands running in the background"
                aria-label="A chat here has subagents or commands running in the background"
              />
            ) : !open && some('unseen') ? (
              <span
                className="dot unseen"
                title="A chat here finished while you were elsewhere"
                aria-label="A chat here finished, not opened yet"
              />
            ) : null}
          </button>
        )}
        <span className="row-action">
          <Menu label={`More for the ${f.name} folder`} testId={`folder-menu-${f.id}`} items={items} />
        </span>
      </div>
      {editing && (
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
          {groupRooms(inside, (c) => !!rows.scheduleOf(c.id)).map((item) => {
            const chatLine = (c: Chat) => (
              <FolderChatRow
                chat={c}
                selected={selectedChatId === c.id}
                activity={activity[c.id]}
                onOpen={() => onOpenChat(c.id)}
                rows={rows}
                onDrop={(id, w) => {
                  const moving = all.find((x) => x.id === id);
                  if (moving && id !== c.id) onPlaceChat(moving, f.id, beforeFor(c, w, id));
                }}
              />
            );
            if (item.kind === 'chat') return <li key={item.chat.id}>{chatLine(item.chat)}</li>;
            // Renaming one of its chats shows them, so the name box has a row to sit in.
            const shown = openRooms.has(item.key) || item.chats.some((c) => rows.renamingChat === c.id);
            return (
              <li key={`room-${item.key}`} className="room-group">
                <RoomRow
                  room={item}
                  selectedChatId={selectedChatId}
                  activity={activity}
                  rows={rows}
                  open={shown}
                  onToggle={() => toggleRoom(item.key)}
                  onOpenChat={onOpenChat}
                />
                {shown && (
                  <ul className="tree nested room-chats">
                    {item.chats.map((c) => (
                      <li key={c.id}>{chatLine(c)}</li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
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
          {inside.length > 0 && <li className="visually-hidden">Works in {projectName(inside[0]!.projectId)}</li>}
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

export function Sidebar(props: Props) {
  const profile = useProfile();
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
  const [recentsOpen, setRecentsOpen] = useState(true);
  const [favoritesOpen, setFavoritesOpen] = useState(true);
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
        icon: 'pencil',
        testId: 'chat-menu-rename',
        run: () => {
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
              label: 'Distill to a card',
              icon: 'notes' as const,
              testId: 'chat-menu-distill',
              run: () => props.onDistillChat?.(c),
            },
          ]
        : []),
      {
        id: 'new-here',
        label: `New chat in ${projectName(c.projectId) || 'this folder'}`,
        icon: 'plus',
        separatorBefore: true,
        testId: 'chat-menu-new-here',
        run: () =>
          props.onNewChat(
            c.projectId,
            false,
            c.provider === 'gemini' ? 'claude' : c.provider,
            c.claudeAccount ?? undefined,
            undefined,
            c.listFolderId,
          ),
      },
      {
        id: 'worktree',
        label: 'New worktree chat here',
        icon: 'branch',
        testId: 'chat-menu-worktree',
        run: () =>
          props.onNewChat(
            c.projectId,
            true,
            c.provider === 'gemini' ? 'claude' : c.provider,
            c.claudeAccount ?? undefined,
            undefined,
            c.listFolderId,
          ),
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
  // My folders first, in the order I dragged them into (a new one at the top), then the chats in
  // no folder, latest first.
  const entries = [
    ...folders.map((f) => ({ kind: 'folder' as const, folder: f, inside: inFolder(f.id) })),
    ...loose.map((c) => ({ kind: 'chat' as const, chat: c })),
  ];
  const outDrop = useDropTarget([CHAT_DRAG], (_t, id) => {
    const moving = all.find((c) => c.id === id);
    if (moving && moving.listFolderId !== null) props.onMoveChat(moving, null);
  });

  // A folder made a moment ago gets its name typed right away.
  const lastFolders = useRef(folders.map((f) => f.id));
  useEffect(() => {
    const added = folders.find((f) => !lastFolders.current.includes(f.id));
    lastFolders.current = folders.map((f) => f.id);
    if (added && added.name === 'New folder') setRenaming(added.id);
  }, [folders]);

  const newChatHere = props.newChatProject;
  return (
    <nav className="sidebar" data-testid="sidebar" aria-label="Projects and chats">
      {context.menu}
      {props.top}
      <div className="sidebar-header">
        <div className="sidebar-primary-row">
          <button
            type="button"
            className="nav-item nav-primary"
            title={newChatHere ? `New chat in ${newChatHere.name} (Ctrl+N)` : 'New chat, not in a project (Ctrl+N)'}
            onClick={() => props.onNewChat(newChatHere?.id ?? null, false, 'claude')}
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
        {props.pages.map(({ page, count, pressed }) => {
          const info = PAGE_INFO[page];
          const active = pressed ?? (props.current === page || (page === 'handoffs' && props.current === 'handoff'));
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
        })}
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
            {entries.map((e) =>
              e.kind === 'folder' ? (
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
                  onNewHivemind={props.onNewHivemind ? () => props.onNewHivemind?.(e.folder) : undefined}
                  onAddCrew={props.onAddCrew ? (crew) => props.onAddCrew!(e.folder, crew) : undefined}
                  onHuddle={() => props.onHuddle(e.folder)}
                  claudeAccounts={props.claudeAccounts ?? []}
                  huddles={(props.huddles ?? []).filter((h) => h.folderId === e.folder.id)}
                  selectedHuddleId={props.selectedHuddleId ?? null}
                  onOpenHuddle={(h) => props.onOpenHuddle?.(h)}
                  onDeleteHuddle={props.onDeleteHuddle}
                  onNewSchedule={() => props.onNewSchedule?.(e.folder, e.inside)}
                  onDelete={() => props.onDeleteFolder(e.folder)}
                  onNewChat={() =>
                    props.onNewChat(
                      props.newChatProject?.id ?? null,
                      false,
                      'claude',
                      undefined,
                      undefined,
                      e.folder.id,
                    )
                  }
                  onPlaceChat={props.onPlaceChat}
                  onMoveFolder={props.onMoveFolder}
                  nextFolderId={folders[folders.findIndex((x) => x.id === e.folder.id) + 1]?.id ?? null}
                />
              ) : (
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
              ),
            )}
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

      {props.status}
      <div className="sidebar-footer">
        <span className="profile">
          <span className="avatar" aria-hidden="true" data-testid="profile-avatar">
            {profile?.picture ? <img src={profile.picture} alt="" /> : initial(profile?.name ?? 'You')}
          </span>
          <span className="profile-text">
            <span
              className="profile-name"
              title="You. Change your name and picture in Settings."
              data-testid="profile-name"
            >
              {profile?.name ?? 'You'}
            </span>
            {props.usage}
          </span>
        </span>
        <button
          type="button"
          className={`ghost icon-only ${props.settingsOpen ? 'active' : ''}`}
          aria-label="Settings"
          aria-current={props.settingsOpen ? 'page' : undefined}
          title="Settings (Ctrl+,)"
          onClick={props.onOpenSettings}
          data-testid="settings-button"
        >
          <Icon name="settings" />
        </button>
        {version && (
          <span className="app-version" title={`Nightport ${version}`} data-testid="app-version">
            v{version}
          </span>
        )}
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
  const done = () => onDone(name.trim() || null);
  return (
    <div
      className="folder-editor"
      role="group"
      aria-label={`Edit the ${folder.name} folder`}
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
  return (
    <div
      className="folder-colors"
      role="group"
      aria-label={`Color in the Brain for the ${folder.name} folder`}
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

// The sidebar's list of projects: one row each, opened through the chat that leads it, with the rest
// of its chats behind the arrow. Only how the sidebar shows them: no chat, folder or project changes,
// and my folders are all still there in the other view. No React here.
import type { Chat, HuddleSummary, Project, ProjectFolder, Team } from '../electron/shared/types';
import type { StudioStatus } from '../electron/shared/game-studio';
import { leadOfProject } from '../electron/shared/project-lead';
import { groupRooms } from './rooms';
import { matcher } from './sidebar-filter';

export interface ProjectRow {
  project: Project;
  /** What I call it: my folder's name when all its filed chats are in one that is only for it, else its own. */
  name: string;
  /** The folder that name is from. */
  named: ProjectFolder | null;
  /** My folders its chats are in. */
  folders: ProjectFolder[];
  /** Its chats: the one that leads first, then as I ordered them in their folders, then the latest. */
  chats: Chat[];
  lead: Chat | null;
  pinned: boolean;
}

/** The chat its workspace setup made the lead. */
export const studioLead = (status: Pick<StudioStatus, 'members'> | null | undefined): number | null =>
  status?.members.find((m) => m.roleId === 'studio-lead')?.chatId ?? null;

const lastActive = (c: Chat) => c.activeAt ?? c.createdAt;
export const byActivity = (a: Chat, b: Chat) => lastActive(b).localeCompare(lastActive(a)) || b.id - a.id;

/** Every project of mine with a chat in it. "Chats" is no project: its chats stay as they are listed now. */
export function projectRows({
  projects,
  folders,
  chats,
  teams,
  statuses,
  pinnedFolders,
  order,
  alone,
}: {
  projects: readonly Project[];
  /** In my order. */
  folders: readonly ProjectFolder[];
  chats: Record<number, readonly Chat[]>;
  teams: readonly Pick<Team, 'projectId' | 'leadChatId'>[];
  statuses?: Record<number, Pick<StudioStatus, 'members'>>;
  pinnedFolders: ReadonlySet<number>;
  /** Projects as I dragged them; none until I did. */
  order: readonly number[];
  /** A schedule, which never stands with the same work on other models. */
  alone?(c: Chat): boolean;
}): ProjectRow[] {
  const place = new Map(folders.map((f, i) => [f.id, i]));
  /** Folders with chats of more than one project: their name says nothing about either. */
  const owner = new Map<number, number | null>();
  for (const c of Object.values(chats).flat())
    if (c.listFolderId !== null && place.has(c.listFolderId))
      owner.set(
        c.listFolderId,
        !owner.has(c.listFolderId) || owner.get(c.listFolderId) === c.projectId ? c.projectId : null,
      );
  const at = (c: Chat) => (c.listFolderId === null ? undefined : place.get(c.listFolderId)) ?? Infinity;
  const rows = projects.flatMap((project): ProjectRow[] => {
    const mine = chats[project.id] ?? [];
    if (project.general || !mine.length) return [];
    const lead = leadOfProject(project, mine, teams, studioLead(statuses?.[project.id]));
    const inOrder = mine.slice().sort(
      (a, b) =>
        // Two that are in no folder are at the same place: Infinity less itself is no number.
        (at(a) === at(b) ? 0 : at(a) - at(b)) ||
        (a.listOrd === b.listOrd ? 0 : (a.listOrd ?? -Infinity) - (b.listOrd ?? -Infinity)) ||
        byActivity(a, b),
    );
    const together = groupRooms(inOrder, alone).flatMap((i) => (i.kind === 'chat' ? [i.chat] : i.chats));
    const its = folders.filter((f) => mine.some((c) => c.listFolderId === f.id));
    const named = its.length === 1 && owner.get(its[0]!.id) === project.id ? its[0]! : null;
    return [
      {
        project,
        name: named?.name ?? project.name,
        named,
        folders: its,
        chats: lead ? [lead, ...together.filter((c) => c.id !== lead.id)] : together,
        lead,
        pinned: Boolean(project.pinned) || (named !== null && pinnedFolders.has(named.id)),
      },
    ];
  });
  const dragged = new Map(order.map((id, i) => [id, i]));
  // One that came after I last dragged them stands at the top, as a new folder does. Until I drag one,
  // they stand as my folders do.
  const rank = (r: ProjectRow) =>
    order.length
      ? (dragged.get(r.project.id) ?? -1)
      : Math.min(...r.folders.map((f) => place.get(f.id)!), Number.MAX_SAFE_INTEGER);
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => Number(b.r.pinned) - Number(a.r.pinned) || rank(a.r) - rank(b.r) || a.i - b.i)
    .map(({ r }) => r);
}

/**
 * The rows for the words in the filter, each with the chats of it to show. A project whose name has them
 * all (or a folder of it) keeps every chat; else only the chats that have them stay.
 */
export function filterProjectRows(
  query: string,
  rows: readonly ProjectRow[],
  keep: (c: Chat) => boolean,
): { row: ProjectRow; shown: Chat[] }[] {
  const has = matcher(query);
  return rows.flatMap((row) => {
    const all = [row.name, row.project.name, ...row.folders.map((f) => f.name)].some(has);
    const shown = row.chats.filter((c) => keep(c) && (all || has(c.title) || has(c.teamRoleName ?? '')));
    return shown.length ? [{ row, shown }] : [];
  });
}

/**
 * The projects a huddle stands under: those of the chats taking part, wherever they are filed. When none of
 * them is there any more, those with a chat in its folder, if that folder is [away] from the list itself.
 */
export function rowsOfHuddle(
  h: Pick<HuddleSummary, 'folderId' | 'chatId' | 'members'>,
  rows: readonly ProjectRow[],
  away: ReadonlySet<number>,
): ProjectRow[] {
  const its = h.chatId === null ? (h.members ?? []) : [h.chatId];
  const mine = rows.filter((row) => row.chats.some((c) => its.includes(c.id)));
  if (mine.length || !away.has(h.folderId)) return mine;
  return rows.filter((row) => row.chats.some((c) => c.listFolderId === h.folderId));
}

/** The list with one id moved just before another, or last. */
export function movedBefore(ids: readonly number[], id: number, beforeId: number | null): number[] {
  if (id === beforeId) return [...ids];
  const rest = ids.filter((x) => x !== id);
  const at = beforeId === null ? -1 : rest.indexOf(beforeId);
  return at < 0 ? [...rest, id] : [...rest.slice(0, at), id, ...rest.slice(at)];
}

// Whether the skills for Roblox games are there for a chat. They are in no list until Roblox support is on for the
// chat's project and what lies there is still the game I said yes to, in the project's folder and in the chat's own
// copy of it. Asked anew each time, so turning it off or another game in the folder holds from the next message or
// search on, in chats that were already open too. A project it was never turned on for costs a look at the settings:
// none of its files is read. Reads only the database and the game's marker, as the stdio server uses it as well: no
// Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import { detectGame } from '../games/detect';
import { ROBLOX_SETTING, robloxOn, stillThatGame, toRecord } from '../roblox/capabilities';

/** Who asks: a chat, or a project when no chat is known. */
export interface SkillScope {
  projectId: number;
  chatId?: number;
}

const settingsOf = (db: DatabaseSync) => ({
  getSetting: <T>(key: string, fallback: T): T => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : fallback;
  },
});

/** The game's folder in this one; null when the game there is another engine's. */
function robloxDir(dir: string): string | null {
  const game = detectGame(dir);
  return game && game.engine !== 'roblox' ? null : (game?.dir ?? dir);
}

/** Whether this chat has the skills for Roblox games now. Anything that can't be read means no. */
export function hasRobloxSkills(db: DatabaseSync, scope: SkillScope): boolean {
  try {
    let { projectId } = scope;
    let copy: string | null = null;
    if (scope.chatId !== undefined) {
      // The chat's project as it is now: it may have moved since its session began.
      const chat = db.prepare('SELECT project_id, worktree_path FROM chats WHERE id = ?').get(scope.chatId) as
        | { project_id: number; worktree_path: string | null }
        | undefined;
      if (!chat) return false;
      projectId = chat.project_id;
      copy = chat.worktree_path;
    }
    const record = robloxOn(settingsOf(db), projectId);
    if (!record) return false;
    const project = db.prepare('SELECT path FROM projects WHERE id = ?').get(projectId) as { path: string } | undefined;
    const own = project ? robloxDir(project.path) : null;
    const at = copy === null ? own : robloxDir(copy);
    return own !== null && at !== null && stillThatGame(record, own, at).why === null;
  } catch {
    return false;
  }
}

/** The projects that have them now. The Skills page, which is about no project, shows them when there are any. */
export function robloxSkillProjects(db: DatabaseSync): number[] {
  try {
    const raw = settingsOf(db).getSetting<unknown>(ROBLOX_SETTING, []);
    const on = Array.isArray(raw) ? raw.map(toRecord).filter((r) => r?.on) : [];
    return on.map((r) => r!.projectId).filter((projectId) => hasRobloxSkills(db, { projectId }));
  } catch {
    return [];
  }
}

// Which place in Roblox Studio is a chat's own: the game its project was turned on for, built from the folder the chat
// works in. Says for one open window whether that is what it shows, and if not, why. Reads only the settings, the
// project file and the marker, each time anew. Asks nothing of Studio and writes nothing. No Electron imports.
import { realpathSync } from 'node:fs';
import { detectGame } from '../games/detect';
import { robloxOn, type RobloxSettings, stillThatGame } from './capabilities';
import { worktreeHash } from './project';
import type { MarkerSeen, StudioWindow } from './studio-policy';

/** Why there is no window to use. */
export type StudioWhy =
  // The chat and its project
  | 'no-chat'
  | 'off'
  | 'other-game'
  // Studio's tool server
  | 'no-connection'
  | 'no-answer'
  | 'unreadable'
  | 'missing-tools'
  | 'no-windows'
  // One window
  | 'window-gone'
  | 'no-marker'
  | 'broken-marker'
  | 'wrong-game'
  | 'no-worktree'
  | 'wrong-worktree'
  | 'wrong-place'
  | 'unknown-place'
  // Choosing
  | 'ambiguous'
  | 'busy'
  | 'not-chosen'
  | 'let-go'
  | 'changed'
  | 'reconnected';

export interface StudioRefusal {
  ok: false;
  code: StudioWhy;
  why: string;
}
export const refuse = (code: StudioWhy, why: string): StudioRefusal => ({ ok: false, code, why });

/** A chat, its project's folder and the folder it works in: that one, or its own copy. */
export interface StudioChat {
  projectId: number;
  /** What another chat is told has the window. */
  label: string;
  project: string;
  folder: string;
}

export interface TargetDeps extends Pick<RobloxSettings, 'getSetting'> {
  /** The chat as it is now; null once it is gone. */
  chat(chatId: number): StudioChat | null;
}

/** What a chat's window has to show. */
export interface StudioTarget {
  projectId: number;
  gameId: string;
  gameName: string;
  /** The place its owner named; null when nobody has. */
  placeId: number | null;
  /** The game's folder, in the chat's own copy when it has one. */
  dir: string;
  /** What a marker written there says: by the folder's name as it is given, and by its real one. */
  hashes: readonly string[];
}

/** The game's folder in this one; null when the game there is another engine's. */
function gameDir(folder: string): string | null {
  const game = detectGame(folder);
  return game && game.engine !== 'roblox' ? null : (game?.dir ?? folder);
}

const realDir = (dir: string) => {
  try {
    return realpathSync.native(dir);
  } catch {
    return dir;
  }
};

/** The chat's target now, or why it has none: Roblox support is off, or the folder holds another game. */
export function targetOf(d: TargetDeps, chatId: number): { ok: true; target: StudioTarget } | StudioRefusal {
  const chat = d.chat(chatId);
  if (!chat) return refuse('no-chat', "That chat isn't there any more.");
  const record = robloxOn(d, chat.projectId);
  if (!record) return refuse('off', 'Roblox support is off for this project.');
  const [own, at] = [gameDir(chat.project), gameDir(chat.folder)];
  if (own === null || at === null)
    return refuse('other-game', `The game in this folder isn't a Roblox one, so it isn't ${record.gameId}.`);
  const now = stillThatGame(record, own, at);
  if (now.why !== null) return refuse('other-game', now.why);
  return {
    ok: true,
    target: {
      projectId: chat.projectId,
      gameId: record.gameId,
      gameName: record.name || record.gameId,
      placeId: record.placeId,
      dir: at,
      hashes: [...new Set([worktreeHash(at), worktreeHash(realDir(at))])],
    },
  };
}

/** Still the same thing to look for. */
export const sameTarget = (a: StudioTarget, b: StudioTarget): boolean =>
  a.projectId === b.projectId &&
  a.gameId === b.gameId &&
  a.placeId === b.placeId &&
  a.hashes.join() === b.hashes.join();

/** null when the window shows the target; else the first thing that is wrong. Nothing said is never taken for a yes. */
export function verifyWindow(t: StudioTarget, w: StudioWindow, m: MarkerSeen): StudioRefusal | null {
  if (m.state === 'none')
    return refuse(
      'no-marker',
      `"${w.name}" has no Nightport marker that can be read, so nothing says it is ${t.gameName}. Open a build of this folder.`,
    );
  if (m.state === 'broken')
    return refuse('broken-marker', `The Nightport marker in "${w.name}" can't be used. ${m.why}`);
  if (m.gameId !== t.gameId) return refuse('wrong-game', `"${w.name}" is ${m.gameId}, not ${t.gameId}.`);
  if (m.worktreeHash === null)
    return refuse(
      'no-worktree',
      `"${w.name}" is ${t.gameName}, but its marker doesn't say which folder it was built from.`,
    );
  if (!t.hashes.includes(m.worktreeHash))
    return refuse(
      'wrong-worktree',
      `"${w.name}" is ${t.gameName} built from another folder than the one this chat uses.`,
    );
  if (w.saved === 'unsaid')
    return refuse('unknown-place', `Studio doesn't say whether "${w.name}" is on Roblox or only on this computer.`);
  if (w.saved === 'local') return null;
  if (w.placeId === null)
    return refuse('unknown-place', `"${w.name}" is on Roblox, and Studio doesn't say which place.`);
  if (t.placeId === null)
    return refuse(
      'unknown-place',
      `"${w.name}" is place ${w.placeId} on Roblox, and nobody has said that this is ${t.gameName}'s. Look at the project again on its Checks page and say so there.`,
    );
  return w.placeId === t.placeId
    ? null
    : refuse('wrong-place', `"${w.name}" is place ${w.placeId} on Roblox, and ${t.gameName} is place ${t.placeId}.`);
}

/** Which place is open in a window, as the list tells it. */
const placeOf = (w: StudioWindow) => [w.saved, w.placeId, w.universeId, w.file];

/** The same windows with the same places in them, in any order. A new title or a playtest is no change. */
export function sameWindows(a: readonly StudioWindow[], b: readonly StudioWindow[]): boolean {
  const all = (list: readonly StudioWindow[]) =>
    JSON.stringify(list.map((w) => JSON.stringify([w.studioId, ...placeOf(w)])).sort());
  return all(a) === all(b);
}

/**
 * What a chosen window showed. Another one later means a place was closed, opened, saved elsewhere or built anew, also
 * when Studio kept the window's id. Its name is left out: that may only say there are unsaved changes.
 */
export const windowPrint = (w: StudioWindow, m: MarkerSeen): string =>
  JSON.stringify([...placeOf(w), m.state === 'found' ? [m.gameId, m.worktreeHash, m.uniqueId] : null]);

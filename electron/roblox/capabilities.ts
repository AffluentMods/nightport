// The line around Roblox support. It is off for every project until its owner turns it on for that one, and being on
// lets Nightport do only what is listed here. A project that isn't turned on costs one look at the settings: no file is
// read, no program starts. What Nightport can't do yet says so, instead of half doing it. No Electron imports.
import { UserError } from '../store/repo';
import { type GameIdentity, isFolder, isGameId, isPlaceId, readIdentity, sameRepoFolder } from './project';

/** Where the projects that were turned on are kept in the settings. */
export const ROBLOX_SETTING = 'roblox.adopted';

/** What Nightport keeps about a project. The game's files and its marker stay the game's own. */
export interface RobloxRecord {
  version: 1;
  projectId: number;
  dir: string;
  /** Turned off again keeps the rest, so turning it on once more is the same game. */
  on: boolean;
  gameId: string;
  idFrom: 'marker' | 'weldbox' | 'new';
  name: string;
  /** null: nobody has said. */
  placeId: number | null;
  /** The word as it was found, also one Nightport doesn't know. null: nobody has said. */
  stage: string | null;
  /** Ids this folder had elsewhere that the owner said are not this game's: not asked about again. */
  notIds?: string[];
  adoptedAt: string;
  updatedAt: string;
}

export interface RobloxSettings {
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
}

/** One kept entry, or null when it isn't one this version can read (a newer Nightport's, say). */
export function toRecord(v: unknown): RobloxRecord | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Partial<RobloxRecord>;
  const good =
    r.version === 1 &&
    Number.isInteger(r.projectId) &&
    typeof r.dir === 'string' &&
    typeof r.on === 'boolean' &&
    isGameId(r.gameId) &&
    (r.placeId === null || isPlaceId(r.placeId)) &&
    (r.stage === null || typeof r.stage === 'string') &&
    (r.notIds === undefined || (Array.isArray(r.notIds) && r.notIds.every(isGameId)));
  return good ? (r as RobloxRecord) : null;
}

/** Whether a kept entry is this project's, readable or not. */
export const isOf = (v: unknown, projectId: number) =>
  (v as Partial<RobloxRecord> | null | undefined)?.projectId === projectId;

/** Everything kept, unread entries too, so that saving one never drops another. */
export function keptEntries(s: Pick<RobloxSettings, 'getSetting'>): unknown[] {
  const raw = s.getSetting<unknown>(ROBLOX_SETTING, []);
  if (!Array.isArray(raw))
    throw new UserError("Nightport can't read its list of Roblox projects, so it changed nothing.");
  return raw as unknown[];
}

/** The project's record while Roblox support is on for it; null in every other case. */
export function robloxOn(s: Pick<RobloxSettings, 'getSetting'>, projectId: number): RobloxRecord | null {
  const raw = s.getSetting<unknown>(ROBLOX_SETTING, []);
  if (!Array.isArray(raw)) return null;
  const mine = raw.filter((r) => isOf(r, projectId));
  const record = mine.length === 1 ? toRecord(mine[0]) : null;
  return record?.on ? record : null;
}

export const ROBLOX_CAPABILITIES = [
  'details',
  'notes',
  'checkpoints',
  'checks',
  'write',
  'tools',
  'sync',
  'studio',
  'publish',
] as const;
export type RobloxCapability = (typeof ROBLOX_CAPABILITIES)[number];

/** null: Nightport does it (all of these only read the game). Words: why it doesn't. */
const WHY_NOT: Record<RobloxCapability, string | null> = {
  details: null,
  notes: null,
  checkpoints: null,
  checks: null,
  write: "Nightport doesn't change a Roblox game's marker or project file yet.",
  tools:
    'Nightport only runs Rojo and the other Roblox tools for its own checks, and never the ones that came with a project.',
  sync: "Nightport doesn't sync with Roblox Studio yet.",
  studio: "Nightport doesn't work in Roblox Studio for a game yet.",
  publish: 'Publishing is yours to do, in Roblox Studio.',
};

export interface CapabilityState {
  allowed: boolean;
  /** Why not; null when it is allowed. */
  why: string | null;
}

function stateOf(record: RobloxRecord | null, id: RobloxCapability): CapabilityState {
  const why = record?.on ? WHY_NOT[id] : 'Roblox support is off for this project.';
  return { allowed: why === null, why };
}

/** What Nightport may do for a project: nothing at all without a record that is on. */
export const robloxCapabilities = (record: RobloxRecord | null) =>
  Object.fromEntries(ROBLOX_CAPABILITIES.map((id) => [id, stateOf(record, id)])) as Record<
    RobloxCapability,
    CapabilityState
  >;

/** Which game an answer was about, kept with it. */
export interface GameStamp {
  gameId: string;
  /** The folder the owner's yes was for. */
  dir: string;
  /** The marker as it was: SHA-256, null for none. */
  marker: string | null;
}

export type StillThatGame = { stamp: GameStamp; why: null } | { stamp: null; why: string };

/** The same game in the same project folder. Its marker may have been written anew. */
export const sameGame = (a: GameStamp | null | undefined, b: GameStamp | null | undefined) =>
  Boolean(a && b && a.gameId === b.gameId && a.dir === b.dir);

function otherGame(record: RobloxRecord, id: GameIdentity, mayLack: boolean): string | null {
  const { gameId } = record;
  if (id.state === 'found')
    return id.gameId === gameId
      ? null
      : `This project was turned on as ${gameId}, and its marker now says ${id.gameId}. Put the marker back, or add that game as a project of its own.`;
  if (id.state === 'broken')
    return `The game's id can't be read from ${id.file}, so Nightport can't tell that this is still ${gameId}. ${id.why}`;
  return mayLack
    ? null
    : `The marker that says this is ${gameId} is gone. Put it back, or look at the project again and turn Roblox support on for it anew.`;
}

/**
 * Whether what the owner said yes to is still what lies there: the same project folder, and the same game in it. Asked
 * before anything is looked for or started, and before an earlier answer counts again. `own`: the folder of the
 * project's game now. `at`: the folder it is asked for, that one or a chat's own copy.
 *
 * A game that never had a marker needs none. A copy may lack one too, as WeldBox keeps markers out of git, but then it
 * has to be a worktree of the project's own repository.
 */
export function stillThatGame(record: RobloxRecord, own: string, at: string): StillThatGame {
  const no = (why: string): StillThatGame => ({ stamp: null, why });
  if (!isFolder(own, record.dir))
    return no(
      `Roblox support was turned on for ${record.dir}, and this project is in another folder now. Look at it again and turn it on for this one.`,
    );
  const home = readIdentity(own);
  const changed = otherGame(record, home.identity, record.idFrom !== 'marker');
  if (changed) return no(changed);
  let { sha } = home;
  if (!isFolder(at, record.dir)) {
    const copy = readIdentity(at);
    const bare = copy.identity.state === 'none' || copy.identity.state === 'missing';
    if (bare && !sameRepoFolder(own, at))
      return no(`Nothing in this folder says that it is ${record.gameId}, and it is no worktree of the project's.`);
    const other = otherGame(record, copy.identity, true);
    if (other) return no(other);
    sha = copy.sha;
  }
  return { stamp: { gameId: record.gameId, dir: record.dir, marker: sha }, why: null };
}

/**
 * Whether a project's own yes covers this. Only the settings are read: what is about to look into the game asks
 * stillThatGame() too.
 */
export const robloxCan = (s: Pick<RobloxSettings, 'getSetting'>, projectId: number, id: RobloxCapability) =>
  stateOf(robloxOn(s, projectId), id).allowed;

/** For whoever is about to do something: goes on, or stops with the reason in words. */
export function needRoblox(record: RobloxRecord | null, id: RobloxCapability): asserts record is RobloxRecord {
  const { why } = stateOf(record, id);
  if (why !== null) throw new UserError(why);
}

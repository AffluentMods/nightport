// What Nightport makes of Roblox Studio's own tool server: which of its tools only look, which act and which are never
// for a chat, and how its answers are read. The lists here decide, never Studio's own labels, and an answer that isn't
// in the documented form counts as no answer: nothing is picked out of loose text. Nothing here talks to Studio, and no
// acting tool is on yet. Pure: no Electron, no files.
import { isGameId, isPlaceId } from './project';

/** The two tools a window can't be told apart without. */
export const LIST_TOOL = 'list_roblox_studios';
export const INSPECT_TOOL = 'inspect_instance';
export const MARKER_NAME = 'NightportMarker';
export const MARKER_PATH = `ReplicatedStorage.${MARKER_NAME}`;

/** Only look at the place that is open. */
const LOOKS = [
  LIST_TOOL,
  INSPECT_TOOL,
  'get_studio_state',
  'get_console_output',
  'search_game_tree',
  'script_read',
  'script_search',
  'script_grep',
  'screen_capture',
] as const;

/** Change the place, run something in it, or change which place is open. */
const ACTS = [
  'execute_luau',
  'multi_edit',
  'start_stop_play',
  'character_navigation',
  'user_mouse_input',
  'user_keyboard_input',
  'insert_asset',
  'open_place',
  'close_place',
  'save_place',
] as const;

/** Reach the account, Roblox's services or the web, or hand the work to Studio's own agent. */
const NEVER = [
  'subagent',
  'open_cloud_invoke',
  'get_permissions',
  'request_permission_change',
  'upload_image',
  'store_image',
  'http_get',
  'submit_feedback',
  'list_place',
  'open_plugin',
  'create_skill',
  'edit_skill',
] as const;

export type StudioToolKind = 'looks' | 'acts' | 'never' | 'unknown';

/** By these lists alone. One Nightport doesn't know stays unknown, whatever its name or label promises. */
export function studioToolKind(name: string): StudioToolKind {
  const has = (list: readonly string[]) => list.includes(name);
  return has(LOOKS) ? 'looks' : has(ACTS) ? 'acts' : has(NEVER) ? 'never' : 'unknown';
}

/** A tool as Studio's server lists it. */
export interface ListedTool {
  name: string;
  inputSchema: Record<string, unknown>;
}

export interface StudioCapability {
  name: string;
  kind: StudioToolKind;
  /** Studio has it, and it can be aimed at one window. For one that only looks: it could be used. */
  ready: boolean;
  /** Why it isn't there for a chat; null when it is. */
  why: string | null;
}

/** What a tool's own description says it takes. */
export function takes(tool: ListedTool, arg: string): boolean {
  const props = tool.inputSchema.properties;
  return typeof props === 'object' && props !== null && Object.hasOwn(props, arg);
}

/** Every tool that could be used, and each one Studio lists, with the reason a chat doesn't have it. */
export function studioCapabilities(listed: readonly ListedTool[]): StudioCapability[] {
  const names = new Set<string>([...LOOKS, ...ACTS, ...listed.map((t) => t.name)]);
  return [...names].map((name) => {
    const kind = studioToolKind(name);
    const tool = listed.find((t) => t.name === name);
    const no = (why: string) => ({ name, kind, ready: false, why });
    if (kind === 'never')
      return no("Nightport never uses it: it reaches your account, the web, or Studio's own assistant.");
    if (kind === 'unknown') return no("Nightport doesn't know this tool, so it leaves it alone.");
    if (!tool) return no("This Roblox Studio doesn't have it.");
    if (name !== LIST_TOOL && !takes(tool, 'studio_id'))
      return no("It can't be told which Studio window to use, so Nightport leaves it alone.");
    if (kind === 'acts') return no("Nightport doesn't work in Roblox Studio for a game yet.");
    return { name, kind, ready: true, why: null };
  });
}

/** One open Studio window, as the list tells it. */
export interface StudioWindow {
  studioId: string;
  name: string;
  /** Edit or Play, as Studio says it; null when it doesn't. */
  mode: string | null;
  /** Where the open place is kept. unsaid: Studio said nothing, which is never taken for local. */
  saved: 'local' | 'roblox' | 'unsaid';
  placeId: number | null;
  universeId: number | null;
  file: string | null;
}

type Fields = Record<string, unknown>;
const fields = (v: unknown): Fields | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Fields) : null;
const json = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
/** Words from a place: anybody may have written them. One short line, no control characters. */
export const plain = (v: unknown, max = 120): string =>
  typeof v === 'string'
    ? v
        .replace(/[\p{C}\s]+/gu, ' ')
        .trim()
        .slice(0, max)
    : '';
const idOf = (v: unknown): number | null => {
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
  return isPlaceId(n) ? n : null;
};

/** The open windows; null when the answer isn't a list in which every window has an id of its own. */
export function readWindows(text: string): StudioWindow[] | null {
  const v = json(text);
  const list = Array.isArray(v) ? v : fields(v)?.studios;
  if (!Array.isArray(list)) return null;
  const out: StudioWindow[] = [];
  for (const raw of list) {
    const w = fields(raw);
    const studioId = w?.id ?? w?.studio_id;
    if (!w || typeof studioId !== 'string' || !/^[\x21-\x7e]{1,200}$/.test(studioId)) return null;
    if (out.some((o) => o.studioId === studioId)) return null;
    const [placeId, universeId] = [idOf(w.placeId), idOf(w.universeId)];
    const file = typeof w.file === 'string' && w.file.trim() ? w.file : null;
    const roblox = w.persistedToCloud === true || placeId !== null || universeId !== null;
    out.push({
      studioId,
      name: plain(w.name) || 'A place without a name',
      mode: plain(w.mode, 20) || null,
      saved: roblox ? 'roblox' : w.persistedToCloud === false || file !== null ? 'local' : 'unsaid',
      placeId,
      universeId,
      file,
    });
  }
  return out;
}

/** The marker in the open place. */
export type MarkerSeen =
  | { state: 'found'; gameId: string; worktreeHash: string | null; uniqueId: string | null }
  | { state: 'none' }
  /** There is something that isn't one marker with an id that can be trusted. */
  | { state: 'broken'; why: string };

/** The marker from what inspect_instance says. Only its own attributes count, not words found anywhere in the answer. */
export function readMarker(answer: { ok: boolean; text: string }): MarkerSeen {
  if (!answer.ok) return { state: 'none' };
  const v = fields(json(answer.text));
  if (!v) return { state: 'broken', why: "Studio's answer about it can't be read." };
  let one: Fields | null = v;
  if (v.matches !== undefined) {
    if (!Array.isArray(v.matches)) return { state: 'broken', why: "Studio's answer about it can't be read." };
    if (v.matches.length === 0) return { state: 'none' };
    if (v.matches.length > 1) return { state: 'broken', why: 'There are several.' };
    one = fields(v.matches[0]);
  }
  // Studio finds a path in any case; Rojo writes the name as it is.
  if (one?.name !== MARKER_NAME) return { state: 'broken', why: 'Studio answered about something else.' };
  const attrs = fields(one.attributes);
  if (!isGameId(attrs?.GameId)) return { state: 'broken', why: 'It has no GameId that Nightport can read.' };
  const hash = attrs.WorktreeHash;
  return {
    state: 'found',
    gameId: attrs.GameId,
    worktreeHash: typeof hash === 'string' && /^[0-9a-f]{16}$/i.test(hash) ? hash.toLowerCase() : null,
    uniqueId: plain(one.uniqueId) || null,
  };
}

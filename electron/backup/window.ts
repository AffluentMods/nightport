// What a person chose that the window itself keeps (its localStorage), not the database: the colors, the text size,
// the shortcuts, the names and order in the sidebar. A backup has those of them that are theirs, and none that are
// about this computer. Every key the window writes is named here once, and a unit test fails when a new one is not.
// No Electron imports.
import type { Store } from '../store/repo';

/** In the file only: the window's choices, and the picture beside the name (a PNG in the data folder). */
export const WINDOW_CHOICES = 'window.choices';
export const WINDOW_PICTURE = 'window.picture';
/** After one was put back: what the window still has to take over, once it is known that the backup stays. */
export const WINDOW_COMES_BACK = 'window.comesBack';

export type Choices = Record<string, string>;
/** What the window and its owner look like: `picture` is a PNG in base64, null when there is none. */
export interface WindowLook {
  choices: Choices;
  picture: string | null;
}

/** `*` stands for the rest: a project's, a chat's or a part's own. */
export const THEIRS = [
  'nightport.theme',
  'nightport.density',
  'nightport.text-size',
  'nightport.keybindings.v1',
  'nightport.diffMode',
  'nightport.device.safeGuide',
  'nightport:sidebar-view',
  'nightport:sidebar-folded:*',
  'nightport:open-projects',
  'nightport:project-order',
  'nightport:project-display-names',
  'nightport:pinned-folders',
  'nightport.brain.model',
  'nightport.brain.voice',
  'nightport.brain.names',
  'nightport.brain.view',
  'nightport.brain.scope',
  // Their names before the page was called Brain: still read.
  'nightport.jarvis.model',
  'nightport.jarvis.voice',
  'nightport.core.hiddenProjects',
  'nightport.core.hiddenTypes',
  'nightport.core.sideHidden',
  'nightport.core.topology',
  'nightport.workspace.closed',
  'nightport.phoneBeside',
  'nightport.preferredProductionTools',
  'nightport.team-setup',
  'nightport.team-setup.game',
  'nightport:huddle-mode',
  'nightport:talk-log-open',
  'nightport.getStarted.state',
  'nightport.tour.seen',
  // What I ticked off: the steps to a store, answers I kept, remarks a chat got. They go by numbers that come again.
  'nightport.ship.*',
  'nightport:kept:*',
  'nightport:pr-sent:*',
] as const;

/** About this computer, or only for now: never in the file, and after putting one back they are as they are. */
export const STAYS = [
  // How wide things are on this screen, and where I was.
  'nightport:sidebar-width',
  'nightport:side-share:*',
  'nightport.openTabs.v1',
  // A program of this computer.
  'nightport:terminal-shell',
  // Words I have not sent.
  'nightport:draft:*',
  'nightport:attach:*',
  // A first guess until the database has answered.
  'nightport:last-simple-view',
  'nightport:last-any-ai',
  // A phone's own way in.
  'nightport.remote.token',
  // No longer kept.
  'nightport.scopeProject',
] as const;

const named = (list: readonly string[]) => (key: string) =>
  list.some((k) => (k.endsWith('*') ? key.length >= k.length && key.startsWith(k.slice(0, -1)) : key === k));
export const isTheirs = named(THEIRS);
export const staysHere = named(STAYS);

const MOST = 20_000;
const LONGEST = 256 * 1024;
const ALL = 4 * 1024 * 1024;
const PICTURE = 1024 * 1024;

/** The ones that are theirs. Also of what a file holds, which may come from anybody: text only, and not too much. */
export function theirChoices(all: unknown): Choices {
  const out: Choices = {};
  if (typeof all !== 'object' || all === null || Array.isArray(all)) return out;
  let n = 0;
  let size = 0;
  for (const [key, value] of Object.entries(all)) {
    if (typeof value !== 'string' || key.length > 200 || value.length > LONGEST || !isTheirs(key)) continue;
    size += key.length + value.length;
    if (++n > MOST || size > ALL) break;
    out[key] = value;
  }
  return out;
}

/** A PNG in base64, or null. */
export function pictureIn(v: unknown): string | null {
  return typeof v === 'string' && v.length <= PICTURE && /^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(v) ? v : null;
}

/** Runs in the window: everything it keeps. */
export const READ_WINDOW = 'Object.fromEntries(Object.entries(localStorage))';

/** Runs in the window: its choices become these. One that was not set then is not set now. */
export function writeWindow(choices: Choices): string {
  const text = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
  return `(() => {
    const next = new Map(Object.entries(JSON.parse(${text(JSON.stringify(choices))})));
    const theirs = ${text(THEIRS)};
    const isTheirs = (key) => theirs.some((k) => (k.endsWith('*') ? key.startsWith(k.slice(0, -1)) : key === k));
    for (const key of Object.keys(localStorage)) if (isTheirs(key) && !next.has(key)) localStorage.removeItem(key);
    for (const [key, value] of next) localStorage.setItem(key, value);
  })()`;
}

export interface WindowPlace {
  store: Store;
  /** Runs this in the window. */
  run(script: string): Promise<unknown>;
  reload(): void;
  /** Saves the picture, or takes it away. */
  setPicture(png: Buffer | null): void;
}

/**
 * Once the window has loaded with what came back: gives it its choices, and lets it draw itself anew. False when
 * nothing waited. Until it is done it stays written down, so a start that was cut off has it done by the next.
 */
export async function bringWindowBack(p: WindowPlace): Promise<boolean> {
  const waits = p.store.getSetting<Partial<WindowLook> | null>(WINDOW_COMES_BACK, null);
  if (!waits) return false;
  await p.run(writeWindow(theirChoices(waits.choices)));
  const picture = pictureIn(waits.picture);
  p.setPicture(picture === null ? null : Buffer.from(picture, 'base64'));
  p.store.setSetting(WINDOW_COMES_BACK, null);
  p.reload();
  return true;
}

// Turning Roblox support on for a project that may already be somebody's game. First a look, which changes nothing and
// says what was found, what is unclear and what is in the way. Then a yes to exactly that look. The yes writes one entry
// in Nightport's own settings and nothing in the game's folder: its marker, checkpoints and notes stay as they are, byte
// for byte. What isn't known (stage, place) stays unknown, and tools that came with it stay untrusted.
// No Electron imports.
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from '../store/repo';
import { isOf, keptEntries, ROBLOX_SETTING, toRecord, type RobloxRecord, type RobloxSettings } from './capabilities';
import {
  isGameId,
  isPlaceId,
  readRobloxProject,
  sha256,
  worktreeHash,
  type FoundPlace,
  type RobloxProject,
  type RunGit,
} from './project';

/** WeldBox's stages. Another word is kept and shown as it is. */
export const KNOWN_STAGES: readonly string[] = ['idea', 'design_doc', 'slice', 'playtest', 'review', 'yours'];

export type AdoptionIssueCode =
  | 'unsupported'
  | 'record-unreadable'
  | 'identity-broken'
  | 'identity-changed'
  | 'in-use'
  | 'id-unknown'
  | 'which-id'
  | 'several-places'
  | 'place-unreadable'
  | 'marker-unlinked'
  | 'marker-gone'
  | 'other-copy'
  | 'moved'
  | 'weldbox-differs'
  | 'weldbox-unclear'
  | 'stage-unknown'
  | 'stage-unfamiliar'
  | 'notes-linked'
  | 'git-unreadable'
  | 'tools-untrusted';

export interface AdoptionIssue {
  code: AdoptionIssueCode;
  /** stop: it can't be turned on. ask: the owner has to choose. note: good to know. */
  level: 'stop' | 'ask' | 'note';
  text: string;
}

export interface AdoptionPreview {
  projectId: number;
  status: 'on' | 'ready' | 'choose' | 'blocked';
  project: RobloxProject;
  /** The id it will have; null: not settled yet (`issues` says why), or a new one is made when it is turned on. */
  gameId: string | null;
  /** The ids known for a folder without a marker. which-id: one of these goes back as `useId`, for a new look. */
  ids: string[];
  idFrom: RobloxRecord['idFrom'];
  /** null: unknown, and it stays that way. */
  stage: string | null;
  /** null: unknown, or to be chosen from `places`. */
  placeId: number | null;
  places: FoundPlace[];
  issues: AdoptionIssue[];
  /** Goes back with the yes: it only counts for what was shown. */
  fingerprint: string;
}

/** The answers to a preview's `ask` issues. */
export interface AdoptionChoices {
  /** several-places: which one is this game's. null: leave it open. */
  placeId?: number | null;
  /** id-unknown: give the game a new id all the same. */
  newId?: boolean;
}

export interface AdoptionInput {
  projectId: number;
  dir: string;
  /** WeldBox's own list of games (its setting `roblox.games`), when the caller has it. Read, never changed. */
  weldboxGames?: unknown;
  /**
   * The owner's answer to which-id. Part of the look, so that what is shown and agreed to is that game's own stage and
   * place. Only one of the preview's `ids` counts, and a marker in the folder always goes first.
   */
  useId?: string;
}

export interface AdoptInput extends AdoptionInput {
  fingerprint: string;
  choices?: AdoptionChoices;
}

export interface AdoptionDeps extends RobloxSettings {
  git?: RunGit;
  now?: () => string;
  newId?: (name: string) => string;
}

interface WeldboxGame {
  id: string;
  dir: string | null;
  placeId: number | null;
  stage: string | null;
}

const samePath = (a: string, b: string) => {
  const key = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return key(a) === key(b);
};

/**
 * Gone only when the system says there is nothing there, on a drive that is. No access, a share that doesn't answer or
 * a drive that isn't plugged in says nothing about the folder.
 */
async function folderAt(dir: string): Promise<'there' | 'gone' | 'unknown'> {
  const look = (at: string) =>
    stat(at).then(
      (s) => (s.isDirectory() ? 'there' : 'gone'),
      (e: NodeJS.ErrnoException) => (e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 'gone' : 'unknown'),
    );
  const at = await look(dir);
  return at === 'gone' && (await look(path.parse(path.resolve(dir)).root)) !== 'there' ? 'unknown' : at;
}

function weldboxList(raw: unknown): WeldboxGame[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((v: unknown) => {
    const g = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
    if (!isGameId(g.id)) return [];
    return {
      id: g.id,
      dir: typeof g.repoPath === 'string' && path.isAbsolute(g.repoPath) ? g.repoPath : null,
      placeId: isPlaceId(g.placeId) ? g.placeId : null,
      stage: typeof g.stage === 'string' && g.stage ? g.stage : null,
    };
  });
}

function makeId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 48)
    .replace(/^-+|-+$/g, '');
  return `${slug || 'roblox-game'}-${randomUUID().slice(0, 8)}`;
}

/** Looks at the folder and says what turning Roblox support on would mean. Writes nothing, anywhere. */
export async function previewAdoption(
  input: AdoptionInput,
  d: Pick<AdoptionDeps, 'getSetting' | 'git'>,
): Promise<AdoptionPreview> {
  const project = await readRobloxProject(input.dir, d.git);
  const issues: AdoptionIssue[] = [];
  const say = (level: AdoptionIssue['level'], code: AdoptionIssueCode, text: string) =>
    issues.push({ level, code, text });

  const kept = keptEntries(d);
  const ownEntries = kept.filter((r) => isOf(r, input.projectId));
  const mine = ownEntries.length === 1 ? toRecord(ownEntries[0]) : null;
  if (ownEntries.length && !mine)
    say('stop', 'record-unreadable', "Nightport can't read what it kept about this project. A newer version may have.");
  const others = kept.map(toRecord).filter((r) => r !== null && r.projectId !== input.projectId) as RobloxRecord[];

  const { identity } = project;
  if (project.unsupported) say('stop', 'unsupported', project.unsupported.text);
  if (identity.state === 'broken')
    say('stop', 'identity-broken', `The game's id can't be read from ${identity.file}. ${identity.why}`);

  // First which game this is, and only then what is known about that one: a stage or a place always comes from an
  // entry with this very id, never from one that merely names the same folder.
  const theirs = weldboxList(input.weldboxGames);
  const byDir = theirs.filter((g) => g.dir !== null && (samePath(g.dir, project.dir) || samePath(g.dir, input.dir)));
  const inPlace = mine !== null && samePath(mine.dir, project.dir);
  const entries = [...(mine ? [mine] : []), ...others.filter((r) => samePath(r.dir, project.dir))];
  let gameId: string | null = null;
  let ids: string[] = [];
  let unsettled = identity.state === 'broken' || !project.supported;
  if (identity.state === 'found') {
    if (mine && mine.gameId !== identity.gameId)
      say(
        'stop',
        'identity-changed',
        `This project was ${mine.gameId}, and its marker now says ${identity.gameId}. Put the marker back, or add that game as a project of its own.`,
      );
    gameId = identity.gameId;
    if (byDir.some((g) => g.id !== gameId))
      say(
        'note',
        'weldbox-differs',
        "WeldBox knows this folder by another game id. The id in the game's own marker counts, and nothing was taken from the other one.",
      );
    if (!identity.linked)
      say(
        'note',
        'marker-unlinked',
        "The marker is there, but the project file doesn't use it, so Studio won't get it.",
      );
    const { worktreeHash: hash } = identity;
    if (hash && hash !== worktreeHash(input.dir) && hash !== worktreeHash(project.dir))
      say('note', 'other-copy', 'The marker was written in another folder: this is a copy, or the game was moved.');
  } else if (!unsettled) {
    // No marker: every id something else has for this folder. What this project was in another folder is one too, but
    // nothing in this folder says it is that game.
    const settled = inPlace ? (mine.notIds ?? []) : [];
    ids = [...new Set([...entries.map((r) => r.gameId), ...byDir.map((g) => g.id)])].filter(
      (i) => !settled.includes(i),
    );
    const strange = mine !== null && !inPlace && !byDir.some((g) => g.id === mine.gameId);
    const { useId } = input;
    if (strange && ids.length > 1) {
      unsettled = true;
      say(
        'stop',
        'identity-changed',
        `This project was ${mine.gameId} in ${mine.dir}, and this folder is known as ${ids.filter((i) => i !== mine.gameId).join(', ')}. Add this folder as a project of its own.`,
      );
    } else if (useId !== undefined && ids.includes(useId)) gameId = useId;
    else if (strange) {
      unsettled = true;
      say(
        'ask',
        'which-id',
        `This project was ${mine.gameId} in ${mine.dir}, and nothing in this folder says it is the same game. Say that it is, or add this folder as a project of its own.`,
      );
    } else if (ids.length > 1) {
      unsettled = true;
      say(
        'ask',
        'which-id',
        `This folder has no marker, and more than one game id: ${ids.join(', ')}. Say which it is.`,
      );
    } else if (ids.length) gameId = ids[0]!;
    else {
      // It may have been a game before. A new id would cut it off from its history, so that takes a word of the owner.
      const { git } = project;
      const why =
        identity.state === 'missing'
          ? `The project uses ${identity.file} for its game id, and that file is gone.`
          : git.state === 'found' && git.own && git.checkpoints > 0
            ? 'WeldBox kept checkpoints of this game, and its marker is gone.'
            : null;
      if (why) {
        unsettled = true;
        say('ask', 'id-unknown', `${why} Put the marker back to keep the id, or say that the game may get a new one.`);
      }
    }
  }
  const rows = theirs.filter((g) => g.id === gameId);
  const weldbox = rows.length === 1 ? rows[0]! : null;
  if (rows.length > 1)
    say('note', 'weldbox-unclear', 'WeldBox lists this game more than once, so its stage and place were not used.');
  // It had a marker when it was turned on, and has none now: with this yes it goes on without one, or no yes would help.
  const from = entries.find((r) => r.gameId === gameId)?.idFrom;
  const gone = identity.state !== 'found' && identity.state !== 'broken' && from === 'marker';
  const keptFrom = gone ? 'new' : from;
  const idFrom: RobloxRecord['idFrom'] =
    identity.state === 'found' ? 'marker' : (keptFrom ?? (rows.length ? 'weldbox' : 'new'));
  if (gone)
    say('note', 'marker-gone', `The marker that says this is ${gameId} is gone. Nightport goes by the id it kept.`);

  // The same game, or the same folder, in another project of Nightport's: one at a time, so its history isn't split.
  let moved: RobloxRecord | null = null;
  for (const r of others) {
    const same = samePath(r.dir, project.dir);
    if (!same && (gameId === null || r.gameId !== gameId)) continue;
    // This folder can be read, or there would be no look at it.
    const there = same ? 'there' : await folderAt(r.dir);
    if (r.on && there !== 'gone')
      say(
        'stop',
        'in-use',
        there === 'there'
          ? `This game is already on in another project, ${r.name} (${r.dir}). Turn it off there first.`
          : `This game is on in another project, ${r.name}, and its folder can't be opened now (${r.dir}). Turn it off there first.`,
      );
    // The newest is last.
    else if ((same || there === 'gone') && r.gameId === gameId) moved = r;
  }
  const before = mine && mine.gameId === gameId ? mine : moved;
  if (before && !samePath(before.dir, project.dir))
    say('note', 'moved', `This game was in ${before.dir} before. What Nightport kept about it comes along.`);

  const stage = before?.stage ?? weldbox?.stage ?? null;
  if (!unsettled && stage === null)
    say('note', 'stage-unknown', 'Nobody has said which stage this game is at, so it stays unknown.');
  else if (stage !== null && !KNOWN_STAGES.includes(stage))
    say(
      'note',
      'stage-unfamiliar',
      `Its stage is "${stage.slice(0, 60)}", which Nightport doesn't know. It is kept as it is.`,
    );

  const places = [...project.places];
  if (weldbox?.placeId) places.push({ id: weldbox.placeId, from: 'weldbox' });
  const named = new Set(places.map((p) => p.id));
  if (before?.placeId) places.push({ id: before.placeId, from: 'nightport' });
  const all = [...new Set(places.map((p) => p.id))];
  // A choice made before holds for as long as something still names that place.
  const chosen = before?.placeId && named.has(before.placeId) ? before.placeId : null;
  const placeId = chosen ?? (all.length === 1 ? all[0]! : null);
  if (all.length > 1 && !chosen)
    say('ask', 'several-places', `More than one place is named: ${all.join(', ')}. Say which one is this game's.`);
  if (project.unreadPlaces.length)
    say('note', 'place-unreadable', `This isn't a place id: ${project.unreadPlaces.join(', ')}. It was left alone.`);

  if (project.notes.linked)
    say('note', 'notes-linked', "Part of the notes is a link to another folder. Nightport didn't follow it.");
  if (project.git.state === 'unreadable')
    say('note', 'git-unreadable', `The checkpoints can't be seen. ${project.git.why}`);
  if (project.tools.length)
    say(
      'note',
      'tools-untrusted',
      `The folder has tools, scripts or settings of its own (${project.tools.length}). Turning this on trusts and runs none of them.`,
    );

  const has = (level: AdoptionIssue['level']) => issues.some((i) => i.level === level);
  const status = has('stop') ? 'blocked' : has('ask') ? 'choose' : mine?.on ? 'on' : 'ready';
  // Not the number of checkpoints: a team at work makes them all the time, and it changes nothing that is agreed to.
  const fingerprint = sha256(
    JSON.stringify([
      input.projectId,
      project.dir,
      project.projectSha,
      project.markerSha,
      identity,
      gameId,
      ids,
      idFrom,
      stage,
      places,
      placeId,
      issues.filter((i) => i.level !== 'note').map((i) => i.code),
    ]),
  );
  return {
    projectId: input.projectId,
    status,
    project,
    gameId,
    ids,
    idFrom,
    stage,
    placeId,
    places,
    issues,
    fingerprint,
  };
}

/** Turns Roblox support on and off, one project at a time. */
export class RobloxAdoption {
  private last: Promise<unknown> = Promise.resolve();

  constructor(private readonly d: AdoptionDeps) {}

  private now(): string {
    return (this.d.now ?? (() => new Date().toISOString()))();
  }

  preview(input: AdoptionInput): Promise<AdoptionPreview> {
    return previewAdoption(input, this.d);
  }

  /** The owner's yes to a preview. Looks again first: what changed since then needs a new yes. */
  adopt(input: AdoptInput): Promise<RobloxRecord> {
    // One after the other, or two projects could both take the same game.
    const run = this.last.then(() => this.adoptNow(input));
    this.last = run.catch(() => undefined);
    return run;
  }

  private async adoptNow(input: AdoptInput): Promise<RobloxRecord> {
    const p = await this.preview(input);
    const issue = (is: (i: AdoptionIssue) => boolean) => p.issues.find(is);
    const stop = issue((i) => i.level === 'stop');
    if (stop) throw new UserError(stop.text);
    if (p.fingerprint !== input.fingerprint)
      throw new UserError('This project changed since you looked. Look again, then turn it on.');
    const whichId = issue((i) => i.code === 'which-id');
    if (whichId) throw new UserError(whichId.text);
    const { newId, placeId: pick } = input.choices ?? {};
    const noId = issue((i) => i.code === 'id-unknown');
    if (noId && newId !== true) throw new UserError(noId.text);
    const whichPlace = issue((i) => i.code === 'several-places');
    if (whichPlace && pick === undefined) throw new UserError(whichPlace.text);
    if (whichPlace && pick !== null && !p.places.some((x) => x.id === pick))
      throw new UserError("That place isn't one of those this game names.");

    // From here on nothing waits, so what is read now is what is written over.
    const kept = keptEntries(this.d);
    const at = this.now();
    const gameId = p.gameId ?? (this.d.newId ?? makeId)(p.project.name);
    if (!isGameId(gameId)) throw new UserError("Nightport couldn't make an id for this game.");
    const old = kept.map(toRecord).find((r) => r?.projectId === input.projectId && r.gameId === gameId);
    const notIds = [...new Set([...(old?.notIds ?? []), ...p.ids])].filter((i) => i !== gameId);
    const record: RobloxRecord = {
      version: 1,
      projectId: input.projectId,
      dir: p.project.dir,
      on: true,
      gameId,
      idFrom: p.idFrom,
      name: p.project.name,
      // A choice only counts where one was asked for.
      placeId: whichPlace ? (pick ?? null) : p.placeId,
      stage: p.stage,
      ...(notIds.length ? { notIds } : {}),
      adoptedAt: old?.adoptedAt ?? at,
      updatedAt: at,
    };
    const rest = kept
      .filter((r) => !isOf(r, input.projectId))
      // Where the game was before: the look above made sure that folder is gone.
      .map((r) => {
        const old = toRecord(r);
        return old?.on && old.gameId === gameId ? { ...old, on: false, updatedAt: at } : r;
      });
    this.d.setSetting(ROBLOX_SETTING, [...rest, record]);
    return record;
  }

  /** Off again. What was known stays, so the same game comes back with the same id, stage and place. */
  turnOff(projectId: number): void {
    const kept = keptEntries(this.d);
    const next = kept.map((r) => {
      const record = toRecord(r);
      return record?.on && record.projectId === projectId ? { ...record, on: false, updatedAt: this.now() } : r;
    });
    if (next.some((r, i) => r !== kept[i])) this.d.setSetting(ROBLOX_SETTING, next);
  }
}

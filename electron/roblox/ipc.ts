// Roblox support as the window has it: how a project stands, a look at its game that changes nothing, a yes to exactly
// that look, and off again. While it is on there is a second yes, for the Roblox knowledge: notes that are missing are
// added to the game's folder, and the Brain has them for as long as it stays on. From the first yes on, also once it is
// off again, the Brain has none of my own folders in that project, nor Roblox notes without the second one, whoever
// put them there. The window names a project and never a
// folder: which one is looked at is the project's own, read here each time. Only from the window on this computer
// (DESKTOP_ONLY in electron/remote/wire.ts). No Electron imports.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import type { RobloxKnowledge, RobloxLook, RobloxState } from '../shared/types';
import { UserError } from '../store/repo';
import { type AdoptionChoices, type AdoptionPreview, RobloxAdoption } from './adopt';
import {
  type GameStamp,
  isOf,
  ROBLOX_CAPABILITIES,
  ROBLOX_SETTING,
  robloxCapabilities,
  robloxOn,
  type RobloxSettings,
  sameGame,
  stillThatGame,
  toRecord,
} from './capabilities';
import type { RunGit } from './project';
import { isPackPath, isProtectedTarget, planRobloxKnowledge, seedRobloxKnowledgeSlowly } from './vault-template';

/** Which projects the knowledge was added to, and for which game: a list of KnowledgeYes. */
export const KNOWLEDGE_SETTING = 'roblox.knowledge';

/** My yes to the knowledge. It holds for this game in this folder. */
interface KnowledgeYes {
  projectId: number;
  gameId: string;
  dir: string;
  at: string;
}

/** Whether the Brain has a project's Roblox notes. none: Roblox was never on for it, and nothing is different. */
export type KnowledgeGate = 'none' | 'open' | 'shut';

/** The longest the page waits for what changed in the notes. */
const CURRENT_MS = 1500;

/** Tools and scripts of the project's own that are named one by one. */
const TOOLS_SHOWN = 12;

export interface RobloxDesktopDeps extends RobloxSettings {
  /** The project's folder, as Nightport has it now. */
  folder(projectId: number): string;
  /** Where the game is in it: that folder, or one inside. */
  game(dir: string): string;
  /** The project's yes changed: its checks are read anew. */
  changed(projectId: number): void;
  log(event: string, data: Record<string, unknown>): void;
  git?: RunGit;
  /** What the Brain has of the project's Roblox notes now. */
  cards(projectId: number): RobloxKnowledge['cards'];
  /** Brings the project's notes into the Brain, and answers when they are there. */
  indexed(projectId: number): Promise<void>;
  /** Brings what changed in them since into the Brain. */
  current?(projectId: number): Promise<void>;
}

export class RobloxDesktop {
  private readonly adoption: RobloxAdoption;
  /** Adding goes one after the other: a second click finds what the first one did. */
  private adding: Promise<unknown> = Promise.resolve();

  constructor(private readonly d: RobloxDesktopDeps) {
    this.adoption = new RobloxAdoption(d);
  }

  private dir(projectId: number): string {
    return this.d.game(this.d.folder(projectId));
  }

  /** While it is off this is one look at the settings: no file of the game is read. */
  state(projectId: number): RobloxState {
    this.d.folder(projectId);
    const on = robloxOn(this.d, projectId);
    const known = on ?? this.kept(projectId);
    const dir = on ? this.dir(projectId) : null;
    const can = robloxCapabilities(on);
    return {
      on: on !== null,
      gameId: known?.gameId ?? null,
      name: known?.name ?? null,
      stage: known?.stage ?? null,
      placeId: known?.placeId ?? null,
      refused: on && dir !== null ? stillThatGame(on, dir, dir).why : null,
      cannot: on ? ROBLOX_CAPABILITIES.flatMap((id) => (can[id].why === null ? [] : [can[id].why])) : [],
      knowledge: this.gate(projectId) === 'open',
    };
  }

  private kept(projectId: number) {
    const raw = this.d.getSetting<unknown>(ROBLOX_SETTING, []);
    const mine = Array.isArray(raw) ? raw.filter((r) => isOf(r, projectId)) : [];
    return mine.length === 1 ? toRecord(mine[0]) : null;
  }

  async look(projectId: number, useId?: string): Promise<RobloxLook> {
    return toLook(await this.adoption.preview(this.input(projectId, useId)), useId);
  }

  async enable(i: {
    projectId: number;
    fingerprint: string;
    useId?: string;
    choices?: AdoptionChoices;
  }): Promise<RobloxState> {
    const { projectId, fingerprint, useId, choices } = i;
    await this.adoption.adopt({ ...this.input(projectId, useId), fingerprint, ...(choices ? { choices } : {}) });
    this.d.log('roblox_on', { projectId });
    this.d.changed(projectId);
    return this.state(projectId);
  }

  disable(projectId: number): RobloxState {
    this.d.folder(projectId);
    this.adoption.turnOff(projectId);
    this.d.log('roblox_off', { projectId });
    this.d.changed(projectId);
    return this.state(projectId);
  }

  /** What the knowledge would add to the game, and what the Brain has of it. Writes nothing. */
  knowledge(projectId: number): RobloxKnowledge {
    const { stamp, root } = this.agreed(projectId);
    const { missing, kept, blocked } = planRobloxKnowledge(root);
    const why = !blocked
      ? null
      : blocked.why === 'link'
        ? `${blocked.file} is a link to another place. Nightport follows none here, so it adds nothing.`
        : `Something else is at ${blocked.file}, where the knowledge goes. Nightport replaces nothing, so it adds nothing.`;
    const added = this.gate(projectId) === 'open';
    return {
      added,
      missing,
      kept: kept.length,
      blocked: why,
      cards: added ? this.d.cards(projectId) : { count: 0, scope: null, examples: [] },
      fingerprint: createHash('sha256')
        .update(JSON.stringify([projectId, stamp, missing, kept, blocked, added]))
        .digest('hex'),
    };
  }

  /** The same, with what changed in the notes until now: a note's id can be another one since it was edited. */
  async knowledgeNow(projectId: number): Promise<RobloxKnowledge> {
    // Right after a start that is a reading of the whole project. The page doesn't wait for all of a big one.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const enough = new Promise<void>((done) => (timer = setTimeout(done, CURRENT_MS)));
    const current = Promise.resolve(this.d.current?.(projectId)).catch((e: unknown) =>
      this.d.log('roblox_knowledge_not_current', { projectId, error: e instanceof Error ? e.message : String(e) }),
    );
    await Promise.race([current, enough]);
    clearTimeout(timer);
    return this.knowledge(projectId);
  }

  /** My yes to that look at it. Asks everything again first, and before each few files it writes. */
  addKnowledge(projectId: number, fingerprint: string): Promise<RobloxKnowledge & { wrote: number }> {
    const run = this.adding.then(() => this.addNow(projectId, fingerprint));
    this.adding = run.catch(() => undefined);
    return run;
  }

  private async addNow(projectId: number, fingerprint: string) {
    const look = this.knowledge(projectId);
    if (look.blocked) throw new UserError(look.blocked);
    if (look.fingerprint !== fingerprint)
      throw new UserError('This project changed since you looked. Look again, then add it.');
    const { stamp, root } = this.agreed(projectId);
    const still = () => {
      if (!sameGame(this.agreed(projectId).stamp, stamp))
        throw new UserError('This project changed while the notes were added. Look again, then add the rest.');
    };
    let wrote: number;
    try {
      wrote = (await seedRobloxKnowledgeSlowly(root, still)).created.length;
      still();
    } catch (e) {
      this.d.log('roblox_knowledge_stopped', { projectId, error: e instanceof Error ? e.message : String(e) });
      if (e instanceof UserError) throw e;
      throw new UserError(
        "Nightport couldn't add all of the notes. Those it added stay, and none of yours was replaced. Look again to see what is missing.",
      );
    }
    const others = this.yeses().filter((y) => !isOf(y, projectId));
    const yes: KnowledgeYes = { projectId, gameId: stamp.gameId, dir: stamp.dir, at: new Date().toISOString() };
    this.d.setSetting(KNOWLEDGE_SETTING, [...others, yes]);
    this.d.log('roblox_knowledge_added', { projectId, wrote });
    await this.d.indexed(projectId);
    return { ...this.knowledge(projectId), wrote };
  }

  /** Whether the Brain may have the project's Roblox notes now: it is on, and still the game I said yes for. */
  gate(projectId: number): KnowledgeGate {
    if (!this.everOn(projectId)) return 'none';
    const raw = this.d.getSetting<unknown>(KNOWLEDGE_SETTING, []);
    const yes = Array.isArray(raw) ? (raw.find((y) => isOf(y, projectId)) as KnowledgeYes | undefined) : undefined;
    const on = robloxOn(this.d, projectId);
    if (!yes || !on || !sameGame({ ...yes, marker: null }, { gameId: on.gameId, dir: on.dir, marker: null }))
      return 'shut';
    const dir = this.dir(projectId);
    return stillThatGame(on, dir, dir).why === null ? 'open' : 'shut';
  }

  /**
   * Which of the project's notes the Brain takes, once Roblox was turned on for it: never my own folders, and the
   * Roblox notes only while the gate is open. Asked when the first of those comes up, once for each reading.
   * undefined: all of them, as in any project.
   */
  notesOf(projectId: number): ((rel: string) => boolean) | undefined {
    if (!this.everOn(projectId)) return undefined;
    let open: boolean | null = null;
    return (rel) => !isProtectedTarget(rel) && (!isPackPath(rel) || (open ??= this.gate(projectId) === 'open'));
  }

  /** Turned on once, for whichever game: turning it off keeps that, and so does an entry this version can't read. */
  private everOn(projectId: number): boolean {
    const raw = this.d.getSetting<unknown>(ROBLOX_SETTING, []);
    // A list that can't be read may have named it.
    return !Array.isArray(raw) || raw.some((r) => isOf(r, projectId));
  }

  private yeses(): unknown[] {
    const raw = this.d.getSetting<unknown>(KNOWLEDGE_SETTING, []);
    if (!Array.isArray(raw))
      throw new UserError("Nightport can't read which projects have the Roblox knowledge, so it changed nothing.");
    return raw as unknown[];
  }

  /** The game Roblox support is on for, still in its place, and its folder by its real name. */
  private agreed(projectId: number): { stamp: GameStamp; root: string } {
    const dir = this.dir(projectId);
    const on = robloxOn(this.d, projectId);
    if (!on) throw new UserError('Turn on the Roblox checks for this project first.');
    const now = stillThatGame(on, dir, dir);
    if (now.why !== null) throw new UserError(now.why);
    this.yeses();
    return { stamp: now.stamp, root: realpathSync.native(dir) };
  }

  private input(projectId: number, useId?: string) {
    return { projectId, dir: this.dir(projectId), ...(useId === undefined ? {} : { useId }) };
  }
}

/** What the window shows of a look. */
function toLook(p: AdoptionPreview, useId?: string): RobloxLook {
  const { project } = p;
  const { identity, git, notes, tools } = project;
  return {
    status: p.status,
    name: project.name,
    dir: project.dir,
    gameId: p.gameId,
    ids: p.ids,
    ...(useId === undefined ? {} : { useId }),
    marker: identity.state === 'none' ? { state: 'none' } : { state: identity.state, file: identity.file },
    stage: p.stage,
    placeId: p.placeId,
    places: p.places.map(({ id, from }) => ({ id, from })),
    notes: { human: notes.human.length, agent: notes.agent, more: notes.more },
    checkpoints: git.state === 'found' ? git.checkpoints : null,
    tools: { files: tools.slice(0, TOOLS_SHOWN).map((t) => t.file), more: Math.max(0, tools.length - TOOLS_SHOWN) },
    issues: p.issues,
    fingerprint: p.fingerprint,
  };
}

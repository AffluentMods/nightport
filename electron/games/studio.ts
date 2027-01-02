import { WORKSPACES, workspaceRoles, usesGame, type WorkspaceId } from '../shared/workspace';
import { detectWorkspaces } from '../workspaces/detect';
// A game's studio: which chat has which job, the design notes in the project, and which version of the knowledge it
// uses. It is set up on a project I have already, and brought up to date later, always in the same three steps: a
// preview that changes nothing, the changes I ticked, and a way back.
//
// What makes the way back safe: before each change the journal gets what was there and what is put there. Taking a
// run back puts a thing back only while it still is what the run left: whatever was changed since stays, and is
// named. No chat, message, file or word of mine is ever replaced: files are only made where there is none, and a chat
// with a role of its own keeps it. No Electron imports.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { cardFile } from '../cards/write';
import { NO_CHATS } from '../chat/roles';
import { TEAM_TOOL } from '../chat/team-tool';
import { robloxCan, robloxOn, stillThatGame } from '../roblox/capabilities';
import { ENGINE_NAMES } from '../shared/game';
import {
  STUDIO_CHANGE_KINDS,
  STUDIO_DOC_IDS,
  STUDIO_MODE_INFO,
  STUDIO_RELEASES,
  STUDIO_ROLES,
  STUDIO_VERSION,
  type StudioApplied,
  type StudioApply,
  type StudioChange,
  type StudioChangeKind,
  type StudioChat,
  type StudioChoices,
  type StudioMember,
  type StudioMode,
  type StudioOutcome,
  type StudioPreview,
  type StudioRole,
  type StudioRoleId,
  type StudioRollback,
  type StudioRun,
  type StudioSeat,
  type StudioStatus,
} from '../shared/game-studio';
import {
  parseProjectProfileMap,
  projectProfileById,
  PROJECT_PROFILES_SETTING_KEY,
  type ProjectProfileId,
} from '../shared/project-profiles';
import type { Chat, Project, ProviderId, Team } from '../shared/types';
import { UserError } from '../store/repo';
import { inTransaction } from '../store/transaction';
import { createOnce } from '../vault/markdown';
import type { FoundGame } from './detect';
import { GAME_PROOF_TOOL } from './proof-tool';
import { DOCS, DOCS_DIR, docFile, docText, findNotes, SOURCES_FILE, sourcesText } from './studio-docs';
import { STUDIO_PACKS, type StudioPack } from './studio-packs';
import { suggestRoles } from './studio-suggest';
import { detectVrProject, vrPackSources, vrPackTopics, type VrSource, type VrTopic } from './studio-vr';

/** What there is to set up. Handed in, so a test can bring out a newer one. */
export interface StudioCatalog {
  version: number;
  releases: readonly { version: number; news: readonly string[] }[];
  roles: readonly StudioRole[];
  packs: readonly StudioPack[];
}
const CATALOG: StudioCatalog = {
  version: STUDIO_VERSION,
  releases: STUDIO_RELEASES,
  roles: STUDIO_ROLES,
  packs: STUDIO_PACKS,
};

type RoleWords = { name: string; instruction: string };
/** A builder's place on a team, with the standing job it has there. */
export interface StudioPlace {
  chatId: number;
  name: string;
  about: string;
}

export interface StudioDeps {
  db: DatabaseSync;
  store: {
    getSetting<T>(key: string, fallback: T): T;
    setSetting(key: string, value: unknown): void;
    getProject(id: number): Project;
    listProjects(): Project[];
    listChats(projectId: number): Chat[];
  };
  /** Files a chat away as I would: what it has open is closed first. */
  archiveChat(id: number): void;
  /** Something of mine is open in it that the history doesn't show: a terminal, a line I haven't sent. */
  inUse(chatId: number): boolean;
  /** The game in a project's folder. */
  game(dir: string): FoundGame | null;
  /** Its engine is on this PC; null when that can't be told. */
  installed(projectId: number): Promise<boolean | null>;
  /** "Check after every change" (electron/games/service.ts). */
  auto(projectId: number): boolean;
  setAuto(projectId: number, on: boolean): void;
  /** Chats that answer right now. */
  working(): number[];
  /** Nightport's own assistant, which has no job in a game. */
  leaveOut(chatId: number): boolean;
  /** The chat I picked to lead the project, when I did (project-lead.ts). */
  pickedLead?(projectId: number): number | null;
  /** Not a project of mine but Nightport's own place for chats. */
  notAProject(p: Project): boolean;
  setRole(chatId: number, role: RoleWords | null): void;
  /** Tells a chat that is going something, with its next message. */
  tellChat(chatId: number, text: string): void;
  /** Whether a chat's session can reach the other chats (CrewLink.reaches); it can where this isn't given. */
  reaches?(chatId: number): boolean;
  /** Throws in plain words when that AI can't be used. */
  makeChat(projectId: number, title: string, seat: StudioSeat, role: RoleWords): Promise<Chat>;
  /** It can change files, so it can be on a team. */
  builds(provider: ProviderId): boolean;
  maxBuilders: number;
  teams: {
    list(): Team[];
    make(projectId: number, leadChatId: number, builders: StudioPlace[]): number;
    /** Only the place and the job: nothing is handed out before joined(). */
    add(teamId: number, place: StudioPlace): void;
    /** Everything the new ones work with is there: waiting tasks can go to them. */
    joined(teamId: number, chatIds: number[]): void;
    remove(teamId: number, chatId: number): void;
    end(teamId: number): void;
  };
  /** My read rules keep that file from Nightport. */
  denied(abs: string): boolean;
  /** Where Shared inside Assets is. */
  sharedMedia?: string;
  changed(projectId: number): void;
  log(event: string, data: Record<string, unknown>): void;
  now?(): number;
  catalog?: StudioCatalog;
}

interface StudioRow {
  workspaces: WorkspaceId[];
  mode: StudioMode;
  version: number;
  /** What I was shown last: { setup: 1, "role:world": 3 }. */
  seen: Record<string, number>;
}
interface MemberRow {
  chat_id: number;
  role_id: StudioRoleId;
  brief_version: number;
  given_name: string | null;
  given_prompt: string | null;
}
interface RunRow {
  seq: number;
  id: string;
  project_id: number;
  kind: 'setup' | 'upgrade';
  mode: StudioMode;
  started_at: number;
  ended_at: number | null;
  undone_at: number | null;
  before: string | null;
  after: string | null;
  outcomes: string;
}
interface StepRow {
  n: number;
  change_id: string;
  label: string;
  state: 'doing' | 'done' | 'undone' | 'kept';
  undo: string;
}
interface Words {
  name: string | null;
  prompt: string | null;
}

/** What a step has to know to be taken back. */
type Undo =
  | { kind: 'initialWorkspace' }
  | { kind: 'profile'; before: ProjectProfileId | null }
  /** made: the folders it had to make, the deepest first. */
  | { kind: 'file'; rel: string; hash: string; made: string[] }
  | {
      kind: 'member';
      chatId: number;
      before: MemberRow | null;
      after: MemberRow | null;
      /** null: its words were left as they are. */
      words: { before: Words; after: Words } | null;
    }
  | { kind: 'chat'; chatId: number | null; title: string }
  /** said: the newest message of any chat when it was made. */
  | { kind: 'team'; teamId: number | null; made: boolean; added: number[]; said?: number }
  | { kind: 'auto' }
  | { kind: 'pack'; packId: string; before: number | null; after: number }
  | { kind: 'mode'; before: StudioMode; after: StudioMode; previous?: WorkspaceId[]; next?: WorkspaceId[] };

type Note = (undo: Undo) => void;
/** Does a change. How it can be taken back is written down with note() first. The text is what it made. */
type Run = (note: Note) => Promise<string | null> | string | null;
interface Planned {
  change: StudioChange;
  run: Run;
}
type Given = Partial<StudioChange> & Pick<StudioChange, 'id' | 'kind' | 'label' | 'detail'>;
/** Puts a change in the plan. The stamp is what the change was made from: another one means it changed since. */
type Add = (change: Given, run: Run, ...stamp: unknown[]) => void;

/** Left out, and why: not a failure. */
class LeftOut extends Error {}

/** A file's text whatever its line ends are: Git may change those. */
const hashOf = (text: string) => createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');
const stampOf = (...parts: unknown[]) => hashOf(JSON.stringify(parts)).slice(0, 16);
const wordsOf = (c: Chat): Words => ({ name: c.teamRoleName ?? null, prompt: c.teamRolePrompt ?? null });
const sameWords = (a: Words, b: Words) => (a.name ?? '') === (b.name ?? '') && (a.prompt ?? '') === (b.prompt ?? '');
const quoted = (c: Pick<Chat, 'title'>) => `"${c.title.slice(0, 60)}"`;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const LOGGED = 'It went wrong. The details are in the log.';
const BUSY = 'This project is being set up right now. Wait for it to finish.';
const YOURS = 'You changed its instructions yourself, so yours stay.';
/** How a note about a chat's job begins: a newer one takes the older one's place (handoff-notes.ts). */
export const JOB_NOTE = '[From Nightport: your job in the development workspace';

/** Still in place: to be taken back when I ask. */
const isOut = (s: StepRow) => s.state === 'done' || s.state === 'doing';
const sameMember = (a: MemberRow | null, b: MemberRow | null): boolean =>
  a === null || b === null ? a === b : a.role_id === b.role_id && a.brief_version === b.brief_version;

export class GameStudio {
  private readonly db: DatabaseSync;
  private readonly now: () => number;
  private readonly what: StudioCatalog;
  /** The setup, upgrade or way back that is going on in a project. */
  private readonly going = new Map<number, { requestId: string | null; done: Promise<unknown> }>();

  constructor(private readonly d: StudioDeps) {
    this.db = d.db;
    this.now = d.now ?? Date.now;
    this.what = d.catalog ?? CATALOG;
  }

  // ---------- What is kept ----------

  private row(projectId: number): StudioRow | null {
    const r = this.db
      .prepare('SELECT mode, version, seen, workspaces FROM game_studios WHERE project_id = ?')
      .get(projectId) as { mode: StudioMode; version: number; seen: string; workspaces: string } | undefined;
    return r
      ? {
          workspaces: JSON.parse(r.workspaces) as WorkspaceId[],
          mode: r.mode,
          version: r.version,
          seen: JSON.parse(r.seen) as Record<string, number>,
        }
      : null;
  }

  private setRow(projectId: number, r: StudioRow | null): void {
    if (!r) this.db.prepare('DELETE FROM game_studios WHERE project_id = ?').run(projectId);
    else
      this.db
        .prepare(
          `INSERT INTO game_studios (project_id, mode, version, seen,workspaces) VALUES (?, ?, ?, ?,?)
           ON CONFLICT (project_id) DO UPDATE SET mode = excluded.mode, version = excluded.version, seen = excluded.seen,workspaces=excluded.workspaces`,
        )
        .run(projectId, r.mode, r.version, JSON.stringify(r.seen), JSON.stringify(r.workspaces));
  }

  /** Who has a job. A chat I archived or moved to another project has none any more. */
  private members(projectId: number): MemberRow[] {
    return this.db
      .prepare(
        `SELECT m.chat_id, m.role_id, m.brief_version, m.given_name, m.given_prompt FROM game_studio_members m
           JOIN chats c ON c.id = m.chat_id
          WHERE m.project_id = ? AND c.project_id = m.project_id AND c.archived_at IS NULL ORDER BY m.chat_id`,
      )
      .all(projectId) as unknown as MemberRow[];
  }

  private member(projectId: number, chatId: number): MemberRow | null {
    return this.members(projectId).find((m) => m.chat_id === chatId) ?? null;
  }

  private setMember(projectId: number, chatId: number, m: MemberRow | null): void {
    if (!m)
      this.db.prepare('DELETE FROM game_studio_members WHERE project_id = ? AND chat_id = ?').run(projectId, chatId);
    else
      this.db
        .prepare(
          `INSERT OR REPLACE INTO game_studio_members (project_id, chat_id, role_id, brief_version, given_name, given_prompt)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(projectId, chatId, m.role_id, m.brief_version, m.given_name, m.given_prompt);
  }

  private packsOf(projectId: number): Map<string, number> {
    const rows = this.db
      .prepare('SELECT pack_id, version FROM game_studio_packs WHERE project_id = ?')
      .all(projectId) as { pack_id: string; version: number }[];
    return new Map(rows.map((r) => [r.pack_id, r.version]));
  }

  private setPack(projectId: number, packId: string, version: number | null): void {
    if (version === null)
      this.db.prepare('DELETE FROM game_studio_packs WHERE project_id = ? AND pack_id = ?').run(projectId, packId);
    else
      this.db
        .prepare('INSERT OR REPLACE INTO game_studio_packs (project_id, pack_id, version) VALUES (?, ?, ?)')
        .run(projectId, packId, version);
  }

  /** True when the project targets VR/headsets by workspace, XR specialist, or detected OpenXR/VR metadata. */
  private isVrRelevant(
    project: Project,
    workspaces: readonly WorkspaceId[],
    game: FoundGame | null,
    roles: ReadonlySet<StudioRoleId>,
  ): boolean {
    if (workspaces.includes('vr') || roles.has('xr')) return true;
    return detectVrProject(project.path, game, this.d.denied).length > 0;
  }

  /** The parts of the knowledge that are for this project, its engine, its workspaces and the jobs it has. */
  private packsFor(
    game: FoundGame | null,
    roles: ReadonlySet<StudioRoleId>,
    vr = false,
    installed: ReadonlyMap<string, number> = new Map(),
  ): StudioPack[] {
    return this.what.packs.filter(
      (p) =>
        p.version > 0 &&
        (!p.engine || p.engine === game?.engine) &&
        (!p.role || roles.has(p.role)) &&
        (!p.roles || p.roles.some((r) => roles.has(r))) &&
        (!p.workspace || (p.workspace === 'vr' && (vr || installed.has(p.id)))),
    );
  }

  private roleOf(id: string): StudioRole | null {
    return this.what.roles.find((r) => r.id === id) ?? null;
  }

  private gameIn(p: Project): FoundGame | null {
    try {
      return this.d.game(p.path);
    } catch {
      return null;
    }
  }

  private profiles(): Record<string, ProjectProfileId> {
    return parseProjectProfileMap(this.d.store.getSetting<unknown>(PROJECT_PROFILES_SETTING_KEY, {}));
  }

  private profile(projectId: number): ProjectProfileId | null {
    return this.profiles()[String(projectId)] ?? null;
  }

  private setProfile(projectId: number, id: ProjectProfileId | null): void {
    const all = { ...this.profiles() };
    if (id === null) delete all[String(projectId)];
    else all[String(projectId)] = id;
    this.d.store.setSetting(PROJECT_PROFILES_SETTING_KEY, all);
  }

  // ---------- What is there ----------

  /** What is newer than what I was shown last, one line each. */
  private news(row: StudioRow, packs: readonly StudioPack[], installed: ReadonlyMap<string, number>): string[] {
    const setup = row.seen.setup ?? row.version;
    return [
      ...this.what.releases.filter((r) => r.version > setup && r.version <= this.what.version).flatMap((r) => r.news),
      ...packs
        .filter((p) => {
          const seen = row.seen[p.id] ?? 0;
          if (p.version <= seen) return false;
          // Opt-in packs notify once when first relevant, and thereafter only when adopted.
          return !p.optIn || installed.has(p.id) || seen === 0;
        })
        .map((p) => `${p.title}: ${p.news || 'better knowledge.'}`),
    ];
  }

  /** The newest of everything, as shown to me now. */
  private seenNow(row: StudioRow | null): Record<string, number> {
    const packs = Object.fromEntries(this.what.packs.filter((p) => p.version > 0).map((p) => [p.id, p.version]));
    return { ...row?.seen, ...packs, setup: this.what.version };
  }

  status(projectId: number): StudioStatus {
    const project = this.d.store.getProject(projectId);
    const game = this.gameIn(project);
    const row = this.row(projectId);
    const members = this.members(projectId);
    const workspaces = row?.workspaces ?? [];
    const roles = new Set(members.map((m) => m.role_id));
    const effectiveGame = row && !usesGame(workspaces) ? null : game;
    const has = this.packsOf(projectId);
    const vr = this.isVrRelevant(project, workspaces, effectiveGame, roles);
    const packs = this.packsFor(effectiveGame, roles, vr, has);
    const news = row ? this.news(row, packs, has) : [];
    const isGame = game !== null || this.profile(projectId) === 'game';
    return {
      projectId,
      state: row ? (news.length ? 'upgrade' : 'current') : isGame ? 'ready' : 'none',
      engine: game?.engine ?? null,
      engineVersion: game?.version ?? null,
      workspaces: row?.workspaces ?? [],
      mode: row?.mode ?? null,
      version: row?.version ?? null,
      latestVersion: this.what.version,
      packs: packs.map((p) => ({
        id: p.id,
        title: p.title,
        has: has.get(p.id) ?? null,
        latest: p.version,
        news: p.news,
      })),
      members: members.map((m): StudioMember => ({ chatId: m.chat_id, roleId: m.role_id })),
      news,
      lastRunId: this.runs(projectId).find((r) => !r.undone_at && this.steps(r.id).some(isOut))?.id ?? null,
    };
  }

  /** Every project that is a game or is set up as one. One folder is looked at a time, so the window never waits. */
  async statuses(): Promise<StudioStatus[]> {
    const out: StudioStatus[] = [];
    for (const p of this.d.store.listProjects()) {
      if (this.d.notAProject(p)) continue;
      await new Promise((next) => setImmediate(next));
      try {
        const s = this.status(p.id);
        if (s.state !== 'none') out.push(s);
      } catch {
        // Taken off the list meanwhile.
      }
    }
    return out;
  }

  /** "Upgrade available" stays away until there is something newer still. */
  later(projectId: number): StudioStatus {
    const row = this.row(projectId);
    if (row) {
      this.setRow(projectId, { ...row, seen: this.seenNow(row) });
      this.d.changed(projectId);
    }
    return this.status(projectId);
  }

  // ---------- For the chats ----------

  /** A chat's job in its project's studio. */
  jobOf(chatId: number): { projectId: number; mode: StudioMode; role: StudioRole } | null {
    const r = this.db
      .prepare(
        `SELECT m.project_id, m.role_id, s.mode FROM game_studio_members m
           JOIN chats c ON c.id = m.chat_id AND c.project_id = m.project_id AND c.archived_at IS NULL
           JOIN game_studios s ON s.project_id = m.project_id
          WHERE m.chat_id = ?`,
      )
      .get(chatId) as { project_id: number; role_id: string; mode: StudioMode } | undefined;
    const role = r && this.roleOf(r.role_id);
    return r && role ? { projectId: r.project_id, mode: r.mode, role } : null;
  }

  /**
   * The knowledge a chat works with: what holds for every game, its engine's, and its job's, each in the version this
   * project uses. Only what there is, not the text: that is knowledgeText(), when it is needed.
   */
  knowledgeFor(chatId: number): { id: string; title: string; version: number }[] {
    const job = this.jobOf(chatId);
    if (!job) return [];
    const project = this.d.store.getProject(job.projectId);
    const workspaces = this.row(job.projectId)?.workspaces ?? [];
    const game = usesGame(workspaces) ? this.gameIn(project) : null;
    const roles = new Set(this.members(job.projectId).map((m) => m.role_id));
    roles.add(job.role.id);
    const vr = this.isVrRelevant(project, workspaces, game, roles);
    const has = this.packsOf(job.projectId);
    return this.what.packs.flatMap((p) => {
      const version = has.get(p.id);
      const mine =
        (!p.engine || p.engine === game?.engine) &&
        (!p.role || p.role === job.role.id) &&
        (!p.roles || p.roles.includes(job.role.id)) &&
        (!p.workspace || (p.workspace === 'vr' && vr));
      return version && mine ? [{ id: p.id, title: p.title, version }] : [];
    });
  }

  knowledgeText(projectId: number, packId: string): string | null {
    const r = this.db
      .prepare(
        `SELECT k.body FROM game_studio_packs p JOIN game_knowledge k ON k.pack_id = p.pack_id AND k.version = p.version
          WHERE p.project_id = ? AND p.pack_id = ?`,
      )
      .get(projectId, packId) as { body: string } | undefined;
    return r?.body ?? null;
  }

  /** On-demand retrieval of an installed pack's pinned text, topics, official sources and version limits. */
  knowledgeDetail(
    projectId: number,
    packId: string,
  ): {
    id: string;
    title: string;
    version: number;
    body: string;
    sources: readonly VrSource[];
    topics: readonly VrTopic[];
  } | null {
    const version = this.packsOf(projectId).get(packId);
    if (version === undefined) return null;
    const body = this.knowledgeText(projectId, packId);
    if (body === null) return null;
    const pack = this.what.packs.find((p) => p.id === packId);
    return {
      id: packId,
      title: pack?.title ?? packId,
      version,
      body,
      sources: pack?.sources ?? vrPackSources(packId),
      topics: vrPackTopics(packId),
    };
  }

  /** The chat I picked to lead, while it is one of the project's own. */
  private picked(projectId: number): number | null {
    const id = this.d.pickedLead?.(projectId) ?? null;
    return id !== null && this.d.store.listChats(projectId).some((c) => c.id === id && !c.helperOf) ? id : null;
  }

  // A team can predate workspace setup and keep its own lead without a studio role, and so can a chat I picked.
  private teamLeads(projectId: number): number[] {
    const picked = this.picked(projectId);
    const led = (
      this.db
        .prepare(`SELECT DISTINCT c.id FROM teams t JOIN chats c ON c.id=t.lead_chat_id
      WHERE t.project_id=? AND c.project_id=t.project_id AND t.ended_at IS NULL AND c.archived_at IS NULL`)
        .all(projectId) as { id: number }[]
    ).map((c) => c.id);
    return [...new Set([...(picked === null ? [] : [picked]), ...led])].filter((id) => !this.d.leaveOut(id));
  }

  /** The chat whose job here is to lead, when there is one. */
  leadMember(projectId: number): number | null {
    return this.members(projectId).find((m) => m.role_id === 'studio-lead')?.chat_id ?? null;
  }

  /** The chat that leads here: the one I picked, the one with that job, or else the lead of the project's team. */
  private leadOf(projectId: number): { chatId: number; title: string } | null {
    const id = this.picked(projectId) ?? this.leadMember(projectId) ?? this.teamLeads(projectId)[0];
    const c = this.d.store.listChats(projectId).find((x) => x.id === id);
    return c ? { chatId: c.id, title: c.title } : null;
  }

  /** [chats]: whether the lead's session can reach the other chats; without them it is sent to no tool of theirs. */
  private leadBrief(projectId: number, chatId: number, chats: boolean): string {
    const row = this.row(projectId);
    if (!row) return '';
    const engine = usesGame(row.workspaces) ? this.gameIn(this.d.store.getProject(projectId))?.engine : null;
    const team = this.d.teams.list().find((t) => t.projectId === projectId && t.leadChatId === chatId);
    const roster = this.members(projectId).map((m) => m.chat_id + '=' + m.role_id);
    const packs = [...this.packsOf(projectId)].map(([id, v]) => id + ' v' + v);
    const short = (list: string[]) =>
      list.slice(0, 32).join(', ') + (list.length > 32 ? ' (more in workspace setup)' : '');
    return [
      'Workspace lead review: ' + row.workspaces.join(', ') + ' (' + row.mode + ', setup v' + row.version + ').',
      'Assigned chat IDs: ' + (short(roster) || 'none') + '. Knowledge: ' + (short(packs) || 'none') + '.',
      team
        ? `Team builders at briefing: ${team.builders.join(', ') || 'none'}. ${chats ? `Confirm current eligibility with ${TEAM_TOOL} list before assigning.` : 'That may have changed since.'} A role alone does not add a builder.`
        : 'You have no team to dispatch here. A specialist role alone does not add a builder.',
      'Review the current plan, saved decisions, custom roles, open tasks and missing coverage before delegating. Report gaps and next steps. Keep user changes. Distinguish verified results from pending human checks.',
      `Assets > Shared holds reusable media for every project${this.d.sharedMedia ? ` in ${this.d.sharedMedia}` : ''}. Copy before editing, preserve licences and keep deliverables out of temp. Project checks require selection and Allow and run in the desktop window. Review failures, changed files and test counts.`,
      ...(engine && this.checkable(projectId, engine)
        ? [
            'Game work says beforehand what it has to show before it counts as done: engine checks that pass, a picture ' +
              'of it running, the speed it holds, a run on a real device, or a word only the user can give. ' +
              (chats
                ? `Ask for it in the initial hand_out for each task (${TEAM_TOOL}, proof), and write it down for work outside a team (${GAME_PROOF_TOOL}). Tasks ` +
                  `already listed may have proof. Check first and add missing proof to waiting tasks (${TEAM_TOOL}, change).`
                : 'Say it with each task you plan.') +
              (engine === 'roblox'
                ? " This game's checks only read its files: how it plays has to be shown some other way."
                : ''),
          ]
        : []),
      (chats
        ? 'If another project can help, use list_chats with others true and find, then message_chat with the returned ID and matching title. Share only relevant context. '
        : '') + 'This briefing grants no permission to run checks, change files or send messages.',
    ].join('\n');
  }

  /**
   * What a chat with a job is told when its session starts, next to its role. Short: every session has it.
   * [chats]: whether that session can reach the other chats.
   */
  note(chatId: number, chats = true): string {
    const job = this.jobOf(chatId);
    if (!job) {
      const c = this.db
        .prepare(
          'SELECT c.project_id FROM chats c JOIN game_studios s ON c.project_id=s.project_id WHERE c.id=? AND c.archived_at IS NULL',
        )
        .get(chatId) as { project_id: number } | undefined;
      return c && this.teamLeads(c.project_id).includes(chatId) ? this.leadBrief(c.project_id, chatId, chats) : '';
    }
    let notes: boolean;
    try {
      notes =
        usesGame(this.row(job.projectId)?.workspaces ?? []) &&
        existsSync(path.join(this.d.store.getProject(job.projectId).path, DOCS_DIR));
    } catch {
      return '';
    }
    const ids = this.row(job.projectId)?.workspaces ?? [];
    const profiles = WORKSPACES.filter((w) => ids.includes(w.id));
    const relevant = profiles.filter(
      (w) =>
        w.roles.includes(job.role.id) ||
        job.role.id === 'studio-lead' ||
        job.role.id === 'reviewer' ||
        job.role.id === 'qa',
    );
    const guidance = this.knowledgeFor(chatId).flatMap(({ id, title, version }) => {
      const body = this.knowledgeText(job.projectId, id);
      return body ? [`${title} (v${version}): ${body}`] : [];
    });
    return [
      `This project is set up as a development workspace, and your job in it is: ${job.role.name}. ${job.role.about}`,
      relevant.length
        ? 'Workspace checks to consider: ' +
          [...new Set(relevant.flatMap((w) => w.checks))].slice(0, 10).join(', ') +
          '.'
        : '',
      !usesGame(ids) && existsSync(path.join(this.d.store.getProject(job.projectId).path, 'docs/workspace/overview.md'))
        ? 'Consult docs/workspace/overview.md for project decisions. Draft suggestions require confirmation.'
        : '',
      job.role.id === 'studio-lead' || this.teamLeads(job.projectId).includes(chatId)
        ? this.leadBrief(job.projectId, chatId, chats)
        : '',
      ...guidance,
      notes
        ? `Its design notes are in ${DOCS_DIR}: read the ones your task touches before you start, and write down there what is decided or turned down, and why. For drafts, check the original HANDOFF.md, PLAN.md and DESIGN.md if present. Cite file and line for decisions. Drafts are not settled. Where they differ from a skill or from general knowledge, they count.`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  // ---------- The plan ----------

  private teamWith(chatId: number): Team | null {
    return this.d.teams.list().find((t) => t.leadChatId === chatId || t.builders.includes(chatId)) ?? null;
  }

  private teamIn(projectId: number, leadId: number | null): Team | null {
    const here = this.d.teams.list().filter((t) => t.projectId === projectId);
    return here.find((t) => leadId !== null && t.leadChatId === leadId) ?? (here.length === 1 ? here[0]! : null);
  }

  private evidence(c: Chat) {
    const team = this.teamWith(c.id);
    const projectPath = this.d.store.getProject(c.projectId).path;
    const roots = [c.worktreePath, projectPath].filter((r): r is string => Boolean(r));
    const toRel = (raw: string): string | null => {
      const s = raw.trim();
      if (!s || s.length > 260 || /[\0\r\n]/.test(s)) return null;
      const isWinAbs = /^[A-Za-z]:[\\/]/.test(s);
      const isPosixAbs = s.startsWith('/');
      if (!isWinAbs && !isPosixAbs) {
        const norm = s
          .replace(/\\/g, '/')
          .replace(/^\.\/+/, '')
          .replace(/\/+/g, '/');
        const parts = norm.split('/').filter(Boolean);
        return parts.length > 0 && !parts.some((p) => p === '..' || p === '.') ? parts.join('/') : null;
      }
      const pMod = isWinAbs ? path.win32 : path.posix;
      const fold = (v: string) => (isWinAbs || process.platform === 'win32' ? v.toLowerCase() : v);
      const target = pMod.resolve(s);
      for (const root of roots) {
        if (isWinAbs !== /^[A-Za-z]:[\\/]/.test(root) && isPosixAbs !== root.startsWith('/')) continue;
        const base = pMod.resolve(root);
        const rel = pMod.relative(fold(base), fold(target));
        if (!rel || rel.startsWith('..') || pMod.isAbsolute(rel)) continue;
        // Preserve original case by slicing the resolved path when possible.
        const rawRel = pMod.relative(base, target);
        const finalRel = !rawRel || rawRel.startsWith('..') || pMod.isAbsolute(rawRel) ? rel : rawRel;
        const posix = finalRel.replace(/\\/g, '/').replace(/\/+/g, '/');
        if (posix && !posix.split('/').some((seg) => seg === '..' || seg === '.')) return posix;
      }
      return null;
    };

    const asked = this.db
      .prepare(
        `SELECT substr(text, 1, 1500) AS t FROM messages WHERE chat_id = ? AND author = 'affluent' AND kind = 'text'
          ORDER BY id DESC LIMIT 40`,
      )
      .all(c.id) as { t: string }[];
    const tasks = this.db
      .prepare('SELECT title, files FROM team_tasks WHERE chat_id = ? ORDER BY updated_at DESC LIMIT 40')
      .all(c.id) as { title: string; files: string }[];

    const files: string[] = [];
    const pushFile = (raw: unknown) => {
      if (files.length >= 200 || typeof raw !== 'string') return;
      const rel = toRel(raw);
      if (rel) files.push(rel);
    };

    // Bounded local file-touch evidence from recent successful edit/write/patch tool calls (paths only, never bodies).
    const directEdits = this.db
      .prepare(
        `SELECT COALESCE(
            json_extract(input, '$.file_path'),
            json_extract(input, '$.notebook_path'),
            json_extract(input, '$.path')
          ) AS p
         FROM tool_events
         WHERE chat_id = ?
           AND tool IN ('Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'write_file', 'edit_file', 'replace')
           AND decision IN ('auto', 'allowed')
           AND (ok IS NULL OR ok = 1)
           AND json_valid(input) = 1
         ORDER BY id DESC LIMIT 120`,
      )
      .all(c.id) as { p: string | null }[];
    for (const r of directEdits) pushFile(r.p);

    const patchEdits = this.db
      .prepare(
        `SELECT json_extract(j.value, '$.path') AS p
         FROM (
           SELECT input FROM tool_events
           WHERE chat_id = ?
             AND tool = 'Patch'
             AND decision IN ('auto', 'allowed')
             AND (ok IS NULL OR ok = 1)
             AND json_valid(input) = 1
             AND json_type(input, '$.changes') = 'array'
           ORDER BY id DESC LIMIT 40
         ) e, json_each(e.input, '$.changes') j
         WHERE CASE WHEN j.type = 'object' THEN
           COALESCE(json_extract(j.value, '$.kind'), '') != 'delete'
           AND json_type(j.value, '$.path') = 'text' END
         LIMIT 120`,
      )
      .all(c.id) as { p: string | null }[];
    for (const r of patchEdits) pushFile(r.p);

    for (const t of tasks) {
      if (files.length >= 200) break;
      try {
        const list = JSON.parse(t.files) as unknown;
        if (Array.isArray(list)) {
          for (const item of list.slice(0, 40)) pushFile(item);
        }
      } catch {
        // Ignore malformed task file JSON.
      }
    }

    return {
      chatId: c.id,
      title: c.title,
      called: [c.teamRoleName?.trim(), team?.jobs[c.id]?.name].filter((n): n is string => Boolean(n)),
      leads: team?.leadChatId === c.id,
      picked: this.picked(c.projectId) === c.id,
      tasks: tasks.map((t) => t.title),
      asked: asked.map((r) => r.t),
      files,
    };
  }

  /** A role I wrote, or a huddle gave: not a bare name for a place on a team, nor the words the studio gave it. */
  private ownRole(c: Chat, m: MemberRow | null): string | null {
    const has = wordsOf(c);
    if (!has.name?.trim() && !has.prompt?.trim()) return null;
    if (m?.given_name && sameWords(has, { name: m.given_name, prompt: m.given_prompt })) return null;
    const job = this.teamWith(c.id)?.jobs[c.id]?.name.slice(0, 40);
    const place = /^(Lead|Builder \d+)$/.test(has.name ?? '') || has.name === job;
    return !has.prompt?.trim() && place ? null : has.name?.trim() || 'a role without a name';
  }

  /** "World builder", or "World builder 2" when another chat of the project is called that already. */
  private nameFor(projectId: number, role: StudioRole, chatId: number | null): string {
    const taken = new Set(this.d.store.listChats(projectId).flatMap((c) => (c.id === chatId ? [] : [c.teamRoleName])));
    for (let n = 1; ; n++) {
      const name = n === 1 ? role.name : `${role.name} ${n}`;
      if (!taken.has(name)) return name;
    }
  }

  /** Every change there is to make, with what it takes to make it. It changes nothing itself. */
  private plan(projectId: number, choices: StudioChoices) {
    const project = this.d.store.getProject(projectId);
    if (this.d.notAProject(project)) throw new UserError('Choose a project with a folder of its own.');
    if (!existsSync(project.path)) throw new UserError(`The folder of ${project.name} isn't there right now.`);
    const detectedGame = this.gameIn(project);
    const detected = detectWorkspaces(project.path, detectedGame?.engine);
    const row = this.row(projectId);
    const preferred =
      choices.workspaces ??
      row?.workspaces ??
      (detected.length ? detected.map((d) => d.id) : [this.profile(projectId) ?? 'custom']);
    const workspaces = WORKSPACES.filter((w) => preferred.includes(w.id)).map((w) => w.id);
    if (!workspaces.length) throw new UserError('Choose at least one kind of project.');
    const allowed = workspaceRoles(workspaces);
    const gaming = usesGame(workspaces);
    const game = gaming ? detectedGame : null;
    const mode = choices.mode ?? row?.mode ?? 'studio';
    const chats = this.d.store.listChats(projectId).filter((c) => !c.helperOf && !this.d.leaveOut(c.id));
    const members = new Map(this.members(projectId).map((m) => [m.chat_id, m]));
    const leadId = [...members.values()].find((m) => m.role_id === 'studio-lead')?.chat_id ?? null;
    const team = this.teamIn(projectId, leadId);
    const changes: Planned[] = [];
    const add: Add = (c, run, ...stamp) =>
      changes.push({
        change: {
          from: null,
          to: null,
          files: [],
          supported: true,
          reason: null,
          selected: true,
          chatId: null,
          roleId: null,
          needsSeat: false,
          ...c,
          // Who joins a team follows from what else I tick: only another team or lead makes it another change.
          stamp: stampOf(
            c.id,
            row?.workspaces,
            workspaces,
            mode,
            ...(c.kind === 'team' ? [] : [c.from ?? null, c.to ?? null]),
            ...stamp,
          ),
        },
        run,
      });

    if (gaming) {
      this.planEngine(projectId, game, add);
      this.planDocs(project, game, add);
    } else {
      const rel = 'docs/workspace/overview.md';
      if (!existsSync(path.join(project.path, rel))) {
        const sections = WORKSPACES.filter((w) => workspaces.includes(w.id)).map(
          (w) => '## ' + w.title + '\n\n' + w.checks.map((c) => '- [ ] ' + c).join('\n'),
        );
        const draft = [
          '# Workspace overview',
          'Draft. Confirm the goals and baseline before adopting these checks.',
          '## Goals and constraints',
          '## Decisions and tradeoffs',
          '## How to build and test',
          ...sections,
          '## Known issues and evidence',
          '',
        ].join('\n\n');
        add(
          {
            id: 'docs:overview',
            kind: 'docs',
            label: 'Project overview and verification checklist',
            to: rel,
            files: [rel],
            selected: false,
            detail: 'Create an optional draft for goals, decisions and checks. Existing notes stay untouched.',
          },
          (note) => this.writeNew(project, rel, draft, note),
        );
      }
    }
    const { shown, after } = this.planJobs(projectId, chats, members, choices, add, allowed);

    // Jobs nobody has. I choose the AI for each: that decides what it costs.
    const wanted = new Set<StudioRoleId>(
      mode === 'quick'
        ? ['studio-lead']
        : mode === 'studio_pro'
          ? allowed
          : gaming
            ? [
                ...STUDIO_MODE_INFO[mode].roles,
                ...WORKSPACES.filter((w) => workspaces.includes(w.id)).map((w) => w.roles[0]!),
              ]
            : [
                'studio-lead',
                ...WORKSPACES.filter((w) => workspaces.includes(w.id)).map((w) => w.roles[0]!),
                'reviewer',
                'qa',
              ],
    );
    const seats = new Map((choices.create ?? []).map((s) => [s.roleId, s.seat]));
    const filled = new Set(after.values());
    const making: StudioRoleId[] = [];
    for (const role of this.what.roles) {
      const seat = seats.get(role.id);
      if (!allowed.includes(role.id) || filled.has(role.id) || (!seat && !wanted.has(role.id))) continue;
      if (seat) making.push(role.id);
      add(
        {
          id: `create:${role.id}`,
          kind: 'create',
          label: `New chat: ${role.name}`,
          detail: `${role.about} It costs nothing until it gets work.`,
          to: role.name,
          selected: Boolean(seat),
          roleId: role.id,
          needsSeat: !seat,
        },
        (note) => this.create(project, role, seat ?? null, note),
      );
    }

    if (mode !== 'quick') this.planTeam(projectId, team, chats, after, making, add);
    if (gaming) this.planTesting(projectId, game, add);

    // Better words for a job, for the chats that still have the ones they were given.
    for (const m of members.values()) {
      const role = this.roleOf(m.role_id);
      const c = chats.find((x) => x.id === m.chat_id);
      if (!role || !c || m.given_name === null || role.version <= m.brief_version) continue;
      if (after.get(c.id) !== m.role_id) continue;
      const same = sameWords(wordsOf(c), { name: m.given_name, prompt: m.given_prompt });
      add(
        {
          id: `brief:${c.id}`,
          kind: 'brief',
          label: `Better instructions for ${quoted(c)}`,
          detail: `The newer description of the ${role.name.toLowerCase()}'s job. It hears of it with its next message.`,
          from: m.given_prompt,
          to: role.brief,
          supported: same,
          selected: same,
          reason: same ? null : YOURS,
          chatId: c.id,
          roleId: role.id,
        },
        (note) => this.rebrief(projectId, c.id, role, note),
      );
    }

    const activeRoles = new Set([...after.values(), ...making]);
    const vr = this.isVrRelevant(project, workspaces, game, activeRoles);
    this.planKnowledge(projectId, this.packsFor(game, activeRoles, vr, this.packsOf(projectId)), add);

    const changed = JSON.stringify(row?.workspaces) !== JSON.stringify(workspaces);
    const names = (ids: WorkspaceId[]) =>
      WORKSPACES.filter((w) => ids.includes(w.id))
        .map((w) => w.title)
        .join(', ');
    if ((!row && (!gaming || workspaces.length > 1)) || (row && (row.mode !== mode || changed)))
      add(
        {
          id: changed ? 'workspaces' : 'mode',
          kind: 'mode',
          label: `Work as ${STUDIO_MODE_INFO[mode].name}`,
          detail: STUDIO_MODE_INFO[mode].about,
          from: row ? (changed ? names(row.workspaces) + ' / ' : '') + STUDIO_MODE_INFO[row.mode].name : null,
          to: (changed ? names(workspaces) + ' / ' : '') + STUDIO_MODE_INFO[mode].name,
        },
        (note) => {
          if (row) {
            note({ kind: 'mode', before: row.mode, after: mode, previous: row.workspaces, next: workspaces });
            this.setRow(projectId, { ...row, mode, workspaces });
          } else note({ kind: 'initialWorkspace' });
          return null;
        },
      );

    const rank = (p: Planned) => STUDIO_CHANGE_KINDS.indexOf(p.change.kind);
    changes.sort((a, b) => rank(a) - rank(b));
    return { project, workspaces, detected, game, row, mode, chats: shown, team, after, wanted, changes };
  }

  /** A game's chats are pointed to the skills and tools for its engine first. */
  private planEngine(projectId: number, game: FoundGame | null, add: Add): void {
    const profile = this.profile(projectId);
    if (profile === 'game') return;
    const was = projectProfileById(profile)?.title ?? null;
    const engine = game ? ENGINE_NAMES[game.engine] : 'games';
    add(
      {
        id: 'engine',
        kind: 'engine',
        label: `Tools and skills for ${engine}`,
        detail: `Marks the project as a game, so its chats get the ones for ${engine} first. Nothing is installed.`,
        from: was ?? 'No kind chosen',
        to: 'Game',
        // I chose another kind myself: that stays unless I tick this.
        selected: was === null,
      },
      (note) => {
        note({ kind: 'profile', before: profile });
        this.setProfile(projectId, 'game');
        return null;
      },
    );
  }

  private planDocs(project: Project, game: FoundGame | null, add: Add): void {
    const notes = findNotes(project.path, this.d.denied);
    let there = new Set<string>();
    try {
      // In small letters: Windows and macOS don't tell them apart.
      there = new Set(readdirSync(path.join(project.path, DOCS_DIR)).map((f) => f.toLowerCase()));
    } catch {
      // None yet.
    }
    for (const id of STUDIO_DOC_IDS) {
      if (there.has(`${id}.md`)) continue;
      const rel = docFile(id);
      add(
        {
          id: `docs:${id}`,
          kind: 'docs',
          label: DOCS[id].title,
          detail:
            'A draft with what belongs in it and links to the parts of your notes about it. The studio lead fills it in from your existing work. No model runs for it now.',
          to: rel,
          files: [rel],
        },
        (note) => this.writeNew(project, rel, docText(id, game, notes), note),
      );
    }
    if (!notes.length || there.has('sources.md')) return;
    const some = notes.slice(0, 4).map((n) => n.path);
    add(
      {
        id: 'import',
        kind: 'import',
        label: `Point the studio to ${count(notes.length, 'note')} you have`,
        detail: `Lists them for every specialist: ${some.join(', ')}${notes.length > 4 ? ' and more' : ''}. They stay where they are, unchanged.`,
        to: SOURCES_FILE,
        files: [SOURCES_FILE],
      },
      (note) => this.writeNew(project, SOURCES_FILE, sourcesText(notes), note),
    );
  }

  /** Who does what: my choice, else what a chat has already, else what fits it. */
  private planJobs(
    projectId: number,
    chats: Chat[],
    members: Map<number, MemberRow>,
    choices: StudioChoices,
    add: Add,
    allowed: StudioRoleId[],
  ): { shown: StudioChat[]; after: Map<number, StudioRoleId> } {
    const chosen = new Map((choices.assignments ?? []).map((a) => [a.chatId, a.roleId]));
    for (const id of chosen.keys())
      if (!chats.some((c) => c.id === id)) throw new UserError('One of those chats is no longer in this project.');
    const suggested = suggestRoles(
      chats.filter((c) => !members.has(c.id)).map((c) => this.evidence(c)),
      new Set([...members.values()].map((m) => m.role_id)),
      allowed,
    );
    const working = new Set(this.d.working());
    const shown: StudioChat[] = [];
    /** Who has a job once all that is ticked to begin with is done. */
    const after = new Map<number, StudioRoleId>([...members].map(([id, m]) => [id, m.role_id]));
    const said = this.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ?');
    for (const c of chats) {
      const m = members.get(c.id) ?? null;
      const own = this.ownRole(c, m);
      const suggestion = suggested.get(c.id) ?? null;
      shown.push({
        chatId: c.id,
        title: c.title,
        provider: c.provider,
        working: working.has(c.id),
        messages: (said.get(c.id) as { n: number }).n,
        roleId: m?.role_id ?? null,
        ownRole: own,
        suggestion,
      });
      const mine = chosen.has(c.id);
      const want = mine ? (chosen.get(c.id) ?? null) : (m?.role_id ?? suggestion?.roleId ?? null);
      const role = want && this.roleOf(want);
      if (want === (m?.role_id ?? null) || (want && !role)) continue;
      if (want && !allowed.includes(want) && want !== m?.role_id)
        throw new UserError('Choose a role that fits this kind of project.');
      const selected = mine || suggestion?.sure !== 'low';
      if (selected && want) after.set(c.id, want);
      else if (selected) after.delete(c.id);
      const why = mine || !suggestion ? '' : `${suggestion.reason} `;
      const words = own
        ? `Your own role for it (${own}) stays word for word.`
        : 'It hears of it with its next message.';
      add(
        {
          id: `assign:${c.id}`,
          kind: 'assign',
          label: role ? `${quoted(c)} is your ${role.name}` : `${quoted(c)} has no job any more`,
          detail: `${why}${words} Its messages, model and settings stay as they are.`,
          from: m ? (this.roleOf(m.role_id)?.name ?? m.role_id) : 'No job',
          to: role ? role.name : 'No job',
          selected,
          chatId: c.id,
          roleId: want,
        },
        (note) => this.assign(projectId, c.id, role, note),
        own,
      );
    }
    return { shown, after };
  }

  private planTeam(
    projectId: number,
    team: Team | null,
    chats: Chat[],
    after: Map<number, StudioRoleId>,
    making: readonly StudioRoleId[],
    add: Add,
  ): void {
    const joins = chats.filter((c) => after.has(c.id) && after.get(c.id) !== 'studio-lead' && this.fits(c));
    const made = making.filter((r) => r !== 'studio-lead');
    const free = joins.length + made.length;
    const n = Math.min(free, this.d.maxBuilders - (team?.builders.length ?? 0));
    const leads =
      making.includes('studio-lead') || chats.some((c) => after.get(c.id) === 'studio-lead' && this.fits(c));
    if (n <= 0 || (!team && !leads)) return;
    const lead = team ? chats.find((c) => c.id === team.leadChatId) : null;
    const full =
      free > n ? ` A team has up to ${this.d.maxBuilders} builders, so ${count(free - n, 'chat')} can't join.` : '';
    const waits = team && !team.paused && team.tasks.some((t) => t.state === 'waiting');
    add(
      {
        id: 'team',
        kind: 'team',
        label: team
          ? `${count(n, 'chat')} ${n === 1 ? 'joins' : 'join'} your team`
          : 'One team, with a shared work list',
        detail: team
          ? `${lead ? `${quoted(lead)} keeps leading it. ` : ''}Its tasks and the chats on it stay as they are.${
              waits ? ' Tasks that wait for a builder go to the new ones as soon as the setup is done.' : ''
            }${full}`
          : `The studio lead writes the plan and hands out the work. Nothing is built until you say yes to the plan.${full}`,
        from: team ? count(team.builders.length, 'builder') : 'No team',
        to: count((team?.builders.length ?? 0) + n, 'builder'),
      },
      (note) => this.joinTeam(projectId, team, note),
      team?.id ?? null,
      team?.leadChatId ?? null,
    );
  }

  /** A chat that can take a place on a team: it changes files, in the project's own folder, and is on none yet. */
  private fits(c: Chat): boolean {
    return this.d.builds(c.provider) && !c.worktreePath && !c.helperOf && this.teamWith(c.id) === null;
  }

  /** A Roblox game's checks run only once its owner turned that on for the project. */
  private checkable(projectId: number, engine: FoundGame['engine']): boolean {
    return engine !== 'roblox' || robloxCan(this.d.store, projectId, 'checks');
  }

  private planTesting(projectId: number, game: FoundGame | null, add: Add): void {
    if (this.d.auto(projectId)) return;
    const on = game?.engine === 'roblox' ? robloxOn(this.d.store, projectId) : null;
    const refused = on && stillThatGame(on, game!.dir, game!.dir).why;
    const can = game !== null && this.checkable(projectId, game.engine) && !refused;
    add(
      {
        id: 'testing',
        kind: 'testing',
        label: "Run the game's checks after each change",
        detail:
          "When a chat changed the game, its checks run, and what failed goes back to that chat, three rounds at most. It uses your computer and some of that chat's plan.",
        from: 'Off',
        to: 'On',
        supported: can,
        selected: can,
        reason: can
          ? null
          : game
            ? (refused ??
              "Nightport can't run the checks of a Roblox game before Roblox support is on for this project.")
            : "There's no Unreal, Unity or Godot game in this folder yet.",
      },
      (note) => {
        note({ kind: 'auto' });
        this.d.setAuto(projectId, true);
        return null;
      },
    );
  }

  /** Each part by itself: a better one for the world builder needs nothing else to change. */
  private planKnowledge(projectId: number, packs: readonly StudioPack[], add: Add): void {
    const has = this.packsOf(projectId);
    for (const p of packs) {
      const now = has.get(p.id) ?? null;
      if (now !== null && now >= p.version) continue;
      add(
        {
          id: `knowledge:${p.id}`,
          kind: 'knowledge',
          label: `Knowledge: ${p.title}`,
          detail: p.news || 'What the specialists look things up in.',
          from: now === null ? null : `Version ${now}`,
          to: `Version ${p.version}`,
          selected: !(p.optIn && now === null),
          roleId: p.role,
        },
        (note) => {
          note({ kind: 'pack', packId: p.id, before: now, after: p.version });
          inTransaction(this.db, () => {
            this.db
              .prepare('INSERT OR IGNORE INTO game_knowledge (pack_id, version, body) VALUES (?, ?, ?)')
              .run(p.id, p.version, p.body);
            this.setPack(projectId, p.id, p.version);
          });
          return null;
        },
      );
    }
  }

  async preview(projectId: number, choices: StudioChoices = {}): Promise<StudioPreview> {
    const p = this.plan(projectId, choices);
    const status = this.status(projectId);
    const checks = p.game && p.game.engine !== 'roblox' ? p.game : null;
    const installed = checks ? await this.d.installed(projectId).catch(() => null) : null;
    const active = p.chats.filter((c) => c.working).length;
    const open = p.team ? p.team.tasks.filter((t) => t.state !== 'done' && t.state !== 'dropped').length : 0;
    const files = p.changes.reduce((n, c) => n + c.change.files.length, 0);
    const warnings: string[] = [];
    if (!p.game && usesGame(p.workspaces))
      warnings.push('No Unreal, Unity, Godot or Roblox game was found in this folder. You can set it up all the same.');
    if (checks && installed === false)
      warnings.push(
        `${[ENGINE_NAMES[checks.engine], checks.version].filter(Boolean).join(' ')} wasn't found on this computer, so its checks can't run yet.`,
      );
    if (active)
      warnings.push(`${count(active, 'chat')} ${active === 1 ? 'is' : 'are'} answering right now. That goes on.`);
    if (files && existsSync(path.join(p.project.path, '.git')))
      warnings.push(`Git will show ${count(files, 'new file')}. Nightport doesn't commit them.`);
    return {
      projectId,
      kind: !p.row ? 'setup' : p.changes.length || status.state === 'upgrade' ? 'upgrade' : 'current',
      workspaces: p.workspaces,
      detected: p.detected,
      mode: p.mode,
      status,
      chatCount: p.chats.length,
      activeCount: active,
      chats: p.chats,
      team: p.team
        ? { id: p.team.id, leadChatId: p.team.leadChatId, builders: p.team.builders, openTasks: open }
        : null,
      roles: this.what.roles.map((r) => {
        const chatIds = [...p.after].flatMap(([id, role]) => (role === r.id ? [id] : []));
        return { roleId: r.id, chatIds, wanted: p.wanted.has(r.id), missing: p.wanted.has(r.id) && !chatIds.length };
      }),
      changes: p.changes.map((c) => c.change),
      keeps: [
        ...(p.chats.length
          ? [`${p.chats.length === 1 ? 'Your chat' : `All ${p.chats.length} chats`} and everything said in them`]
          : []),
        'Every file and asset of the project: only new notes are added',
        'Roles and instructions you wrote yourself, and your own skills',
        ...(p.team ? [`Your team and its ${count(open, 'open task')}`] : []),
      ],
      warnings,
    };
  }

  // ---------- Doing it ----------

  /** One thing at a time in a project. */
  private async alone<T>(projectId: number, requestId: string | null, work: () => Promise<T>): Promise<T> {
    if (this.going.has(projectId)) throw new UserError(BUSY);
    let settle = (): void => undefined;
    // In the list before the work begins: its first part runs at once.
    const entry = { requestId, done: new Promise<unknown>((r) => (settle = () => r(null))) };
    this.going.set(projectId, entry);
    try {
      const done = work();
      entry.done = done;
      return await done;
    } finally {
      this.going.delete(projectId);
      settle();
    }
  }

  async apply(input: StudioApply): Promise<StudioApplied> {
    const { projectId, requestId } = input;
    const now = this.going.get(projectId);
    // Pressed twice: both get the answer of the one that runs.
    if (now?.requestId === requestId) return (await now.done) as StudioApplied;
    const had = this.run(requestId);
    if (had) {
      if (had.project_id !== projectId) throw new UserError('That setup belongs to another project.');
      return this.applied(had);
    }
    return this.alone(projectId, requestId, () => this.doApply(input));
  }

  private async doApply(input: StudioApply): Promise<StudioApplied> {
    const { projectId, requestId } = input;
    const plan = this.plan(projectId, input);
    const outcomes: StudioOutcome[] = [];
    const todo: Planned[] = [];
    const picked = new Map(input.changes.map((c) => [c.id, c.stamp]));
    const setup = plan.changes.find((p) => p.change.id === 'workspaces');
    if (setup && picked.size && picked.get('workspaces') !== setup.change.stamp)
      throw new UserError('Tick the kind of project before you apply its setup.');
    for (const id of picked.keys())
      if (!plan.changes.some((p) => p.change.id === id))
        outcomes.push({ id, label: id, result: 'skipped', note: 'It is done already, or not needed any more.' });
    for (const p of plan.changes) {
      const { id, label, supported, reason, stamp } = p.change;
      if (!picked.has(id)) continue;
      const why = !supported
        ? (reason ?? "It can't be done here.")
        : stamp !== picked.get(id)
          ? 'What is there changed since you looked. Look again to see it.'
          : null;
      if (why) outcomes.push({ id, label, result: 'skipped', note: why });
      else todo.push(p);
    }
    if (!todo.length) return { runId: null, outcomes, made: [], lead: null, status: this.status(projectId) };

    this.db
      .prepare(
        'INSERT INTO game_studio_runs (id, project_id, kind, mode, started_at, before, outcomes) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        requestId,
        projectId,
        plan.row ? 'upgrade' : 'setup',
        plan.mode,
        this.now(),
        plan.row && JSON.stringify(plan.row),
        JSON.stringify(outcomes),
      );
    const before = this.worksWith(projectId);
    const did = new Set<StudioChangeKind>();
    for (const [i, p] of todo.entries()) {
      const out = await this.doOne(projectId, requestId, i + 1, p);
      if (out.result === 'done') did.add(p.change.kind);
      outcomes.push(out);
      this.db.prepare('UPDATE game_studio_runs SET outcomes = ? WHERE id = ?').run(JSON.stringify(outcomes), requestId);
    }
    this.finish(projectId, requestId, plan, did);
    this.tellChanged(projectId, before, outcomes, plan.row ? 'Upgrade' : 'Setup');
    // Last: a waiting task goes to a new builder at once, and that one works with its job and knowledge.
    for (const s of this.steps(requestId)) {
      const u = JSON.parse(s.undo) as Undo;
      if (u.kind === 'team' && !u.made && u.teamId !== null && s.state === 'done')
        this.d.teams.joined(u.teamId, u.added);
    }
    this.d.log('studio_applied', {
      projectId,
      done: outcomes.filter((o) => o.result === 'done').length,
      failed: outcomes.filter((o) => o.result === 'failed').length,
    });
    this.d.changed(projectId);
    return this.applied(this.run(requestId)!);
  }

  /** One change. It goes in the journal before it is made; what fails doesn't stop the others. */
  private async doOne(projectId: number, runId: string, n: number, { change, run }: Planned): Promise<StudioOutcome> {
    const { id, label } = change;
    const note: Note = (undo) =>
      void this.db
        .prepare(
          "INSERT OR REPLACE INTO game_studio_steps (run_id, n, change_id, label, state, undo) VALUES (?, ?, ?, ?, 'doing', ?)",
        )
        .run(runId, n, id, label, JSON.stringify(undo));
    try {
      const made = await run(note);
      this.db.prepare("UPDATE game_studio_steps SET state = 'done' WHERE run_id = ? AND n = ?").run(runId, n);
      return { id, label, result: 'done', note: made };
    } catch (e) {
      if (e instanceof LeftOut) {
        // Nothing was done, so there is nothing to take back.
        this.db.prepare('DELETE FROM game_studio_steps WHERE run_id = ? AND n = ?').run(runId, n);
        return { id, label, result: 'skipped', note: e.message };
      }
      // What it got done before it failed stays in the journal, to be taken back.
      if (e instanceof UserError) return { id, label, result: 'failed', note: e.message };
      this.d.log('studio_change_failed', { projectId, change: id, error: e instanceof Error ? e.message : String(e) });
      return { id, label, result: 'failed', note: LOGGED };
    }
  }

  /** The studio as it is from now on. With nothing done the project stays as it was. */
  private finish(
    projectId: number,
    runId: string,
    plan: { row: StudioRow | null; workspaces: WorkspaceId[]; mode: StudioMode; changes: readonly Planned[] },
    did: ReadonlySet<StudioChangeKind>,
  ): void {
    let after = plan.row;
    if (did.size) {
      // Only new knowledge while the setup has something new too: the setup stays as old as it was.
      const onlyKnowledge =
        [...did].every((k) => k === 'knowledge') && plan.changes.some((c) => c.change.kind !== 'knowledge');
      after = {
        workspaces: !plan.row || did.has('mode') ? plan.workspaces : plan.row.workspaces,
        mode: !plan.row || did.has('mode') ? plan.mode : plan.row.mode,
        version: plan.row && onlyKnowledge ? plan.row.version : this.what.version,
        seen: this.seenNow(plan.row),
      };
    }
    inTransaction(this.db, () => {
      if (did.size) this.setRow(projectId, after);
      this.db
        .prepare('UPDATE game_studio_runs SET ended_at = ?, after = ? WHERE id = ?')
        // A run that did nothing is not one that later ones, or the way back of an earlier one, build on.
        .run(this.now(), did.size && after ? JSON.stringify(after) : null, runId);
    });
  }

  /** What each chat with a job works with now, to see whom a change reaches. */
  private worksWith(projectId: number): Map<number, string> {
    const ids = this.row(projectId)?.workspaces;
    return new Map(
      this.members(projectId).map((m) => [
        m.chat_id,
        JSON.stringify([ids, m.role_id, m.brief_version, this.knowledgeFor(m.chat_id)]),
      ]),
    );
  }

  /**
   * A chat that is going read its job and its knowledge when its session began: when either is another now, it hears
   * all of it with its next message. Leads also review changes affecting other roles.
   */
  private tellChanged(
    projectId: number,
    before: ReadonlyMap<number, string>,
    outcomes: StudioOutcome[],
    operation: string,
  ): void {
    const leads = new Set(this.teamLeads(projectId));
    const current = this.worksWith(projectId);
    for (const chatId of new Set([...current.keys(), ...leads])) {
      const m = this.member(projectId, chatId);
      const lead = leads.has(chatId) || m?.role_id === 'studio-lead';
      if (!lead && before.get(chatId) === current.get(chatId)) continue;
      const own =
        !m || m.given_name ? '' : `\n${this.roleOf(m.role_id)?.brief ?? ''}\nThe role you have already stays too.`;
      // IDs, never arbitrary chat titles, error text or project instructions.
      const summary = lead
        ? ['done', 'skipped', 'failed']
            .map((result) => {
              const items = outcomes.filter((o) => o.result === result);
              if (!items.length) return '';
              const names = items.slice(0, 24).map((o) => (/^[a-z0-9:-]+$/i.test(o.id) ? o.id : 'item'));
              return (
                result +
                ' (' +
                items.length +
                '): ' +
                names.join(', ') +
                (items.length > 24 ? ' (more in History)' : '')
              );
            })
            .filter(Boolean)
            .join('. ')
        : '';
      const over = !m && before.has(chatId) ? 'Your job here is over.\n' : '';
      const update = over + (lead ? operation + ' report. ' + summary + '.\n' : '');
      const chats = this.d.reaches?.(chatId) ?? true;
      const told = this.note(chatId, chats);
      this.d.tellChat(
        chatId,
        `${JOB_NOTE}. It gives you no new permissions. This is what holds from now on, in place of what you were told about it before.]\n${update}${told}${told && !chats ? `\n${NO_CHATS}` : ''}${own}`,
      );
    }
  }

  private applied(r: RunRow): StudioApplied {
    const steps = this.steps(r.id);
    return {
      runId: steps.length ? r.id : null,
      outcomes: JSON.parse(r.outcomes) as StudioOutcome[],
      made: steps.flatMap((s) => {
        const u = JSON.parse(s.undo) as Undo;
        return u.kind === 'chat' && u.chatId !== null && s.state === 'done' ? [u.chatId] : [];
      }),
      lead: this.leadOf(r.project_id),
      status: this.status(r.project_id),
    };
  }

  /** A path in the project's own folder, checked: no link that leads out of it, nothing my read rules keep back. */
  private inProject(p: Project, rel: string): string {
    const root = { scope: 'project', name: p.name, projectId: p.id, dir: p.path };
    return cardFile({ roots: () => [root], denied: this.d.denied }, 'project', rel);
  }

  /** Only ever a new file. */
  private writeNew(p: Project, rel: string, text: string, note: Note): string {
    const abs = this.inProject(p, rel);
    const there = 'It is there already, so it stays as it is.';
    if (existsSync(abs)) throw new LeftOut(there);
    const made: string[] = [];
    for (let dir = path.posix.dirname(rel); dir !== '.'; dir = path.posix.dirname(dir)) {
      if (existsSync(path.join(p.path, dir))) break;
      made.push(dir);
    }
    note({ kind: 'file', rel, hash: hashOf(text), made });
    mkdirSync(path.dirname(abs), { recursive: true });
    if (createOnce(abs, text)) return rel;
    if (existsSync(abs)) throw new LeftOut(there);
    throw new UserError(`${rel} couldn't be written.`);
  }

  private async create(project: Project, role: StudioRole, seat: StudioSeat | null, note: Note): Promise<string> {
    if (!seat) throw new LeftOut('Choose which AI it runs on first.');
    if (this.members(project.id).some((m) => m.role_id === role.id))
      throw new LeftOut('Another chat has that job by now.');
    const name = this.nameFor(project.id, role, null);
    const title = `${project.name} ${name}`.slice(0, 80);
    note({ kind: 'chat', chatId: null, title });
    const chat = await this.d.makeChat(project.id, title, seat, { name, instruction: role.brief });
    note({ kind: 'chat', chatId: chat.id, title: chat.title });
    this.setMember(project.id, chat.id, {
      chat_id: chat.id,
      role_id: role.id,
      brief_version: role.version,
      given_name: chat.teamRoleName ?? null,
      given_prompt: chat.teamRolePrompt ?? null,
    });
    return chat.title;
  }

  private assign(projectId: number, chatId: number, role: StudioRole | null, note: Note): null {
    const c = this.d.store.listChats(projectId).find((x) => x.id === chatId);
    if (!c) throw new LeftOut('That chat is gone.');
    const before = this.member(projectId, chatId);
    // Words of mine stay. Without a job any more, only the ones it was given go.
    const words = this.ownRole(c, before)
      ? null
      : { name: role ? this.nameFor(projectId, role, chatId) : null, prompt: role?.brief ?? null };
    const after: MemberRow | null = role && {
      chat_id: chatId,
      role_id: role.id,
      brief_version: role.version,
      given_name: words?.name ?? null,
      given_prompt: words?.prompt ?? null,
    };
    note({ kind: 'member', chatId, before, after, words: words && { before: wordsOf(c), after: words } });
    this.setMember(projectId, chatId, after);
    if (words) this.giveWords(chatId, words);
    if (!role) this.d.tellChat(chatId, `${JOB_NOTE} is over.]`);
    return null;
  }

  private giveWords(chatId: number, w: Words): void {
    this.d.setRole(chatId, w.name || w.prompt ? { name: w.name ?? '', instruction: w.prompt ?? '' } : null);
  }

  private rebrief(projectId: number, chatId: number, role: StudioRole, note: Note): null {
    const c = this.d.store.listChats(projectId).find((x) => x.id === chatId);
    const before = this.member(projectId, chatId);
    if (!c || before?.role_id !== role.id || !before.given_name) throw new LeftOut('It has another job by now.');
    const was = wordsOf(c);
    if (!sameWords(was, { name: before.given_name, prompt: before.given_prompt })) throw new LeftOut(YOURS);
    const words = { name: before.given_name, prompt: role.brief };
    const after = { ...before, brief_version: role.version, given_prompt: role.brief };
    note({ kind: 'member', chatId, before, after, words: { before: was, after: words } });
    this.setMember(projectId, chatId, after);
    this.giveWords(chatId, words);
    return null;
  }

  private joinTeam(projectId: number, had: Team | null, note: Note): string {
    if (had && !this.d.teams.list().some((t) => t.id === had.id)) throw new LeftOut('That team is over.');
    const jobs = new Map(this.members(projectId).map((m) => [m.chat_id, m.role_id]));
    const free = this.d.store.listChats(projectId).filter((c) => jobs.has(c.id) && this.fits(c));
    const lead = free.find((c) => jobs.get(c.id) === 'studio-lead') ?? null;
    const builders = free.filter((c) => jobs.get(c.id) !== 'studio-lead').sort((a, b) => a.id - b.id);
    const room = this.d.maxBuilders - (had?.builders.length ?? 0);
    const added = builders.slice(0, Math.max(0, room)).map((c) => c.id);
    const place = (chatId: number): StudioPlace => {
      const role = this.roleOf(jobs.get(chatId)!);
      return { chatId, name: role?.name ?? '', about: role?.about ?? '' };
    };
    if (!added.length) throw new LeftOut(room > 0 ? 'Nobody is there to join it.' : 'The team is full.');
    if (had) {
      note({ kind: 'team', teamId: had.id, made: false, added });
      for (const id of added) this.d.teams.add(had.id, place(id));
    } else {
      if (!lead) throw new LeftOut('It needs a studio lead that can change files.');
      const made = { kind: 'team', made: true, added, said: this.newest() } as const;
      note({ ...made, teamId: null });
      note({ ...made, teamId: this.d.teams.make(projectId, lead.id, added.map(place)) });
    }
    const out = builders.length - added.length;
    return `${count(added.length, 'chat')} joined${out ? `. No room for ${out} more: a team has up to ${this.d.maxBuilders} builders` : ''}`;
  }

  // ---------- The way back ----------

  private run(id: string): RunRow | null {
    const r = this.db.prepare('SELECT * FROM game_studio_runs WHERE id = ?').get(id);
    return (r as unknown as RunRow | undefined) ?? null;
  }

  /** Newest first. */
  private runs(projectId: number): RunRow[] {
    return this.db
      .prepare('SELECT * FROM game_studio_runs WHERE project_id = ? ORDER BY seq DESC LIMIT 100')
      .all(projectId) as unknown as RunRow[];
  }

  private steps(runId: string): StepRow[] {
    return this.db
      .prepare('SELECT * FROM game_studio_steps WHERE run_id = ? ORDER BY n')
      .all(runId) as unknown as StepRow[];
  }

  history(projectId: number): StudioRun[] {
    this.d.store.getProject(projectId);
    const now = this.going.get(projectId)?.requestId;
    return this.runs(projectId)
      .filter((r) => r.id !== now)
      .map((r) => ({
        id: r.id,
        kind: r.kind,
        at: r.started_at,
        mode: r.mode,
        state: r.undone_at ? 'undone' : r.ended_at ? 'applied' : 'cut',
        outcomes: JSON.parse(r.outcomes) as StudioOutcome[],
        canRollBack: !r.undone_at && this.steps(r.id).some(isOut),
      }));
  }

  /** Puts back what a run changed, the last thing first. With `dry` it only says what it would do. */
  async rollback(projectId: number, runId: string, dry: boolean): Promise<StudioRollback> {
    const run = this.run(runId);
    if (!run || run.project_id !== projectId) throw new UserError('That setup is not in the list any more.');
    if (run.undone_at) throw new UserError('That one was taken back already.');
    if (this.going.has(projectId)) throw new UserError(BUSY);
    const work = () => Promise.resolve(this.doRollback(projectId, run, dry));
    return dry ? work() : this.alone(projectId, null, work);
  }

  private doRollback(projectId: number, run: RunRow, dry: boolean): StudioRollback {
    const outcomes: StudioOutcome[] = [];
    const before = this.worksWith(projectId);
    /** Chats that are off their team by this: that place doesn't mean they are in use. */
    const freed = new Set<number>();
    for (const s of this.steps(run.id).filter(isOut).reverse()) {
      const out: StudioOutcome = { id: s.change_id, label: s.label, result: 'done', note: null };
      try {
        out.note = this.takeBack(projectId, JSON.parse(s.undo) as Undo, s.state === 'done', dry, freed);
      } catch (e) {
        const known = e instanceof LeftOut || e instanceof UserError;
        out.result = e instanceof LeftOut ? 'skipped' : 'failed';
        out.note = known ? e.message : LOGGED;
        if (!known)
          this.d.log('studio_undo_failed', {
            projectId,
            change: s.change_id,
            error: e instanceof Error ? e.message : String(e),
          });
      }
      outcomes.push(out);
      if (!dry && out.result !== 'failed')
        this.db
          .prepare('UPDATE game_studio_steps SET state = ? WHERE run_id = ? AND n = ?')
          .run(out.result === 'done' ? 'undone' : 'kept', run.id, s.n);
    }
    if (!dry) {
      // One that failed can be tried again: the run stays in the list.
      if (!outcomes.some((o) => o.result === 'failed'))
        inTransaction(this.db, () => {
          this.db.prepare('UPDATE game_studio_runs SET undone_at = ? WHERE id = ?').run(this.now(), run.id);
          this.rowBack(projectId, run);
        });
      this.tellChanged(projectId, before, outcomes, 'Rollback');
      this.d.log('studio_taken_back', {
        projectId,
        done: outcomes.filter((o) => o.result === 'done').length,
        kept: outcomes.filter((o) => o.result === 'skipped').length,
      });
      this.d.changed(projectId);
    }
    return { runId: run.id, dry, outcomes, status: this.status(projectId) };
  }

  /** The studio's own record, unless a later run built on it. */
  private rowBack(projectId: number, run: RunRow): void {
    const row = this.row(projectId);
    if (!row || run.after === null) return;
    const others = this.runs(projectId).filter((r) => r.id !== run.id && !r.undone_at && r.after !== null);
    if (others.some((r) => r.seq > run.seq)) return;
    // With every run taken back, in whatever order, nothing is set up any more. An upgrade alone goes back to its setup.
    if (run.before !== null && (others.length || this.members(projectId).length)) {
      // The mode is a step of its own: it is back already, or I chose another since.
      this.setRow(projectId, { ...(JSON.parse(run.before) as StudioRow), workspaces: row.workspaces, mode: row.mode });
      return;
    }
    // Chats that stayed because they are in use still need their studio.
    if (!this.members(projectId).length) this.setRow(projectId, null);
  }

  /** Puts one thing back. `sure`: the step was finished; one that was cut off may have done nothing yet. */
  private takeBack(projectId: number, u: Undo, sure: boolean, dry: boolean, freed: Set<number>): string | null {
    const project = this.d.store.getProject(projectId);
    switch (u.kind) {
      case 'initialWorkspace':
        return null;
      case 'profile':
        if (this.profile(projectId) !== 'game') throw new LeftOut('You chose another kind of project since.');
        if (!dry) this.setProfile(projectId, u.before);
        return null;
      case 'auto':
        if (!this.d.auto(projectId)) throw new LeftOut('It is off already.');
        if (!dry) this.d.setAuto(projectId, false);
        return null;
      case 'mode': {
        const row = this.row(projectId);
        if (row?.mode !== u.after || (u.next && JSON.stringify(u.next) !== JSON.stringify(row.workspaces)))
          throw new LeftOut('You chose another way of working since.');
        if (!dry) this.setRow(projectId, { ...row, workspaces: u.previous ?? row.workspaces, mode: u.before });
        return null;
      }
      case 'pack':
        if ((this.packsOf(projectId).get(u.packId) ?? null) !== u.after)
          throw new LeftOut('It has another version by now.');
        if (!dry) this.setPack(projectId, u.packId, u.before);
        return u.before === null ? null : `Back to version ${u.before}`;
      case 'file':
        return this.fileBack(project, u, dry);
      case 'member': {
        const c = this.d.store.listChats(projectId).find((x) => x.id === u.chatId);
        if (!c) throw new LeftOut('That chat is archived or gone.');
        if (!sameMember(this.member(projectId, u.chatId), u.after))
          throw new LeftOut(sure ? 'It has another job by now.' : 'It was never done.');
        const mine = u.words !== null && !sameWords(wordsOf(c), u.words.after);
        if (!dry) {
          this.setMember(projectId, u.chatId, u.before);
          if (u.words && !mine) this.giveWords(u.chatId, u.words.before);
          const was = u.before && this.roleOf(u.before.role_id)?.name;
          if (u.before?.role_id !== u.after?.role_id)
            this.d.tellChat(u.chatId, `${JOB_NOTE} is ${was ? `${was} again` : 'over'}.]`);
        }
        return mine ? 'Its instructions were changed since, so those stay.' : null;
      }
      case 'chat': {
        const c = this.d.store.listChats(projectId).find((x) => x.id === u.chatId);
        if (!c) throw new LeftOut(sure ? 'That chat is archived or gone.' : 'It was never made.');
        if (this.used(c, u.title) || (this.teamWith(c.id) && !freed.has(c.id)))
          throw new LeftOut('It has been used since, so it stays.');
        if (!dry) {
          this.setMember(projectId, c.id, null);
          this.d.archiveChat(c.id);
        }
        return 'Moved to the archived chats';
      }
      case 'team':
        return this.teamBack(u, sure, dry, freed);
    }
  }

  private fileBack(project: Project, u: Extract<Undo, { kind: 'file' }>, dry: boolean): string {
    const abs = this.inProject(project, u.rel);
    if (!existsSync(abs)) throw new LeftOut('The file is gone already.');
    if (!lstatSync(abs).isFile() || hashOf(readFileSync(abs, 'utf8')) !== u.hash)
      throw new LeftOut(`${u.rel} was changed since, so it stays.`);
    if (dry) return u.rel;
    unlinkSync(abs);
    for (const dir of u.made) {
      try {
        // Only an empty one goes.
        rmdirSync(path.join(project.path, dir));
      } catch {
        break;
      }
    }
    return u.rel;
  }

  private teamBack(u: Extract<Undo, { kind: 'team' }>, sure: boolean, dry: boolean, freed: Set<number>): string | null {
    const team = this.d.teams.list().find((t) => t.id === u.teamId);
    if (!team) throw new LeftOut(sure ? 'That team is over already.' : 'It was never made.');
    if (u.made) {
      if (team.tasks.length) throw new LeftOut('The team has work on its list, so it stays.');
      if (team.builders.some((b) => !u.added.includes(b)))
        throw new LeftOut('Others joined the team since, so it stays.');
      const lead = team.leadChatId;
      if (lead !== null && (this.d.working().includes(lead) || this.saidSince(lead, u.said)))
        throw new LeftOut('Its lead has been at work since, so it stays. You can end it on the Crew page.');
      for (const id of [team.leadChatId, ...team.builders]) if (id !== null) freed.add(id);
      if (!dry) this.d.teams.end(team.id);
      return null;
    }
    const here = u.added.filter((id) => team.builders.includes(id));
    const stay = here.filter((id) => team.tasks.some((t) => t.chatId === id));
    if (!here.length) throw new LeftOut('They left it already.');
    if (stay.length === here.length) throw new LeftOut('They have work on its list, so they stay.');
    for (const id of here) {
      if (stay.includes(id)) continue;
      freed.add(id);
      if (!dry) this.d.teams.remove(team.id, id);
    }
    return stay.length
      ? `${count(stay.length, 'chat')} with work on its list ${stay.length === 1 ? 'stays' : 'stay'}`
      : null;
  }

  private newest(): number {
    return (this.db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM messages').get() as { id: number }).id;
  }

  private saidSince(chatId: number, message: number | undefined): boolean {
    return (
      message !== undefined &&
      Boolean(
        this.db
          .prepare("SELECT 1 FROM messages WHERE chat_id = ? AND id > ? AND author <> 'app' LIMIT 1")
          .get(chatId, message),
      )
    );
  }

  /** Something of mine or of its own is in a chat the studio made. A line from Nightport alone is not. */
  private used(c: Chat, title: string): boolean {
    if (c.title !== title || c.starred || c.pausedAt || c.worktreePath) return true;
    if (this.d.working().includes(c.id) || this.d.inUse(c.id)) return true;
    const any = (table: string, more = '') =>
      Boolean(this.db.prepare(`SELECT 1 FROM ${table} WHERE chat_id = ?${more} LIMIT 1`).get(c.id));
    return (
      any('messages', " AND author <> 'app'") ||
      any('queued_messages') ||
      any('tool_events') ||
      any('usage_events') ||
      any('provider_sessions') ||
      any('attachments')
    );
  }
}

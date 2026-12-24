// The main orchestrator: the specialist roles (built in and the user's own), the ranked capability
// matrix, and one sub-orchestrator per game holding its goal and where each role was routed.
//
// Routing decides who does the work and at what effort, inside the game's budget. That is all it
// decides. It never answers a permission card, never takes or frees the Studio lock, and never
// approves a deliverable: a Studio tool that acts and a paid asset generation still ask on a fresh
// card every time, whoever was routed, and Approve on a deliverable stays apart from Allow on a tool.
// No Electron imports.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { BudgetPacerService } from '../budgets/pacer';
import {
  EFFORT_LEVELS,
  PROVIDER_IDS,
  TASK_DOMAINS,
  type CapabilityRow,
  type EffortLevel,
  type ModelRef,
  type OrchestratorRole,
  type OrchestratorState,
  type ProviderId,
  type RoleAssignment,
  type SubOrchestrator,
  type TaskDomain,
} from '../shared/types';
import { UserError } from '../store/repo';
import { routeTeam, type ConnectedProvider } from './router';

export const INSTRUCTION_MAX = 1200;

/** The roles every install starts with. They can be edited; they can't be removed. */
export const BUILTIN_ROLES: readonly {
  id: string;
  name: string;
  taskDomain: TaskDomain;
  effort: EffortLevel;
  instruction: string;
}[] = [
  {
    id: 'lead-architect',
    name: 'Lead Architect',
    taskDomain: 'architecture',
    effort: 'high',
    instruction:
      'You turn the idea into the smallest version that works and write its design document: the main flow, the first minute, what done looks like, what is saved, what runs where, and the list of parts to build. Split the work between the roles and say what done means for each. You do not write the code.',
  },
  {
    // The id is kept from when it was the Luau Builder, so roles already given out still match.
    id: 'luau-builder',
    name: 'Builder',
    taskDomain: 'coding',
    effort: 'medium',
    instruction:
      'You build the project in the repo from the approved design document. Validate inputs and keep state transitions safe. Keep modules small, run the formatter, linter and tests after each change, say which files changed, and hand each build in for review.',
  },
  {
    id: 'ui-designer',
    name: 'UI Designer',
    taskDomain: 'ui_vision',
    effort: 'medium',
    instruction:
      'You design and build the screens people see: navigation, controls, prompts and feedback. Make them readable on a phone and a large screen, and usable with a keyboard. Work from screenshots, name what is hard to read or reach, and keep to one style.',
  },
  {
    id: 'art-director-3d',
    name: '3D Art Director',
    taskDomain: 'art_3d',
    effort: 'medium',
    instruction:
      'You choose and prepare the models, materials and lighting. Use placeholder parts and the artwork vault first. Keep every mesh under the triangle limit, record where each asset came from and its license, and ask before any paid generation.',
  },
  {
    id: 'playtester',
    name: 'Playtester',
    taskDomain: 'playtest',
    effort: 'medium',
    instruction:
      'You test each build on the emulator or app as a new user would, then try to break it: leave mid-flow, spam the buttons, rotate or resize to a small screen. Report what you did, what happened and what should have happened, with the screenshot or the console line. You do not fix code. Ask before every playtest.',
  },
  {
    id: 'security-reviewer',
    name: 'Security Reviewer',
    taskDomain: 'security_review',
    effort: 'high',
    instruction:
      'You review each build before it goes to the owner. Look for what could be abused or leak data: missing server or permission checks, client-trusted values, missing rate limits, unsafe file or network access, saved data that can be lost or exposed. Give each finding a file, a line and a fix. You do not rewrite the code.',
  },
];

/** The built-in roles' first wording, to move an unedited one to the general wording. */
const OLD_BUILTIN_WORDING: readonly { id: string; name: string; instruction: string }[] = [
  {
    id: 'lead-architect',
    name: 'Lead Architect',
    instruction:
      'You turn the idea into the smallest playable game and write its design document: the core loop, the first minute, the end state, what is saved, what runs on the server and what on the client, and the list of scripts. Split the work between the roles and say what done means for each. You do not write game code.',
  },
  {
    id: 'luau-builder',
    name: 'Luau Builder',
    instruction:
      'You build the project in the repo from the approved design document. Validate inputs and keep state transitions safe. Keep modules small, run the formatter, linter and tests after each change, say which files changed, and hand each build in for review.',
  },
  {
    id: 'ui-designer',
    name: 'UI Designer',
    instruction:
      'You design and build the screens the player sees: menus, the heads-up display, prompts and feedback. Make them readable on a phone and with a controller. Work from screenshots, name what is hard to read or reach, and keep to the game one style.',
  },
];

interface RoleRow {
  id: string;
  name: string;
  task_domain: TaskDomain;
  instruction: string;
  default_provider: string | null;
  default_model: string | null;
  effort: EffortLevel | null;
  allowed_mcps_json: string;
  fallback_chain_json: string;
  is_builtin: number;
  updated_at: string;
}

interface SubRow {
  game_id: string;
  goal: string;
  status: SubOrchestrator['status'];
  assignments_json: string;
  updated_at: string;
}

export interface RoleInput {
  id?: string;
  name: string;
  taskDomain: TaskDomain;
  instruction: string;
  defaultProvider: ProviderId | null;
  defaultModel: string | null;
  effort: EffortLevel | null;
  allowedMcps: string[];
  fallbackChain: ModelRef[];
}

export interface OrchestratorDeps {
  /** The games there are: their ids and names. */
  games(): { id: string; name: string }[];
  /** What can take work now. */
  connected(): ConnectedProvider[];
  now?(): number;
}

const isProvider = (p: unknown): p is ProviderId =>
  typeof p === 'string' && (PROVIDER_IDS as readonly string[]).includes(p);
const sqlTime = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

const parse = <T>(json: string | null, fallback: T): T => {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
};

/** Model references as stored or given: known providers only, a short model name, no repeats, at most 8. */
export function cleanRefs(raw: unknown): ModelRef[] {
  if (!Array.isArray(raw)) return [];
  const out: ModelRef[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    if (!isProvider(o.provider)) continue;
    const model = typeof o.model === 'string' && o.model.trim() ? o.model.trim().slice(0, 200) : null;
    const k = `${o.provider}|${model ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ provider: o.provider, model });
    if (out.length >= 8) break;
  }
  return out;
}

const toRole = (r: RoleRow): OrchestratorRole => ({
  id: r.id,
  name: r.name,
  taskDomain: r.task_domain,
  instruction: r.instruction,
  defaultProvider: isProvider(r.default_provider) ? r.default_provider : null,
  defaultModel: r.default_model,
  effort: r.effort,
  allowedMcps: parse<unknown[]>(r.allowed_mcps_json, [])
    .filter((m): m is string => typeof m === 'string')
    .slice(0, 20),
  fallbackChain: cleanRefs(parse<unknown>(r.fallback_chain_json, [])),
  isBuiltin: r.is_builtin === 1,
  updatedAt: r.updated_at,
});

export class OrchestratorService {
  private readonly now: () => number;

  constructor(
    private readonly db: DatabaseSync,
    private readonly pacer: BudgetPacerService,
    private readonly d: OrchestratorDeps,
  ) {
    this.now = d.now ?? Date.now;
    this.seed();
  }

  /** The built-in roles and an empty matrix row per kind of task, once. */
  private seed(): void {
    const t = sqlTime(this.now());
    const role = this.db.prepare(
      `INSERT OR IGNORE INTO orchestrator_roles (id, name, task_domain, instruction, effort, is_builtin, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
    );
    for (const r of BUILTIN_ROLES) role.run(r.id, r.name, r.taskDomain, r.instruction, r.effort, t);
    // The first built-in roles were worded for Roblox games. A role still as it was seeded takes the
    // general wording; one the user changed keeps their words.
    const reword = this.db.prepare(
      'UPDATE orchestrator_roles SET name = ?, instruction = ?, updated_at = ? WHERE id = ? AND is_builtin = 1 AND name = ? AND instruction = ?',
    );
    for (const o of OLD_BUILTIN_WORDING) {
      const now = BUILTIN_ROLES.find((r) => r.id === o.id)!;
      reword.run(now.name, now.instruction, t, o.id, o.name, o.instruction);
    }
    const row = this.db.prepare('INSERT OR IGNORE INTO capability_matrix (task_domain, updated_at) VALUES (?, ?)');
    for (const d of TASK_DOMAINS) row.run(d, t);
  }

  // ---- Roles ----

  roles(): OrchestratorRole[] {
    return (
      this.db.prepare('SELECT * FROM orchestrator_roles ORDER BY is_builtin DESC, rowid').all() as unknown as RoleRow[]
    ).map(toRole);
  }

  saveRole(i: RoleInput): OrchestratorRole {
    const name = i.name.replace(/\s+/g, ' ').trim();
    if (!name || name.length > 60) throw new UserError('A role needs a name of 1 to 60 characters.');
    if (!(TASK_DOMAINS as readonly string[]).includes(i.taskDomain))
      throw new UserError('That kind of task is not known.');
    const instruction = i.instruction.trim();
    if (instruction.length > INSTRUCTION_MAX)
      throw new UserError(`A role's instruction is at most ${INSTRUCTION_MAX} characters.`);
    if (i.defaultProvider !== null && !isProvider(i.defaultProvider))
      throw new UserError('That provider is not known.');
    if (i.effort !== null && !(EFFORT_LEVELS as readonly string[]).includes(i.effort))
      throw new UserError('That effort is not known.');
    const model = i.defaultProvider && i.defaultModel?.trim() ? i.defaultModel.trim().slice(0, 200) : null;
    const mcps = [...new Set(i.allowedMcps.map((m) => m.trim()).filter((m) => /^[A-Za-z0-9_-]{1,60}$/.test(m)))].slice(
      0,
      20,
    );
    const chain = cleanRefs(i.fallbackChain);
    const others = this.roles().filter((r) => r.id !== i.id);
    if (others.some((r) => r.name.toLowerCase() === name.toLowerCase()))
      throw new UserError(`There is already a role called ${name}.`);
    const t = sqlTime(this.now());
    if (i.id) {
      const had = this.db.prepare('SELECT id FROM orchestrator_roles WHERE id = ?').get(i.id);
      if (!had) throw new UserError('That role no longer exists.');
      this.db
        .prepare(
          `UPDATE orchestrator_roles SET name = ?, task_domain = ?, instruction = ?, default_provider = ?, default_model = ?,
             effort = ?, allowed_mcps_json = ?, fallback_chain_json = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          name,
          i.taskDomain,
          instruction,
          i.defaultProvider,
          model,
          i.effort,
          JSON.stringify(mcps),
          JSON.stringify(chain),
          t,
          i.id,
        );
      return this.roles().find((r) => r.id === i.id)!;
    }
    if (others.length >= 40) throw new UserError('At most 40 roles.');
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO orchestrator_roles (id, name, task_domain, instruction, default_provider, default_model, effort,
           allowed_mcps_json, fallback_chain_json, is_builtin, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(
        id,
        name,
        i.taskDomain,
        instruction,
        i.defaultProvider,
        model,
        i.effort,
        JSON.stringify(mcps),
        JSON.stringify(chain),
        t,
      );
    return this.roles().find((r) => r.id === id)!;
  }

  removeRole(id: string): void {
    const r = this.db.prepare('SELECT is_builtin FROM orchestrator_roles WHERE id = ?').get(id) as
      | { is_builtin: number }
      | undefined;
    if (!r) throw new UserError('That role no longer exists.');
    if (r.is_builtin) throw new UserError('A built-in role can be edited, not removed.');
    this.db.prepare('DELETE FROM orchestrator_roles WHERE id = ?').run(id);
  }

  // ---- The capability matrix ----

  matrix(): CapabilityRow[] {
    const rows = this.db.prepare('SELECT task_domain, ranking_json FROM capability_matrix').all() as unknown as {
      task_domain: TaskDomain;
      ranking_json: string;
    }[];
    const by = new Map(rows.map((r) => [r.task_domain, cleanRefs(parse<unknown>(r.ranking_json, []))]));
    return TASK_DOMAINS.map((d) => ({ taskDomain: d, ranking: by.get(d) ?? [] }));
  }

  setMatrix(taskDomain: TaskDomain, ranking: ModelRef[]): CapabilityRow {
    if (!(TASK_DOMAINS as readonly string[]).includes(taskDomain))
      throw new UserError('That kind of task is not known.');
    const clean = cleanRefs(ranking);
    this.db
      .prepare('UPDATE capability_matrix SET ranking_json = ?, updated_at = ? WHERE task_domain = ?')
      .run(JSON.stringify(clean), sqlTime(this.now()), taskDomain);
    return { taskDomain, ranking: clean };
  }

  /** Reviews go to another model family than the builder's (on unless turned off). */
  crossModelReview(): boolean {
    const r = this.db
      .prepare("SELECT cross_model_review FROM capability_matrix WHERE task_domain = 'security_review'")
      .get() as { cross_model_review: number } | undefined;
    return r ? r.cross_model_review === 1 : true;
  }

  setCrossModelReview(on: boolean): boolean {
    this.db
      .prepare('UPDATE capability_matrix SET cross_model_review = ?, updated_at = ?')
      .run(on ? 1 : 0, sqlTime(this.now()));
    return this.crossModelReview();
  }

  // ---- Games ----

  private game(gameId: string): { id: string; name: string } {
    const g = this.d.games().find((x) => x.id === gameId);
    if (!g) throw new UserError('That game no longer exists.');
    return g;
  }

  /** Routes every role for a game as things stand now. Changes nothing. */
  preview(gameId: string): RoleAssignment[] {
    this.game(gameId);
    const matrix = new Map(this.matrix().map((m) => [m.taskDomain, m.ranking]));
    return routeTeam(this.roles(), {
      connected: this.d.connected(),
      crossModelReview: this.crossModelReview(),
      rankingFor: (d) => matrix.get(d) ?? [],
      budget: (provider, effort) => this.pacer.checkGameBudget(gameId, provider, effort),
    });
  }

  private sub(g: { id: string; name: string }): SubOrchestrator {
    const r = this.db.prepare('SELECT * FROM sub_orchestrators WHERE game_id = ?').get(g.id) as unknown as
      | SubRow
      | undefined;
    const budget = this.pacer.getGameBudget(g.id);
    return {
      gameId: g.id,
      gameName: g.name,
      goal: r?.goal ?? '',
      status: budget.paused ? 'paused' : (r?.status ?? 'idle'),
      assignments: this.preview(g.id),
      budget,
      usage: this.pacer.gameUsageSummary(g.id),
      updatedAt: r?.updated_at ?? null,
    };
  }

  /**
   * Hands a game its goal: routes the team and keeps the goal and the routing. A game whose every
   * role is stopped by its budget is blocked, and says why. Sending the goal on to the game's lead
   * chat is the caller's step (it goes as the owner's own message).
   */
  delegate(gameId: string, goal: string): SubOrchestrator {
    const g = this.game(gameId);
    const text = goal.trim();
    if (!text || text.length > 8000) throw new UserError('A goal is 1 to 8,000 characters.');
    if (this.pacer.getGameBudget(gameId).paused) throw new UserError('This game is paused. Resume it first.');
    const assignments = this.preview(gameId);
    const anyone = assignments.some((a) => a.status === 'assigned');
    const status: SubOrchestrator['status'] = anyone ? 'active' : 'blocked';
    this.db
      .prepare(
        `INSERT INTO sub_orchestrators (game_id, goal, status, assignments_json, last_decision_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(game_id) DO UPDATE SET goal = excluded.goal, status = excluded.status,
           assignments_json = excluded.assignments_json, last_decision_json = excluded.last_decision_json,
           updated_at = excluded.updated_at`,
      )
      .run(
        gameId,
        text,
        status,
        JSON.stringify(assignments),
        JSON.stringify({
          at: sqlTime(this.now()),
          status,
          stopped: assignments.filter((a) => a.status !== 'assigned').length,
        }),
        sqlTime(this.now()),
      );
    return this.sub(g);
  }

  setPaused(gameId: string, paused: boolean): SubOrchestrator {
    const g = this.game(gameId);
    this.pacer.setGamePaused(gameId, paused);
    this.db
      .prepare(
        `UPDATE sub_orchestrators SET status = CASE WHEN ? = 1 THEN 'paused' WHEN goal = '' THEN 'idle' ELSE 'active' END,
           updated_at = ? WHERE game_id = ?`,
      )
      .run(paused ? 1 : 0, sqlTime(this.now()), gameId);
    return this.sub(g);
  }

  subOrchestrator(gameId: string): SubOrchestrator {
    return this.sub(this.game(gameId));
  }

  /** What the last delegation stored for a game (its routing at that time), or null. */
  lastAssignments(gameId: string): RoleAssignment[] | null {
    const r = this.db.prepare('SELECT assignments_json FROM sub_orchestrators WHERE game_id = ?').get(gameId) as
      | { assignments_json: string }
      | undefined;
    return r ? parse<RoleAssignment[]>(r.assignments_json, []) : null;
  }

  state(): OrchestratorState {
    return {
      roles: this.roles(),
      matrix: this.matrix(),
      crossModelReview: this.crossModelReview(),
      connected: this.d
        .connected()
        .filter((c) => c.healthy)
        .map((c) => c.provider),
      games: this.d.games().map((g) => this.sub(g)),
    };
  }
}

/** What a game's lead chat is told about the routing, as a note beside the owner's goal. */
export function routingNote(gameName: string, assignments: RoleAssignment[]): string {
  const lines = assignments.map((a) =>
    a.status === 'assigned'
      ? `- ${a.roleName}: ${a.provider}${a.model ? ` (${a.model})` : ''}${a.effort ? `, ${a.effort} effort` : ''}`
      : `- ${a.roleName}: ${a.status === 'paused' ? 'waiting on the budget' : 'no model available'}`,
  );
  return `The orchestrator routed ${gameName}'s team for this goal:\n${lines.join('\n')}\nRouting grants nothing: every tool that asks still asks.`;
}

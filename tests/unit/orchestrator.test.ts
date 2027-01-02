import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import { ChatManager } from '../../electron/chat/manager';
import { FakeProvider } from '../../electron/providers/fake';
import { denyRules } from '../../electron/settings';
import { BudgetPacerService } from '../../electron/budgets/pacer';
import {
  modelFamily,
  resolveSpecialistAssignment,
  routeTeam,
  type ConnectedProvider,
} from '../../electron/orchestrator/router';
import { BUILTIN_ROLES, OrchestratorService, cleanRefs, routingNote } from '../../electron/orchestrator/service';
import { contract, parseInput } from '../../electron/ipc/contract';
import { DESKTOP_ONLY } from '../../electron/remote/wire';
import type { BudgetDecision, ModelRef, OrchestratorRole, ProviderId, TaskDomain } from '../../electron/shared/types';

// The orchestrator: specialist roles, the ranked capability matrix, and routing each game's team
// inside its budget. Routing picks who works; it never grants anything.

const role = (over: Partial<OrchestratorRole> = {}): OrchestratorRole => ({
  id: 'r1',
  name: 'Luau Builder',
  taskDomain: 'coding',
  instruction: '',
  defaultProvider: null,
  defaultModel: null,
  effort: 'medium',
  allowedMcps: [],
  fallbackChain: [],
  isBuiltin: false,
  updatedAt: '',
  ...over,
});
const up = (...providers: ProviderId[]): ConnectedProvider[] =>
  providers.map((provider) => ({ provider, healthy: true }));
const allow: BudgetDecision = { allowed: true, action: 'allow', reason: 'Within its budget.' };

describe('the capability router (pure)', () => {
  it("tries the role's default, then the user's ranking, then the fallback chain, then whatever is connected", () => {
    const ranking: ModelRef[] = [{ provider: 'codex' }, { provider: 'gemini' }];
    const r = role({ defaultProvider: 'claude', defaultModel: 'big', fallbackChain: [{ provider: 'ollama' }] });
    expect(
      resolveSpecialistAssignment({
        role: r,
        ranking,
        connected: up('claude', 'codex', 'gemini'),
        crossModelReview: true,
      }),
    ).toMatchObject({
      status: 'assigned',
      provider: 'claude',
      model: 'big',
      effort: 'medium',
      reasons: [],
    });
    const second = resolveSpecialistAssignment({
      role: r,
      ranking,
      connected: up('codex', 'gemini'),
      crossModelReview: true,
    });
    expect(second).toMatchObject({ status: 'assigned', provider: 'codex' });
    expect(second.reasons).toEqual(['claude is not connected or is out of usage.', 'Routed to codex.']);
    expect(
      resolveSpecialistAssignment({ role: r, ranking, connected: up('ollama'), crossModelReview: true }).provider,
    ).toBe('ollama');
    // Not in any list, but connected: still used.
    expect(
      resolveSpecialistAssignment({ role: role(), ranking: [], connected: up('api'), crossModelReview: true }).provider,
    ).toBe('api');
  });

  it('degrades to what the user has: Gemini and a local model only, with the local one last', () => {
    const a = resolveSpecialistAssignment({
      role: role({ defaultProvider: 'claude' }),
      ranking: [{ provider: 'codex' }],
      connected: up('ollama', 'gemini'),
      crossModelReview: true,
    });
    expect(a).toMatchObject({ status: 'assigned', provider: 'gemini' });
    const none = resolveSpecialistAssignment({
      role: role(),
      ranking: [],
      connected: [{ provider: 'claude', healthy: false }],
      crossModelReview: true,
    });
    expect(none).toMatchObject({
      status: 'unavailable',
      provider: null,
      reasons: ['No model is connected and ready. Connect one in Settings.'],
    });
  });

  it('sends a review to another model family than the builder, when two families are connected', () => {
    const reviewer = role({
      id: 'rev',
      name: 'Security Reviewer',
      taskDomain: 'security_review',
      defaultProvider: 'claude',
    });
    const a = resolveSpecialistAssignment({
      role: reviewer,
      ranking: [{ provider: 'claude' }, { provider: 'codex' }],
      connected: up('claude', 'codex'),
      crossModelReview: true,
      builder: { provider: 'claude' },
    });
    expect(a).toMatchObject({ status: 'assigned', provider: 'codex', crossModelApplied: true });
    expect(a.reasons[0]).toBe("claude is the builder's model family, and a review goes to a different one.");
    // claude-api is the same family as claude: not a different reviewer.
    const sameFamily = resolveSpecialistAssignment({
      role: reviewer,
      ranking: [],
      connected: up('claude', 'claude-api', 'gemini'),
      crossModelReview: true,
      builder: { provider: 'claude' },
    });
    expect(sameFamily.provider).toBe('gemini');
  });

  it('the review rule yields with one family connected, when turned off, and for other roles', () => {
    const reviewer = role({ taskDomain: 'security_review', defaultProvider: 'claude' });
    const builder = { provider: 'claude' as const };
    expect(
      resolveSpecialistAssignment({
        role: reviewer,
        ranking: [],
        connected: up('claude'),
        crossModelReview: true,
        builder,
      }),
    ).toMatchObject({ provider: 'claude', crossModelApplied: false });
    expect(
      resolveSpecialistAssignment({
        role: reviewer,
        ranking: [],
        connected: up('claude', 'codex'),
        crossModelReview: false,
        builder,
      }),
    ).toMatchObject({ provider: 'claude', crossModelApplied: false });
    expect(
      resolveSpecialistAssignment({
        role: role({ taskDomain: 'playtest', defaultProvider: 'claude' }),
        ranking: [],
        connected: up('claude', 'codex'),
        crossModelReview: true,
        builder,
      }).provider,
    ).toBe('claude');
  });

  it('tells model families apart on a shared provider by the model name', () => {
    expect(modelFamily('claude')).toBe('anthropic');
    expect(modelFamily('claude-api')).toBe('anthropic');
    expect(modelFamily('codex')).toBe('openai');
    expect(modelFamily('gemini')).toBe('google');
    expect(modelFamily('api', 'anthropic/claude-sonnet')).toBe('anthropic');
    expect(modelFamily('api', 'openai/gpt-5')).toBe('openai');
    expect(modelFamily('ollama', 'qwen3:14b')).toBe('qwen');
    expect(modelFamily('ollama', 'llama3')).toBe('meta');
    expect(modelFamily('ollama')).toBe('ollama');
    const reviewer = role({
      taskDomain: 'security_review',
      defaultProvider: 'api',
      defaultModel: 'anthropic/claude-sonnet',
    });
    const a = resolveSpecialistAssignment({
      role: reviewer,
      ranking: [{ provider: 'api', model: 'openai/gpt-5' }],
      connected: up('api', 'claude'),
      crossModelReview: true,
      builder: { provider: 'claude' },
    });
    expect(a).toMatchObject({ provider: 'api', model: 'openai/gpt-5', crossModelApplied: true });
  });

  it('a budget that pauses stops the routing; one that reroutes goes down the chain to a local model', () => {
    const r = role({ defaultProvider: 'claude', fallbackChain: [{ provider: 'codex' }, { provider: 'ollama' }] });
    const over = (action: 'pause' | 'reroute_fallback'): BudgetDecision => ({
      allowed: false,
      action,
      reason: 'This project is at its limit (x).',
    });
    const paused = resolveSpecialistAssignment({
      role: r,
      ranking: [],
      connected: up('claude', 'codex', 'ollama'),
      crossModelReview: true,
      budget: () => over('pause'),
    });
    expect(paused).toMatchObject({ status: 'paused', provider: null, reasons: ['This project is at its limit (x).'] });
    const rerouted = resolveSpecialistAssignment({
      role: r,
      ranking: [],
      connected: up('claude', 'codex', 'ollama'),
      crossModelReview: true,
      budget: (p) => (p === 'ollama' ? allow : over('reroute_fallback')),
    });
    expect(rerouted).toMatchObject({ status: 'assigned', provider: 'ollama' });
    const nowhere = resolveSpecialistAssignment({
      role: r,
      ranking: [],
      connected: up('claude', 'codex'),
      crossModelReview: true,
      budget: () => over('reroute_fallback'),
    });
    expect(nowhere.status).toBe('paused');
    expect(nowhere.reasons.at(-1)).toBe("No fallback is left within this game's budget.");
  });

  it('the review rule yields when no other family can take the review, and says so', () => {
    const reviewer = role({ taskDomain: 'security_review', defaultProvider: 'codex' });
    const over: BudgetDecision = {
      allowed: false,
      action: 'reroute_fallback',
      reason: 'This project is at its limit (x).',
    };
    const a = resolveSpecialistAssignment({
      role: reviewer,
      ranking: [],
      connected: up('codex', 'ollama'),
      crossModelReview: true,
      builder: { provider: 'ollama' },
      budget: (p) => (p === 'ollama' ? allow : over),
    });
    expect(a).toMatchObject({ status: 'assigned', provider: 'ollama', crossModelApplied: false });
    expect(a.reasons).toContain("No other model family can take the review right now, so it stays on the builder's.");
    // A budget whose rule is pause still stops it: the rule never routes around a pause.
    const paused = resolveSpecialistAssignment({
      role: reviewer,
      ranking: [],
      connected: up('codex', 'ollama'),
      crossModelReview: true,
      builder: { provider: 'ollama' },
      budget: () => ({ allowed: false, action: 'pause', reason: 'This project is at its limit (x).' }),
    });
    expect(paused.status).toBe('paused');
  });

  it('a budget that downgrades keeps the model and lowers the effort', () => {
    const a = resolveSpecialistAssignment({
      role: role({ defaultProvider: 'claude', effort: 'high' }),
      ranking: [],
      connected: up('claude'),
      crossModelReview: true,
      budget: (_p, effort) => ({
        allowed: true,
        action: 'downgrade_effort',
        downgradedEffort: 'medium',
        reason: `was ${effort}`,
      }),
    });
    expect(a).toMatchObject({ status: 'assigned', provider: 'claude', effort: 'medium', reasons: ['was high'] });
  });

  it('routes the builder first, so the reviewer lands on another family', () => {
    const roles = [
      role({ id: 'rev', name: 'Security Reviewer', taskDomain: 'security_review' }),
      role({ id: 'build', name: 'Luau Builder', taskDomain: 'coding' }),
    ];
    const rankingFor = (d: TaskDomain): ModelRef[] =>
      d === 'coding' ? [{ provider: 'codex' }] : [{ provider: 'codex' }, { provider: 'gemini' }];
    const out = routeTeam(roles, { connected: up('codex', 'gemini'), crossModelReview: true, rankingFor });
    expect(out.map((a) => [a.roleId, a.provider, a.crossModelApplied])).toEqual([
      ['rev', 'gemini', true],
      ['build', 'codex', false],
    ]);
  });
});

describe('the orchestrator service', () => {
  let db: DatabaseSync;
  let pacer: BudgetPacerService;
  let service: OrchestratorService;
  let connected: ConnectedProvider[];
  let games: { id: string; name: string }[];

  beforeEach(() => {
    db = openDatabase(':memory:');
    new Store(db);
    pacer = new BudgetPacerService(db);
    connected = up('claude', 'codex', 'gemini', 'ollama');
    games = [
      { id: 'stack', name: 'Stack Market' },
      { id: 'ferry', name: 'Lantern Ferry' },
    ];
    service = new OrchestratorService(db, pacer, { games: () => games, connected: () => connected });
  });
  afterEach(() => db.close());

  it('starts with six built-in roles, each a job description within the limit, seeded once', () => {
    const roles = service.roles();
    expect(roles.map((r) => r.name)).toEqual([
      'Lead Architect',
      'Builder',
      'UI Designer',
      '3D Art Director',
      'Playtester',
      'Security Reviewer',
    ]);
    expect(roles.every((r) => r.isBuiltin && r.instruction.length > 0 && r.instruction.length <= 1200)).toBe(true);
    expect(BUILTIN_ROLES.map((r) => r.taskDomain)).toEqual([
      'architecture',
      'coding',
      'ui_vision',
      'art_3d',
      'playtest',
      'security_review',
    ]);
    new OrchestratorService(db, pacer, { games: () => games, connected: () => connected });
    expect(service.roles()).toHaveLength(6);
  });

  it('adds, edits and removes my own roles; built-in ones can be edited, never removed', () => {
    const made = service.saveRole({
      name: '  Sound   Designer ',
      taskDomain: 'audio',
      instruction: 'Pick the sounds.',
      defaultProvider: 'gemini',
      defaultModel: ' flash ',
      effort: 'low',
      allowedMcps: ['roblox_studio', 'roblox_studio', 'bad name!'],
      fallbackChain: [{ provider: 'ollama' }, { provider: 'ollama' }, { provider: 'nope' } as never],
    });
    expect(made).toMatchObject({
      name: 'Sound Designer',
      taskDomain: 'audio',
      defaultProvider: 'gemini',
      defaultModel: 'flash',
      effort: 'low',
      allowedMcps: ['roblox_studio'],
      fallbackChain: [{ provider: 'ollama', model: null }],
      isBuiltin: false,
    });
    const edited = service.saveRole({ ...made, id: made.id, name: 'Audio Lead' });
    expect(edited.id).toBe(made.id);
    expect(edited.name).toBe('Audio Lead');
    const builtin = service.roles()[0]!;
    expect(service.saveRole({ ...builtin, effort: 'max' })).toMatchObject({
      id: 'lead-architect',
      effort: 'max',
      isBuiltin: true,
    });
    expect(() => service.removeRole('lead-architect')).toThrow('edited, not removed');
    service.removeRole(made.id);
    expect(service.roles()).toHaveLength(6);
    expect(() => service.removeRole(made.id)).toThrow('no longer exists');
  });

  it('moves an unedited Roblox-worded built-in role to the general wording, and keeps one the user changed', () => {
    const old =
      'You build the project in the repo from the approved design document. Validate inputs and keep state transitions safe. Keep modules small, run the formatter, linter and tests after each change, say which files changed, and hand each build in for review.';
    db.prepare("UPDATE orchestrator_roles SET name = 'Luau Builder', instruction = ? WHERE id = 'luau-builder'").run(
      old,
    );
    db.prepare(
      "UPDATE orchestrator_roles SET name = 'UI Designer', instruction = 'My own words.' WHERE id = 'ui-designer'",
    ).run();
    const again = new OrchestratorService(db, pacer, { games: () => games, connected: () => connected });
    const byId = new Map(again.roles().map((r) => [r.id, r]));
    expect(byId.get('luau-builder')!.name).toBe('Builder');
    expect(byId.get('ui-designer')!.instruction).toBe('My own words.');
  });

  it('refuses a role with no name, a taken name, or an instruction past 1200 characters', () => {
    const base = {
      name: 'X',
      taskDomain: 'coding' as const,
      instruction: '',
      defaultProvider: null,
      defaultModel: null,
      effort: null,
      allowedMcps: [],
      fallbackChain: [],
    };
    expect(() => service.saveRole({ ...base, name: '  ' })).toThrow('name of 1 to 60');
    expect(() => service.saveRole({ ...base, name: 'builder' })).toThrow('already a role called');
    expect(() => service.saveRole({ ...base, instruction: 'x'.repeat(1201) })).toThrow('at most 1200');
    expect(() => service.saveRole({ ...base, taskDomain: 'marketing' as never })).toThrow('kind of task');
    expect(() => service.saveRole({ ...base, id: 'gone' })).toThrow('no longer exists');
  });

  it('keeps my ranked matrix per kind of task, and the review rule is on until I turn it off', () => {
    expect(service.matrix().map((m) => m.taskDomain)).toHaveLength(8);
    expect(service.matrix().every((m) => m.ranking.length === 0)).toBe(true);
    service.setMatrix('coding', [
      { provider: 'codex', model: 'big' },
      { provider: 'claude' },
      { provider: 'codex', model: 'big' },
    ]);
    expect(service.matrix().find((m) => m.taskDomain === 'coding')!.ranking).toEqual([
      { provider: 'codex', model: 'big' },
      { provider: 'claude', model: null },
    ]);
    expect(service.crossModelReview()).toBe(true);
    expect(service.setCrossModelReview(false)).toBe(false);
    expect(service.setCrossModelReview(true)).toBe(true);
    expect(cleanRefs('nope')).toEqual([]);
    expect(
      cleanRefs(
        Array(20)
          .fill(0)
          .map((_, i) => ({ provider: 'api', model: `m${i}` })),
      ),
    ).toHaveLength(8);
  });

  it('previews a game: the ranked builder, and a reviewer from another family', () => {
    service.setMatrix('coding', [{ provider: 'codex' }]);
    service.setMatrix('security_review', [{ provider: 'codex' }, { provider: 'claude' }]);
    const p = service.preview('stack');
    expect(p.find((a) => a.roleId === 'luau-builder')).toMatchObject({ status: 'assigned', provider: 'codex' });
    expect(p.find((a) => a.roleId === 'security-reviewer')).toMatchObject({
      provider: 'claude',
      crossModelApplied: true,
    });
    expect(() => service.preview('gone')).toThrow('no longer exists');
    // A preview stores nothing.
    expect(service.lastAssignments('stack')).toBeNull();
  });

  it('delegates goals to several games, each inside its own budget', () => {
    pacer.setTier('claude', 'tier_100');
    pacer.setGameBudget({
      gameId: 'stack',
      windowKind: 'weekly',
      globalMaxPercent: 10,
      perProvider: {},
      onLimitReached: 'pause',
    });
    pacer.setGameBudget({
      gameId: 'ferry',
      windowKind: 'weekly',
      globalMaxPercent: 25,
      perProvider: {},
      onLimitReached: 'pause',
    });
    const a = service.delegate('stack', '  Add a bigger stall.  ');
    const b = service.delegate('ferry', 'Make the boat steerable.');
    expect(a).toMatchObject({
      gameId: 'stack',
      gameName: 'Stack Market',
      goal: 'Add a bigger stall.',
      status: 'active',
    });
    expect(a.budget.globalMaxPercent).toBe(10);
    expect(b.budget.globalMaxPercent).toBe(25);
    expect(a.assignments).toHaveLength(6);
    expect(service.lastAssignments('stack')).toHaveLength(6);
    expect(service.state().games.map((g) => [g.gameId, g.status, g.goal])).toEqual([
      ['stack', 'active', 'Add a bigger stall.'],
      ['ferry', 'active', 'Make the boat steerable.'],
    ]);
    expect(() => service.delegate('stack', '   ')).toThrow('1 to 8,000');
  });

  it('a game over its budget is blocked when the rule is pause, and reroutes to the local model when told to', () => {
    for (const p of ['claude', 'codex', 'gemini'] as const) pacer.setTier(p, 'tier_100');
    pacer.setGameBudget({
      gameId: 'stack',
      windowKind: 'weekly',
      globalMaxPercent: 5,
      perProvider: {},
      onLimitReached: 'pause',
    });
    pacer.recordTurnUsage({
      gameId: 'stack',
      chatId: null,
      provider: 'claude',
      inputTokens: 30_000_000,
      outputTokens: 0,
    });
    const blocked = service.delegate('stack', 'One more feature.');
    expect(blocked.status).toBe('blocked');
    expect(blocked.assignments.every((x) => x.status === 'paused')).toBe(true);
    pacer.setGameBudget({
      gameId: 'stack',
      windowKind: 'weekly',
      globalMaxPercent: 5,
      perProvider: {},
      onLimitReached: 'reroute_fallback',
    });
    const rerouted = service.delegate('stack', 'One more feature.');
    expect(rerouted.status).toBe('active');
    expect(rerouted.assignments.every((x) => x.provider === 'ollama')).toBe(true);
    // The other game, inside its own budget, is routed as usual.
    expect(service.preview('ferry').some((x) => x.provider !== 'ollama')).toBe(true);
  });

  it('pauses and resumes a game; a paused game takes no goal and routes no one', () => {
    service.delegate('stack', 'Ship the slice.');
    const paused = service.setPaused('stack', true);
    expect(paused.status).toBe('paused');
    expect(paused.assignments.every((a) => a.status === 'paused')).toBe(true);
    expect(pacer.checkGameBudget('stack', 'claude').allowed).toBe(false);
    expect(() => service.delegate('stack', 'More.')).toThrow('paused');
    expect(service.setPaused('stack', false).status).toBe('active');
    expect(service.setPaused('ferry', true).status).toBe('paused');
    expect(service.setPaused('ferry', false).status).toBe('idle');
  });

  it('state lists what is connected and healthy only', () => {
    connected = [
      { provider: 'claude', healthy: false },
      { provider: 'gemini', healthy: true },
    ];
    expect(service.state().connected).toEqual(['gemini']);
  });

  it('the routing note names each role and says routing grants nothing', () => {
    const note = routingNote('Stack Market', service.preview('stack'));
    expect(note).toContain("The orchestrator routed Stack Market's team for this goal:");
    expect(note).toContain('- Builder: ');
    expect(note).toContain('Routing grants nothing: every tool that asks still asks.');
  });
});

describe('the chat manager and the budget', () => {
  it("a paused game's chat starts no turn and stores nothing; each turn's tokens reach the ledger", async () => {
    const db = openDatabase(':memory:');
    const store = new Store(db);
    const pacer = new BudgetPacerService(db);
    const project = store.addProject('C:\\games\\stack', 'Stack Market');
    const chatId = store.createChat(project.id, 'Builder', 'claude').id;
    const manager = new ChatManager({
      store,
      history: new History(db),
      providers: { claude: new FakeProvider('claude') },
      reviewDiff: async () => '',
      preamble: () => '',
      log: { file: '', info: () => undefined, warn: () => undefined, error: () => undefined },
      denyRules: () => denyRules(store),
      emit: () => undefined,
      notify: () => undefined,
      turnUsage: (id, u) => void pacer.recordTurnUsage({ ...u, chatId: id, gameId: 'stack' }),
      budgetGuard: () => {
        const d = pacer.checkGameBudget('stack', 'claude');
        return !d.allowed && d.action === 'pause' ? d.reason : null;
      },
    });
    try {
      manager.send(chatId, 'hello there');
      await vi.waitFor(() => expect(manager.isBusy(chatId)).toBe(false));
      // The stand-in model reports 120 in and 30 out: 120 + 30 * 5 weighted tokens.
      expect(pacer.gameUsageSummary('stack').providers).toEqual([
        { provider: 'claude', weightedTokens: 270, costUsd: 0.0012, percent: 0 },
      ]);
      const before = manager.snapshot(chatId).items.length;
      pacer.setGamePaused('stack', true);
      expect(() => manager.send(chatId, 'one more')).toThrow('This project is paused.');
      expect(manager.snapshot(chatId).items.length).toBe(before);
      expect(manager.isBusy(chatId)).toBe(false);
      pacer.setGamePaused('stack', false);
      manager.send(chatId, 'one more');
      await vi.waitFor(() => expect(manager.isBusy(chatId)).toBe(false));
      expect(pacer.gameUsageSummary('stack').turns).toBe(2);
    } finally {
      manager.closeAll();
      db.close();
    }
  });
});

describe('safety and wiring', () => {
  it('the orchestrator and budgets code never answers a card, approves, or touches the Studio lock', () => {
    const root = path.join(__dirname, '..', '..', 'electron');
    for (const dir of ['orchestrator', 'budgets'])
      for (const f of readdirSync(path.join(root, dir))) {
        const src = readFileSync(path.join(root, dir, f), 'utf8')
          .replace(/^\s*\/\/.*$/gm, '')
          .replace(/\/\*[\s\S]*?\*\//g, '');
        expect(src, `${dir}/${f}`).not.toMatch(
          /answerPermission|canRemember|\.decide\(|deliverables|ResourceLockManager|forceRelease|studioAct/,
        );
      }
  });

  it('every channel is checked, desktop only, and takes nothing extra', () => {
    const mine = Object.keys(contract).filter((c) => c.startsWith('budgets:') || c.startsWith('orchestrator:'));
    expect(mine.sort()).toEqual([
      'budgets:game',
      'budgets:recheck',
      'budgets:setGame',
      'budgets:setTier',
      'budgets:telemetry',
      'budgets:tiers',
      'orchestrator:delegate',
      'orchestrator:preview',
      'orchestrator:removeRole',
      'orchestrator:saveRole',
      'orchestrator:setCrossReview',
      'orchestrator:setMatrix',
      'orchestrator:setPaused',
      'orchestrator:state',
    ]);
    for (const c of mine) expect(DESKTOP_ONLY.has(c), c).toBe(true);
    expect(parseInput('budgets:setTier', { provider: 'claude', tierId: 'tier_100' }).success).toBe(true);
    expect(parseInput('budgets:setTier', { provider: 'claude', tierId: 'tier_500' }).success).toBe(false);
    expect(
      parseInput('budgets:setGame', {
        gameId: 'stack',
        windowKind: 'weekly',
        globalMaxPercent: 10,
        perProvider: { claude: 25 },
        onLimitReached: 'pause',
      }).success,
    ).toBe(true);
    expect(
      parseInput('budgets:setGame', {
        gameId: 'stack',
        windowKind: 'weekly',
        globalMaxPercent: 110,
        perProvider: {},
        onLimitReached: 'pause',
      }).success,
    ).toBe(false);
    expect(
      parseInput('budgets:setGame', {
        gameId: 'stack',
        windowKind: 'weekly',
        globalMaxPercent: null,
        perProvider: { gpt: 5 },
        onLimitReached: 'pause',
      }).success,
    ).toBe(false);
    const roleInput = {
      name: 'Sound',
      taskDomain: 'audio',
      instruction: '',
      defaultProvider: null,
      defaultModel: null,
      effort: null,
      allowedMcps: [],
      fallbackChain: [],
    };
    expect(parseInput('orchestrator:saveRole', roleInput).success).toBe(true);
    expect(parseInput('orchestrator:saveRole', { ...roleInput, instruction: 'x'.repeat(1201) }).success).toBe(false);
    expect(parseInput('orchestrator:saveRole', { ...roleInput, isBuiltin: true }).success).toBe(false);
    expect(parseInput('orchestrator:delegate', { gameId: 'stack', goal: '  ' }).success).toBe(false);
    expect(parseInput('orchestrator:delegate', { gameId: 'stack', goal: 'Go.', allow: true }).success).toBe(false);
  });
});

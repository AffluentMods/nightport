import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { BudgetPacerService } from '../../electron/budgets/pacer';
import { TIER_PRESETS, TOKEN_WEIGHTS, defaultTierFor, lowerEffort, weightedTokens } from '../../electron/budgets/tiers';

// The usage pacer: a ledger of every turn's tokens, a projected plan percent between real readings,
// a window estimate corrected by each reading, and per-game budgets with a rule for the limit.

let db: DatabaseSync;
let store: Store;
let chatId: number;
let clock: number;
let pacer: BudgetPacerService;

const HOUR = 3600_000;
const DAY = 24 * HOUR;

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
  const projectId = store.addProject('C:\\games\\stack', 'Stack Market').id;
  chatId = store.createChat(projectId, 'Builder', 'claude').id;
  clock = Date.UTC(2026, 11, 15, 12, 0, 0);
  pacer = new BudgetPacerService(db, { now: () => clock });
});

afterEach(() => db.close());

/** A turn that weighs exactly `weighted` tokens (all input). */
const spend = (
  weighted: number,
  o: { gameId?: string | null; provider?: 'claude' | 'codex' | 'gemini' | 'ollama' | 'api'; costUsd?: number } = {},
) =>
  pacer.recordTurnUsage({
    gameId: o.gameId === undefined ? 'stack' : o.gameId,
    chatId,
    provider: o.provider ?? 'claude',
    model: 'm',
    inputTokens: weighted,
    outputTokens: 0,
    costUsd: o.costUsd,
  });

describe('tiers and weighted tokens', () => {
  it('output weighs most, a cache read least', () => {
    expect(TOKEN_WEIGHTS).toEqual({ input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 });
    expect(
      weightedTokens({ inputTokens: 1000, outputTokens: 200, cacheReadTokens: 10_000, cacheWriteTokens: 400 }),
    ).toBe(1000 + 1000 + 1000 + 500);
    expect(weightedTokens({ inputTokens: -5, outputTokens: Number.NaN })).toBe(0);
  });

  it('the presets check usage every 2M, 5M and 10M weighted tokens; dollars and local never', () => {
    expect(TIER_PRESETS.tier_20.probeDeltaTokens).toBe(2_000_000);
    expect(TIER_PRESETS.tier_100.probeDeltaTokens).toBe(5_000_000);
    expect(TIER_PRESETS.tier_200.probeDeltaTokens).toBe(10_000_000);
    expect(TIER_PRESETS.api_usd).toMatchObject({ usd: true, probeDeltaTokens: 0 });
    expect(TIER_PRESETS.ollama_local).toMatchObject({ unlimited: true, probeDeltaTokens: 0 });
    expect(defaultTierFor('ollama')).toBe('ollama_local');
    expect(defaultTierFor('api')).toBe('api_usd');
    expect(defaultTierFor('claude')).toBe('tier_20');
  });

  it('effort steps down one at a time, and not below low', () => {
    expect(lowerEffort('max')).toBe('xhigh');
    expect(lowerEffort('high')).toBe('medium');
    expect(lowerEffort(null)).toBe('low');
    expect(lowerEffort('low')).toBeNull();
  });
});

describe('the ledger and the probes', () => {
  it('records each turn exactly, and counts it since the last check', () => {
    const r = pacer.recordTurnUsage({
      gameId: 'stack',
      chatId,
      provider: 'claude',
      model: 'big',
      inputTokens: 1000,
      outputTokens: 200,
      cacheReadTokens: 10_000,
      cacheWriteTokens: 400,
      costUsd: 0.25,
    });
    expect(r.weightedTokens).toBe(3500);
    const row = db.prepare('SELECT * FROM token_ledger').get() as Record<string, unknown>;
    expect(row).toMatchObject({
      game_id: 'stack',
      chat_id: chatId,
      provider: 'claude',
      model: 'big',
      input_tokens: 1000,
      output_tokens: 200,
      cache_read_tokens: 10_000,
      cache_write_tokens: 400,
      weighted_tokens: 3500,
      cost_usd: 0.25,
      created_at: '2026-12-15 12:00:00',
    });
    expect(pacer.tier('claude').tokensSinceProbe).toBe(3500);
  });

  it('asks for a first reading at once, then again every probe delta', () => {
    pacer.setTier('claude', 'tier_100');
    expect(pacer.needsProbe('claude')).toBe(false);
    expect(spend(10).needsProbe).toBe(true);
    pacer.applyProbeReading('claude', 20);
    expect(pacer.needsProbe('claude')).toBe(false);
    expect(spend(4_999_999).needsProbe).toBe(false);
    expect(pacer.tier('claude').tokensUntilProbe).toBe(1);
    expect(spend(1).needsProbe).toBe(true);
  });

  it('projects between readings, then re-anchors to the real percent and resets the count', () => {
    pacer.setTier('claude', 'tier_100');
    pacer.applyProbeReading('claude', 20);
    spend(5_000_000);
    // 5M of an estimated 100M window is 5 points on top of the last reading.
    expect(pacer.projectedProviderPercent('claude')).toBe(25);
    const after = pacer.applyProbeReading('claude', 25);
    expect(after).toMatchObject({ lastProbedPercent: 25, tokensSinceProbe: 0, projectedPercent: 25, calibrated: true });
    expect(after.lastProbedAt).toBe('2026-12-15 12:00:00');
  });

  it('corrects the window estimate smoothly from what a reading implies', () => {
    pacer.setTier('claude', 'tier_100');
    pacer.applyProbeReading('claude', 10);
    spend(5_000_000);
    // 5M tokens moved the plan 10 points, so the window looks like 50M: 0.7 * 100M + 0.3 * 50M.
    expect(pacer.applyProbeReading('claude', 20).estimatedWindowTokens).toBe(85_000_000);
    spend(5_000_000);
    expect(pacer.applyProbeReading('claude', 30).estimatedWindowTokens).toBe(74_500_000);
  });

  it('a reading that went down is a window reset: it re-anchors and leaves the estimate alone', () => {
    pacer.setTier('claude', 'tier_100');
    pacer.applyProbeReading('claude', 80);
    spend(3_000_000);
    const after = pacer.applyProbeReading('claude', 2);
    expect(after).toMatchObject({ lastProbedPercent: 2, tokensSinceProbe: 0, estimatedWindowTokens: 100_000_000 });
    // A reading that barely moved says nothing about the window either.
    spend(1_000_000);
    expect(pacer.applyProbeReading('claude', 2.2).estimatedWindowTokens).toBe(100_000_000);
    expect(() => pacer.applyProbeReading('claude', Number.NaN)).toThrow('percent');
  });

  it('never projects past 100, and clamps a reading into 0 to 100', () => {
    pacer.applyProbeReading('claude', 99);
    spend(50_000_000);
    expect(pacer.projectedProviderPercent('claude')).toBe(100);
    expect(pacer.applyProbeReading('claude', 140).lastProbedPercent).toBe(100);
  });

  it("a dollar tier is this month's spend against its cap; a local model is never limited", () => {
    expect(pacer.projectedProviderPercent('api')).toBeNull();
    pacer.setTier('api', 'api_usd', { monthlyUsdCap: 50 });
    spend(1000, { provider: 'api', costUsd: 5 });
    expect(pacer.projectedProviderPercent('api')).toBe(10);
    expect(pacer.needsProbe('api')).toBe(false);
    // Last month's spend doesn't count.
    clock += 20 * DAY;
    expect(pacer.projectedProviderPercent('api')).toBe(0);
    spend(9_000_000_000, { provider: 'ollama' });
    expect(pacer.projectedProviderPercent('ollama')).toBeNull();
    expect(pacer.needsProbe('ollama')).toBe(false);
  });

  it('changing the tier starts its pacing over; the same tier keeps what was learned', () => {
    pacer.setTier('claude', 'tier_100');
    pacer.applyProbeReading('claude', 40);
    spend(1_000_000);
    expect(pacer.setTier('claude', 'tier_100', { probeDeltaTokens: 3_000_000 })).toMatchObject({
      probeDeltaTokens: 3_000_000,
      lastProbedPercent: 40,
      tokensSinceProbe: 1_000_000,
    });
    expect(pacer.setTier('claude', 'tier_200')).toMatchObject({
      tierId: 'tier_200',
      probeDeltaTokens: 10_000_000,
      estimatedWindowTokens: 200_000_000,
      lastProbedPercent: null,
      tokensSinceProbe: 0,
      calibrated: false,
    });
    expect(pacer.tiers().map((t) => t.provider)).toEqual(['claude', 'codex', 'gemini', 'ollama', 'claude-api', 'api']);
  });
});

describe("a game's share and its budget", () => {
  beforeEach(() => {
    pacer.setTier('claude', 'tier_100');
    pacer.setTier('codex', 'tier_100');
  });

  it('sums a game per provider in its window, and across models as the average of the metered plans', () => {
    spend(30_000_000);
    spend(5_000_000, { gameId: 'ferry' });
    spend(1_000_000, { gameId: null });
    const s = pacer.gameUsageSummary('stack');
    expect(s.providers).toEqual([{ provider: 'claude', weightedTokens: 30_000_000, costUsd: 0, percent: 30 }]);
    // 30% of one plan and nothing on the other: 15% of the two.
    expect(s.globalPercent).toBe(15);
    expect(s.turns).toBe(1);
    expect(pacer.gameUsageSummary('ferry').globalPercent).toBe(2.5);
  });

  it('only counts the budget window: five hours, seven days, or this month', () => {
    spend(10_000_000);
    clock += 6 * HOUR;
    spend(10_000_000);
    const set = (windowKind: 'five_hour' | 'weekly' | 'monthly') =>
      pacer.setGameBudget({
        gameId: 'stack',
        windowKind,
        globalMaxPercent: null,
        perProvider: {},
        onLimitReached: 'pause',
      });
    set('five_hour');
    expect(pacer.gameUsageSummary('stack').providers[0]!.percent).toBe(10);
    set('weekly');
    expect(pacer.gameUsageSummary('stack').providers[0]!.percent).toBe(20);
    clock += 8 * DAY;
    expect(pacer.gameUsageSummary('stack').providers).toEqual([]);
    set('monthly');
    expect(pacer.gameUsageSummary('stack').providers[0]!.percent).toBe(20);
  });

  it('allows inside the budget, and pauses at the limit by default', () => {
    expect(pacer.checkGameBudget('stack', 'claude', 'high')).toEqual({
      allowed: true,
      action: 'allow',
      reason: 'Within its budget.',
    });
    pacer.setGameBudget({
      gameId: 'stack',
      windowKind: 'weekly',
      globalMaxPercent: 10,
      perProvider: {},
      onLimitReached: 'pause',
    });
    spend(19_000_000);
    expect(pacer.checkGameBudget('stack', 'claude').allowed).toBe(true);
    spend(1_000_000);
    expect(pacer.checkGameBudget('stack', 'claude')).toEqual({
      allowed: false,
      action: 'pause',
      reason: 'This project is at its limit (it has used 10% of your plans, and its limit is 10%).',
    });
    // Another game is untouched by it.
    expect(pacer.checkGameBudget('ferry', 'claude').allowed).toBe(true);
  });

  it('a per-provider limit stops that provider only', () => {
    pacer.setGameBudget({
      gameId: 'stack',
      windowKind: 'weekly',
      globalMaxPercent: null,
      perProvider: { claude: 25 },
      onLimitReached: 'pause',
    });
    spend(25_000_000);
    expect(pacer.checkGameBudget('stack', 'claude')).toMatchObject({
      allowed: false,
      reason: 'This project is at its limit (it has used 25% of the claude plan, and its limit there is 25%).',
    });
    expect(pacer.checkGameBudget('stack', 'codex').allowed).toBe(true);
  });

  it('downgrade effort drops one step, and pauses when there is no step left', () => {
    pacer.setGameBudget({
      gameId: 'stack',
      windowKind: 'weekly',
      globalMaxPercent: 5,
      perProvider: {},
      onLimitReached: 'downgrade_effort',
    });
    spend(10_000_000);
    expect(pacer.checkGameBudget('stack', 'claude', 'high')).toMatchObject({
      allowed: true,
      action: 'downgrade_effort',
      downgradedEffort: 'medium',
    });
    expect(pacer.checkGameBudget('stack', 'claude', 'low')).toMatchObject({ allowed: false, action: 'pause' });
  });

  it('reroute sends the work on, and a local model is always inside the budget', () => {
    pacer.setGameBudget({
      gameId: 'stack',
      windowKind: 'weekly',
      globalMaxPercent: 5,
      perProvider: {},
      onLimitReached: 'reroute_fallback',
    });
    spend(10_000_000);
    expect(pacer.checkGameBudget('stack', 'claude')).toMatchObject({ allowed: false, action: 'reroute_fallback' });
    expect(pacer.checkGameBudget('stack', 'ollama')).toMatchObject({ allowed: true, action: 'allow' });
  });

  it('a paused game runs nothing, local model included, until resumed', () => {
    pacer.setGamePaused('stack', true);
    expect(pacer.checkGameBudget('stack', 'ollama')).toEqual({
      allowed: false,
      action: 'pause',
      reason: 'This project is paused.',
    });
    expect(pacer.getGameBudget('stack').paused).toBe(true);
    pacer.setGamePaused('stack', false);
    expect(pacer.checkGameBudget('stack', 'claude').allowed).toBe(true);
  });

  it('keeps a budget as given, and refuses what is not a percent, a window or a policy', () => {
    const b = pacer.setGameBudget({
      gameId: 'stack',
      windowKind: 'monthly',
      globalMaxPercent: 12.34,
      perProvider: { claude: 10, codex: 25 },
      onLimitReached: 'reroute_fallback',
    });
    expect(b).toMatchObject({
      windowKind: 'monthly',
      globalMaxPercent: 12.3,
      perProvider: { claude: 10, codex: 25 },
      onLimitReached: 'reroute_fallback',
      paused: false,
    });
    expect(pacer.getGameBudget('new-game')).toMatchObject({
      windowKind: 'weekly',
      globalMaxPercent: null,
      perProvider: {},
      onLimitReached: 'pause',
      paused: false,
    });
    const bad = (over: Record<string, unknown>) => () =>
      pacer.setGameBudget({
        gameId: 'stack',
        windowKind: 'weekly',
        globalMaxPercent: 10,
        perProvider: {},
        onLimitReached: 'pause',
        ...over,
      } as never);
    expect(bad({ globalMaxPercent: 101 })).toThrow('percent from 0 to 100');
    expect(bad({ perProvider: { claude: -1 } })).toThrow('percent from 0 to 100');
    expect(bad({ perProvider: { gpt: 5 } })).toThrow('provider');
    expect(bad({ windowKind: 'yearly' })).toThrow('window');
    expect(bad({ onLimitReached: 'ignore' })).toThrow('policy');
    // Pausing keeps the rest of the budget.
    expect(pacer.setGamePaused('stack', true)).toMatchObject({ globalMaxPercent: 12.3, paused: true });
  });

  it('the ledger outlives its chat', () => {
    spend(1000);
    store.archiveChat(chatId);
    store.deleteChatForever(chatId);
    expect(db.prepare('SELECT chat_id, game_id FROM token_ledger').get()).toEqual({ chat_id: null, game_id: 'stack' });
  });
});

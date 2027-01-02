// The usage pacer: every turn's tokens go into a ledger, and between real usage checks each provider's
// plan percent is projected from the tokens spent since the last check. When enough tokens have gone
// by (the tier's probe delta) the provider is asked for its real percent, the projection is re-anchored
// to it, and the guess of how many tokens the plan's window holds is corrected.
//
// Each game can have a budget: the most of the plans it may use (all models together, and per
// provider) and what happens at the limit. The pacer only answers "may this run"; it never answers a
// permission card and never runs anything. No Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import {
  BUDGET_TIER_IDS,
  BUDGET_WINDOWS,
  LIMIT_POLICIES,
  PROVIDER_IDS,
  type BudgetDecision,
  type BudgetTierId,
  type BudgetWindow,
  type EffortLevel,
  type GameBudget,
  type GameUsageSummary,
  type LimitPolicy,
  type ProviderId,
  type ProviderTierView,
} from '../shared/types';
import { UserError } from '../store/repo';
import { TIER_PRESETS, defaultTierFor, lowerEffort, weightedTokens, type TurnTokens } from './tiers';

/** How much a new measurement moves the window estimate (the rest stays with the old estimate). */
const SMOOTHING = 0.3;
/** A reading has to move at least this far before it says anything about the window's size. */
const MIN_MOVE_PERCENT = 0.5;
const WINDOW_MIN = 100_000;
const WINDOW_MAX = 50_000_000_000;

interface TierRow {
  provider: ProviderId;
  tier_id: BudgetTierId;
  monthly_usd_cap: number | null;
  probe_delta_tokens: number;
  estimated_window_tokens: number;
  last_probed_percent: number | null;
  last_probed_at: string | null;
  tokens_since_probe: number;
}

interface BudgetRow {
  game_id: string;
  window_kind: BudgetWindow;
  global_max_percent: number | null;
  per_provider_json: string;
  on_limit_reached: LimitPolicy;
  paused: number;
  updated_at: string;
}

export interface TurnUsage extends TurnTokens {
  gameId: string | null;
  chatId: number | null;
  provider: ProviderId;
  model?: string | null;
  costUsd?: number;
}

/**
 * How the chat manager reaches the pacer, which is made later: filled in once the IPC layer exists.
 * usage records a turn's tokens; guard says why a chat may not start a turn (or null).
 */
export interface BudgetLink {
  usage: ((chatId: number, usage: Omit<TurnUsage, 'gameId' | 'chatId'>) => void) | null;
  guard: ((chatId: number) => string | null) | null;
}

const sqlTime = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const round1 = (n: number) => Math.round(n * 10) / 10;
const isProvider = (p: string): p is ProviderId => (PROVIDER_IDS as readonly string[]).includes(p);

export class BudgetPacerService {
  private readonly now: () => number;

  constructor(
    private readonly db: DatabaseSync,
    opts: { now?: () => number } = {},
  ) {
    this.now = opts.now ?? Date.now;
  }

  // ---- Provider tiers ----

  private row(provider: ProviderId): TierRow {
    const had = this.db.prepare('SELECT * FROM provider_tiers WHERE provider = ?').get(provider) as unknown as
      | TierRow
      | undefined;
    if (had) return had;
    const preset = TIER_PRESETS[defaultTierFor(provider)];
    this.db
      .prepare(
        `INSERT INTO provider_tiers (provider, tier_id, probe_delta_tokens, estimated_window_tokens)
         VALUES (?, ?, ?, ?)`,
      )
      .run(provider, preset.id, preset.probeDeltaTokens, preset.estimatedWindowTokens);
    return this.db.prepare('SELECT * FROM provider_tiers WHERE provider = ?').get(provider) as unknown as TierRow;
  }

  /** This month's spend on a provider, for a tier measured in dollars. */
  private monthCost(provider: ProviderId, gameId?: string): number {
    const d = new Date(this.now());
    const start = sqlTime(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
    const r = (
      gameId === undefined
        ? this.db
            .prepare('SELECT COALESCE(SUM(cost_usd), 0) AS c FROM token_ledger WHERE provider = ? AND created_at >= ?')
            .get(provider, start)
        : this.db
            .prepare(
              'SELECT COALESCE(SUM(cost_usd), 0) AS c FROM token_ledger WHERE provider = ? AND created_at >= ? AND game_id = ?',
            )
            .get(provider, start, gameId)
    ) as { c: number };
    return r.c;
  }

  private view(r: TierRow): ProviderTierView {
    const preset = TIER_PRESETS[r.tier_id];
    let projected: number | null;
    if (preset.unlimited) projected = null;
    else if (preset.usd)
      projected =
        r.monthly_usd_cap && r.monthly_usd_cap > 0 ? (this.monthCost(r.provider) / r.monthly_usd_cap) * 100 : null;
    else
      projected =
        (r.last_probed_percent ?? 0) +
        (r.estimated_window_tokens > 0 ? (r.tokens_since_probe / r.estimated_window_tokens) * 100 : 0);
    return {
      provider: r.provider,
      tierId: r.tier_id,
      monthlyUsdCap: r.monthly_usd_cap,
      probeDeltaTokens: r.probe_delta_tokens,
      estimatedWindowTokens: r.estimated_window_tokens,
      lastProbedPercent: r.last_probed_percent,
      lastProbedAt: r.last_probed_at,
      tokensSinceProbe: r.tokens_since_probe,
      projectedPercent: projected === null ? null : round1(clamp(projected, 0, 100)),
      tokensUntilProbe:
        r.probe_delta_tokens > 0 && !preset.usd && !preset.unlimited
          ? Math.max(0, r.probe_delta_tokens - r.tokens_since_probe)
          : 0,
      calibrated: r.last_probed_at !== null,
    };
  }

  tier(provider: ProviderId): ProviderTierView {
    return this.view(this.row(provider));
  }

  /** Every provider's tier, in the app's usual order. */
  tiers(providers: readonly ProviderId[] = PROVIDER_IDS): ProviderTierView[] {
    return providers.map((p) => this.tier(p));
  }

  /**
   * Puts a provider on a tier. Changing the tier starts its pacing from the tier's own numbers; the
   * same tier keeps what was learned, and only the given numbers change.
   */
  setTier(
    provider: ProviderId,
    tierId: BudgetTierId,
    o: { monthlyUsdCap?: number | null; probeDeltaTokens?: number; estimatedWindowTokens?: number } = {},
  ): ProviderTierView {
    if (!isProvider(provider)) throw new UserError('That provider is not known.');
    if (!(BUDGET_TIER_IDS as readonly string[]).includes(tierId)) throw new UserError('That tier is not known.');
    const cur = this.row(provider);
    const preset = TIER_PRESETS[tierId];
    const changed = cur.tier_id !== tierId;
    const whole = (n: number | undefined, fallback: number, max: number) =>
      n === undefined ? fallback : clamp(Math.floor(Number.isFinite(n) ? n : fallback), 0, max);
    const cap =
      o.monthlyUsdCap === undefined
        ? changed
          ? null
          : cur.monthly_usd_cap
        : o.monthlyUsdCap === null
          ? null
          : clamp(o.monthlyUsdCap, 0, 1_000_000);
    this.db
      .prepare(
        `UPDATE provider_tiers SET tier_id = ?, monthly_usd_cap = ?, probe_delta_tokens = ?, estimated_window_tokens = ?,
           last_probed_percent = ?, last_probed_at = ?, tokens_since_probe = ? WHERE provider = ?`,
      )
      .run(
        tierId,
        cap,
        whole(o.probeDeltaTokens, changed ? preset.probeDeltaTokens : cur.probe_delta_tokens, WINDOW_MAX),
        whole(
          o.estimatedWindowTokens,
          changed ? preset.estimatedWindowTokens : cur.estimated_window_tokens,
          WINDOW_MAX,
        ),
        changed ? null : cur.last_probed_percent,
        changed ? null : cur.last_probed_at,
        changed ? 0 : cur.tokens_since_probe,
        provider,
      );
    return this.tier(provider);
  }

  // ---- The ledger and the probes ----

  /** One turn's tokens: into the ledger and onto the provider's count since its last real check. */
  recordTurnUsage(u: TurnUsage): { weightedTokens: number; needsProbe: boolean } {
    const weighted = weightedTokens(u);
    const n = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
    const cost = typeof u.costUsd === 'number' && Number.isFinite(u.costUsd) && u.costUsd > 0 ? u.costUsd : 0;
    this.row(u.provider);
    this.db
      .prepare(
        `INSERT INTO token_ledger (game_id, chat_id, provider, model, input_tokens, output_tokens, cache_read_tokens,
           cache_write_tokens, weighted_tokens, cost_usd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        u.gameId,
        u.chatId,
        u.provider,
        u.model ?? null,
        n(u.inputTokens),
        n(u.outputTokens),
        n(u.cacheReadTokens),
        n(u.cacheWriteTokens),
        weighted,
        cost,
        sqlTime(this.now()),
      );
    this.db
      .prepare('UPDATE provider_tiers SET tokens_since_probe = tokens_since_probe + ? WHERE provider = ?')
      .run(weighted, u.provider);
    return { weightedTokens: weighted, needsProbe: this.needsProbe(u.provider) };
  }

  /** Enough tokens have gone by since the last real reading (or there has never been one). */
  needsProbe(provider: ProviderId): boolean {
    const r = this.row(provider);
    const preset = TIER_PRESETS[r.tier_id];
    if (preset.usd || preset.unlimited || r.probe_delta_tokens <= 0) return false;
    if (r.last_probed_at === null) return r.tokens_since_probe > 0;
    return r.tokens_since_probe >= r.probe_delta_tokens;
  }

  /**
   * A real reading of the plan's percent. The projection is re-anchored to it, the count since the
   * last check starts again, and the window estimate moves part of the way toward what the reading
   * implies (tokens spent divided by the percent they moved). A reading that went down means the
   * window reset: it re-anchors, and says nothing about the window's size.
   */
  applyProbeReading(provider: ProviderId, actualPercent: number): ProviderTierView {
    if (!Number.isFinite(actualPercent)) throw new UserError('A usage reading is a percent from 0 to 100.');
    const actual = clamp(actualPercent, 0, 100);
    const r = this.row(provider);
    let estimate = r.estimated_window_tokens;
    const moved = r.last_probed_percent === null ? null : actual - r.last_probed_percent;
    if (moved !== null && moved >= MIN_MOVE_PERCENT && r.tokens_since_probe > 0) {
      const observed = r.tokens_since_probe / (moved / 100);
      estimate = Math.round(
        clamp(estimate > 0 ? estimate * (1 - SMOOTHING) + observed * SMOOTHING : observed, WINDOW_MIN, WINDOW_MAX),
      );
    }
    this.db
      .prepare(
        `UPDATE provider_tiers SET last_probed_percent = ?, last_probed_at = ?, tokens_since_probe = 0,
           estimated_window_tokens = ? WHERE provider = ?`,
      )
      .run(actual, sqlTime(this.now()), estimate, provider);
    return this.tier(provider);
  }

  /** Where a provider's plan stands now (null: unlimited, or a dollar tier with no cap set). */
  projectedProviderPercent(provider: ProviderId): number | null {
    return this.tier(provider).projectedPercent;
  }

  // ---- A game's share ----

  private windowStart(kind: BudgetWindow): string {
    const t = this.now();
    if (kind === 'five_hour') return sqlTime(t - 5 * 3600_000);
    if (kind === 'weekly') return sqlTime(t - 7 * 24 * 3600_000);
    const d = new Date(t);
    return sqlTime(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  }

  getGameBudget(gameId: string): GameBudget {
    const r = this.db.prepare('SELECT * FROM game_budgets WHERE game_id = ?').get(gameId) as unknown as
      | BudgetRow
      | undefined;
    if (!r)
      return {
        gameId,
        windowKind: 'weekly',
        globalMaxPercent: null,
        perProvider: {},
        onLimitReached: 'pause',
        paused: false,
        updatedAt: null,
      };
    let per: Partial<Record<ProviderId, number>> = {};
    try {
      const raw = JSON.parse(r.per_provider_json) as Record<string, unknown>;
      per = Object.fromEntries(
        Object.entries(raw).filter(([k, v]) => isProvider(k) && typeof v === 'number' && v >= 0 && v <= 100),
      ) as Partial<Record<ProviderId, number>>;
    } catch {
      per = {};
    }
    return {
      gameId,
      windowKind: r.window_kind,
      globalMaxPercent: r.global_max_percent,
      perProvider: per,
      onLimitReached: r.on_limit_reached,
      paused: r.paused === 1,
      updatedAt: r.updated_at,
    };
  }

  setGameBudget(b: {
    gameId: string;
    windowKind: BudgetWindow;
    globalMaxPercent: number | null;
    perProvider: Partial<Record<ProviderId, number>>;
    onLimitReached: LimitPolicy;
  }): GameBudget {
    if (!b.gameId.trim() || b.gameId.length > 120) throw new UserError('That game is not known.');
    if (!(BUDGET_WINDOWS as readonly string[]).includes(b.windowKind)) throw new UserError('That window is not known.');
    if (!(LIMIT_POLICIES as readonly string[]).includes(b.onLimitReached))
      throw new UserError('That limit policy is not known.');
    const pct = (v: number, what: string) => {
      if (!Number.isFinite(v) || v < 0 || v > 100) throw new UserError(`${what} is a percent from 0 to 100.`);
      return round1(v);
    };
    const global = b.globalMaxPercent === null ? null : pct(b.globalMaxPercent, 'The limit across all models');
    const per: Record<string, number> = {};
    for (const [k, v] of Object.entries(b.perProvider)) {
      if (!isProvider(k)) throw new UserError('That provider is not known.');
      if (v !== undefined && v !== null) per[k] = pct(v, `The limit for ${k}`);
    }
    this.db
      .prepare(
        `INSERT INTO game_budgets (game_id, window_kind, global_max_percent, per_provider_json, on_limit_reached, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(game_id) DO UPDATE SET window_kind = excluded.window_kind,
           global_max_percent = excluded.global_max_percent, per_provider_json = excluded.per_provider_json,
           on_limit_reached = excluded.on_limit_reached, updated_at = excluded.updated_at`,
      )
      .run(b.gameId, b.windowKind, global, JSON.stringify(per), b.onLimitReached, sqlTime(this.now()));
    return this.getGameBudget(b.gameId);
  }

  setGamePaused(gameId: string, paused: boolean): GameBudget {
    this.db
      .prepare(
        `INSERT INTO game_budgets (game_id, paused, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(game_id) DO UPDATE SET paused = excluded.paused, updated_at = excluded.updated_at`,
      )
      .run(gameId, paused ? 1 : 0, sqlTime(this.now()));
    return this.getGameBudget(gameId);
  }

  /** One game's share of one provider's plan in a window (null: unlimited, or no cap to measure by). */
  private gamePercent(r: TierRow, tokens: number, gameId: string): number | null {
    const preset = TIER_PRESETS[r.tier_id];
    if (preset.unlimited) return null;
    if (preset.usd)
      return r.monthly_usd_cap && r.monthly_usd_cap > 0
        ? round1(clamp((this.monthCost(r.provider, gameId) / r.monthly_usd_cap) * 100, 0, 100))
        : null;
    return r.estimated_window_tokens > 0 ? round1(clamp((tokens / r.estimated_window_tokens) * 100, 0, 100)) : null;
  }

  /**
   * What a game has used in its budget's window: per provider, and across all models (the average of
   * its share of each metered plan, so one plan at 30% and two untouched ones is 10%).
   */
  gameUsageSummary(gameId: string): GameUsageSummary {
    const budget = this.getGameBudget(gameId);
    const rows = this.db
      .prepare(
        `SELECT provider, COALESCE(SUM(weighted_tokens), 0) AS tokens, COALESCE(SUM(cost_usd), 0) AS cost, COUNT(*) AS turns
         FROM token_ledger WHERE game_id = ? AND created_at >= ? GROUP BY provider`,
      )
      .all(gameId, this.windowStart(budget.windowKind)) as unknown as {
      provider: string;
      tokens: number;
      cost: number;
      turns: number;
    }[];
    const used = new Map(rows.filter((r) => isProvider(r.provider)).map((r) => [r.provider as ProviderId, r]));
    const tiers = this.db.prepare('SELECT * FROM provider_tiers').all() as unknown as TierRow[];
    const metered: number[] = [];
    for (const t of tiers) {
      const p = this.gamePercent(t, used.get(t.provider)?.tokens ?? 0, gameId);
      if (p !== null) metered.push(p);
    }
    return {
      gameId,
      windowKind: budget.windowKind,
      globalPercent: metered.length ? round1(metered.reduce((a, b) => a + b, 0) / metered.length) : 0,
      providers: [...used.values()].map((r) => ({
        provider: r.provider as ProviderId,
        weightedTokens: r.tokens,
        costUsd: Math.round(r.cost * 10_000) / 10_000,
        percent: this.gamePercent(this.row(r.provider as ProviderId), r.tokens, gameId),
      })),
      turns: rows.reduce((a, r) => a + r.turns, 0),
    };
  }

  /**
   * May this game run a turn on this provider now. Paused: no. Over its limit (all models together,
   * or this provider): what the budget says to do, which is pause, one step less effort (a pause
   * when there is no step left), or go to a fallback.
   */
  checkGameBudget(gameId: string, provider: ProviderId, effort?: EffortLevel | null): BudgetDecision {
    const budget = this.getGameBudget(gameId);
    if (budget.paused) return { allowed: false, action: 'pause', reason: 'This project is paused.' };
    // A model on this PC costs no plan: it is never over a limit, which is what makes it a fallback.
    if (TIER_PRESETS[this.row(provider).tier_id].unlimited)
      return { allowed: true, action: 'allow', reason: 'A local model is not limited.' };
    const usage = this.gameUsageSummary(gameId);
    const own = usage.providers.find((p) => p.provider === provider)?.percent ?? 0;
    const cap = budget.perProvider[provider];
    const over =
      budget.globalMaxPercent !== null && usage.globalPercent >= budget.globalMaxPercent
        ? `it has used ${usage.globalPercent}% of your plans, and its limit is ${budget.globalMaxPercent}%`
        : cap !== undefined && own >= cap
          ? `it has used ${own}% of the ${provider} plan, and its limit there is ${cap}%`
          : null;
    if (!over) return { allowed: true, action: 'allow', reason: 'Within its budget.' };
    if (budget.onLimitReached === 'downgrade_effort') {
      const lower = lowerEffort(effort);
      if (lower)
        return {
          allowed: true,
          action: 'downgrade_effort',
          downgradedEffort: lower,
          reason: `This project is at its limit (${over}), so effort drops to ${lower}.`,
        };
      return {
        allowed: false,
        action: 'pause',
        reason: `This project is at its limit (${over}) and effort is already at its lowest.`,
      };
    }
    if (budget.onLimitReached === 'reroute_fallback')
      return {
        allowed: false,
        action: 'reroute_fallback',
        reason: `This project is at its limit (${over}), so the work goes to a fallback.`,
      };
    return { allowed: false, action: 'pause', reason: `This project is at its limit (${over}).` };
  }

  /** Live cost & prompt-cache hit-rate telemetry from token_ledger (all, per project, or per chat). */
  telemetry(opts?: { gameId?: string; chatId?: number }): {
    totalCostUsd: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    cacheHitRate: number;
    turns: number;
  } {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (opts?.gameId) {
      where.push('game_id = ?');
      params.push(opts.gameId);
    }
    if (typeof opts?.chatId === 'number') {
      where.push('chat_id = ?');
      params.push(opts.chatId);
    }
    const sql = `SELECT
        COALESCE(SUM(cost_usd), 0) AS cost,
        COALESCE(SUM(input_tokens), 0) AS input_t,
        COALESCE(SUM(output_tokens), 0) AS output_t,
        COALESCE(SUM(cache_read_tokens), 0) AS cache_r,
        COALESCE(SUM(cache_write_tokens), 0) AS cache_w,
        COUNT(*) AS turns
      FROM token_ledger ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    const row = this.db.prepare(sql).get(...params) as unknown as {
      cost: number;
      input_t: number;
      output_t: number;
      cache_r: number;
      cache_w: number;
      turns: number;
    };
    const denom = row.input_t + row.cache_r + row.cache_w;
    const hitRate = denom > 0 ? Math.round((row.cache_r / denom) * 1000) / 10 : 0;
    return {
      totalCostUsd: Math.round(row.cost * 10_000) / 10_000,
      inputTokens: row.input_t,
      outputTokens: row.output_t,
      cacheReadTokens: row.cache_r,
      cacheWriteTokens: row.cache_w,
      cacheHitRate: hitRate,
      turns: row.turns,
    };
  }
}

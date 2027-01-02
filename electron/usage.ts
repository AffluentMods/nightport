// One usage counter for every model (Phase 11.4): today, the last 7 days and this month, from the
// usage rows every turn writes, and Claude's plan windows as Claude Code reports them (D6).
import type { DatabaseSync } from 'node:sqlite';
import type {
  AccountUsage,
  PlanUsage,
  PlanWindow,
  UsageInsights,
  UsagePeriod,
  UsageReport,
  UsageRow,
  UsageTotals,
} from './shared/types';

/** SQLite's own format for datetime('now'): UTC, "YYYY-MM-DD HH:MM:SS". */
export const sqlTime = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');

/** When each period starts. The month is counted from the 1st in UTC, as the Tier 2 budget is. */
export function periodStarts(now: Date): Record<UsagePeriod['key'], Date> {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return {
    today,
    week: new Date(now.getTime() - 7 * 24 * 3600_000),
    month: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
  };
}

const zero = (): UsageTotals => ({ messages: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, spentUsd: 0 });

/**
 * What every model used, per period. `costUsd` is what the provider reported (for Claude Code, the
 * API price of its tokens, which my plan covers); `spentUsd` is money actually charged: only the rows
 * the Anthropic API reported exactly (Tier 2 and the router on a key), and my own versions on a key from Anthropic,
 * where a reply I stopped is estimated. What the Brain is asked and
 * distils runs on that API too, outside any chat, and counts there.
 */
export function usageReport(db: DatabaseSync, now = new Date(), only?: UsagePeriod['key']): Omit<UsageReport, 'tier2'> {
  const starts = periodStarts(now);
  const keys = only ? [only] : (Object.keys(starts) as UsagePeriod['key'][]);
  const periods = keys.map((key) => {
    const rows = db
      .prepare(
        `SELECT provider, COUNT(*) AS n, SUM(input_tokens) AS i, SUM(output_tokens) AS o, SUM(cost_usd) AS c,
                SUM(CASE WHEN exact = 1 OR provider = 'api' THEN cost_usd ELSE 0 END) AS s, MIN(exact) AS allExact
         FROM (SELECT provider, input_tokens, output_tokens, cost_usd, exact FROM usage_events WHERE created_at >= ?1
               UNION ALL
               SELECT 'claude-api', input_tokens, output_tokens, cost_usd, 1 FROM assistant_usage WHERE created_at >= ?1)
         GROUP BY +provider ORDER BY SUM(input_tokens + output_tokens) DESC`,
      )
      .all(sqlTime(starts[key])) as {
      provider: string;
      n: number;
      i: number;
      o: number;
      c: number;
      s: number;
      allExact: number;
    }[];
    const out: UsageRow[] = rows.map((r) => ({
      provider: r.provider as UsageRow['provider'],
      messages: r.n,
      inputTokens: r.i,
      outputTokens: r.o,
      costUsd: r.c,
      spentUsd: r.s,
      exact: r.allExact === 1,
    }));
    // Apart, and only for the page: the quick total for the title bar is asked for after every turn.
    if (!only) {
      const cached = new Map(
        (
          db
            .prepare(
              `SELECT provider, SUM(cache_read_tokens) AS k FROM usage_events WHERE created_at >= ? GROUP BY provider`,
            )
            .all(sqlTime(starts[key])) as { provider: string; k: number }[]
        ).map((r) => [r.provider, r.k]),
      );
      for (const r of out) r.cachedTokens = cached.get(r.provider) ?? 0;
    }
    const total = out.reduce((t, r) => {
      t.messages += r.messages;
      t.inputTokens += r.inputTokens;
      if (r.cachedTokens !== undefined) t.cachedTokens = (t.cachedTokens ?? 0) + r.cachedTokens;
      t.outputTokens += r.outputTokens;
      t.costUsd += r.costUsd;
      t.spentUsd += r.spentUsd;
      return t;
    }, zero());
    return { key, since: starts[key].getTime(), rows: out, total };
  });
  return { periods };
}

/** Today's totals alone, for the title bar, which asks after every turn. */
export const usageToday = (db: DatabaseSync, now = new Date()): UsageTotals =>
  usageReport(db, now, 'today').periods[0]!.total;

type Window = { utilization: number | null; resets_at: string | null } | null | undefined;

/** Turns Claude Code's experimental usage answer into windows, fullest first. Tolerates a changed shape. */
export function planFromSdk(r: unknown, now = Date.now()): PlanUsage {
  const none = (note: string): PlanUsage => ({ available: false, plan: null, windows: [], note, checkedAt: now });
  if (!r || typeof r !== 'object') return none("Claude Code didn't report your plan's limits.");
  const o = r as {
    subscription_type?: unknown;
    rate_limits_available?: unknown;
    rate_limits?: Record<string, unknown> | null;
  };
  const plan = typeof o.subscription_type === 'string' ? o.subscription_type : null;
  if (o.rate_limits_available === false || !o.rate_limits)
    return {
      ...none(
        plan
          ? "Claude Code didn't report your plan's limits this time."
          : 'Plan limits apply only to a Claude plan sign-in.',
      ),
      plan,
    };
  const limits = o.rate_limits;
  const windows: PlanWindow[] = [];
  const add = (id: string, label: string, w: Window) => {
    if (!w || typeof w.utilization !== 'number') return;
    windows.push({
      id,
      label,
      usedPercent: Math.max(0, Math.min(100, w.utilization)),
      resetsAt: typeof w.resets_at === 'string' ? w.resets_at : null,
    });
  };
  add('five_hour', '5-hour window', limits.five_hour as Window);
  add('seven_day', 'Weekly, all models', limits.seven_day as Window);
  add('seven_day_opus', 'Weekly, Opus', limits.seven_day_opus as Window);
  add('seven_day_sonnet', 'Weekly, Sonnet', limits.seven_day_sonnet as Window);
  if (Array.isArray(limits.model_scoped))
    for (const m of limits.model_scoped as {
      display_name?: unknown;
      utilization: number | null;
      resets_at: string | null;
    }[])
      if (typeof m.display_name === 'string') add(`model_${m.display_name}`, `Weekly, ${m.display_name}`, m);
  return {
    available: windows.length > 0,
    plan,
    windows,
    note: windows.length ? null : 'No limits were reported.',
    checkedAt: now,
  };
}

/** The window closest to its limit, for the status bar. */
export const fullestWindow = (p: PlanUsage | null): PlanWindow | null =>
  p?.windows.reduce<PlanWindow | null>((a, w) => (!a || w.usedPercent > a.usedPercent ? w : a), null) ?? null;

const BEHAVIOR_WORDS: Record<string, string> = {
  cache_miss: 'Requests that missed the cache',
  long_context: 'Long conversations',
  subagent_heavy: 'Heavy subagent use',
  high_parallel: 'Many sessions at once',
  cron: 'Scheduled runs',
  max_effort: 'Maximum effort',
  workflow: 'Workflows',
  always_on_context: 'Context loaded every time (instructions, tools)',
  large_tool_results: 'Large tool results',
};

/** One window of Claude Code's "what's contributing" scan, in Nightport's words and shape. */
function insightsFrom(w: unknown): UsageInsights | null {
  if (!w || typeof w !== 'object') return null;
  const o = w as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const list = (v: unknown) =>
    Array.isArray(v) ? (v as Record<string, unknown>[]).filter((x) => x && typeof x === 'object') : [];
  const recs = list(o.recommendations)
    .filter((r) => typeof r.title === 'string')
    .map((r) => ({
      title: r.title as string,
      detail: typeof r.detail === 'string' ? r.detail : null,
      pct: num(r.pct),
    }));
  const items = recs.length
    ? recs
    : list(o.behaviors)
        .filter((b) => typeof b.key === 'string' && num(b.pct) > 0)
        .map((b) => ({ title: BEHAVIOR_WORDS[b.key as string] ?? (b.key as string), detail: null, pct: num(b.pct) }));
  const kinds = [
    ['agents', 'Agent'],
    ['skills', 'Skill'],
    ['plugins', 'Plugin'],
    ['mcp_servers', 'MCP server'],
  ] as const;
  const sources = kinds.flatMap(([field, kind]) =>
    list(o[field])
      .filter((x) => typeof x.name === 'string')
      .map((x) => ({ kind, name: x.name as string, pct: num(x.pct) })),
  );
  items.sort((a, b) => b.pct - a.pct);
  sources.sort((a, b) => b.pct - a.pct);
  return { requests: num(o.request_count), sessions: num(o.session_count), items, sources };
}

/** Account & Usage from Claude Code's answers: its usage call and its account info. */
export function accountUsageFrom(usage: unknown, info: unknown, now = Date.now()): AccountUsage {
  const i = info && typeof info === 'object' ? (info as Record<string, unknown>) : null;
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const b = usage && typeof usage === 'object' ? (usage as { behaviors?: unknown }).behaviors : null;
  const day = b && typeof b === 'object' ? insightsFrom((b as Record<string, unknown>).day) : null;
  const week = b && typeof b === 'object' ? insightsFrom((b as Record<string, unknown>).week) : null;
  return {
    account: i
      ? {
          email: str(i.email),
          organization: str(i.organization),
          plan: str(i.subscriptionType),
          auth: str(i.apiKeySource)
            ? 'API key'
            : str(i.tokenSource) || str(i.subscriptionType)
              ? 'Claude plan sign-in'
              : null,
        }
      : null,
    plan: planFromSdk(usage, now),
    insights: day || week ? { day, week } : null,
  };
}

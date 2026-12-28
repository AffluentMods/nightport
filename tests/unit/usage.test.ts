import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import { accountUsageFrom, fullestWindow, periodStarts, planFromSdk, sqlTime, usageReport } from '../../electron/usage';
import { activityWords, checkedWords, contextLevel, formatDuration, resetWords } from '../../src/words';

// Phase 11.4: one usage counter for every model, and Claude's plan windows.

let db: DatabaseSync;
let history: History;
let chatA: number;
let chatB: number;
const now = new Date(2026, 10, 18, 15, 0, 0);

beforeEach(() => {
  db = openDatabase(':memory:');
  const store = new Store(db);
  history = new History(db);
  const p = store.addProject('C:\\code\\demo', 'demo').id;
  chatA = store.createChat(p, 'A', 'claude').id;
  chatB = store.createChat(p, 'B', 'claude-api').id;
});
afterEach(() => db.close());

/** A usage row, dated `hoursAgo` before now. */
function row(chatId: number, provider: string, hoursAgo: number, i: number, o: number, cost: number, exact = false) {
  history.addUsage({
    chatId,
    provider: provider as 'claude',
    inputTokens: i,
    outputTokens: o,
    costUsd: cost,
    exact,
  });
  db.prepare('UPDATE usage_events SET created_at = ? WHERE id = (SELECT MAX(id) FROM usage_events)').run(
    sqlTime(new Date(now.getTime() - hoursAgo * 3600_000)),
  );
}

describe('the usage report', () => {
  it('adds up every chat per model for today, the last 7 days and this month', () => {
    row(chatA, 'claude', 1, 1000, 200, 0.5);
    row(chatA, 'claude', 2, 3000, 100, 0.25);
    row(chatB, 'claude-api', 1, 500, 50, 0.01, true);
    row(chatB, 'router', 1, 80, 5, 0.0001, true);
    row(chatA, 'ollama', 3 * 24, 700, 70, 0); // three days ago
    row(chatA, 'claude', 40 * 24, 9, 9, 9); // last month
    const r = usageReport(db, now);
    const p = Object.fromEntries(r.periods.map((x) => [x.key, x]));

    expect(p.today!.rows.map((x) => [x.provider, x.messages, x.inputTokens, x.outputTokens])).toEqual([
      ['claude', 2, 4000, 300],
      ['claude-api', 1, 500, 50],
      ['router', 1, 80, 5],
    ]);
    expect(p.today!.total).toMatchObject({ messages: 4, inputTokens: 4580, outputTokens: 355 });
    // Claude Code's cost is the API price of its tokens; only the API's exact rows are money spent.
    expect(p.today!.total.costUsd).toBeCloseTo(0.7601);
    expect(p.today!.total.spentUsd).toBeCloseTo(0.0101);
    expect(p.today!.rows.find((x) => x.provider === 'claude-api')!.exact).toBe(true);
    expect(p.today!.rows.find((x) => x.provider === 'claude')!.exact).toBe(false);

    expect(p.week!.total.messages).toBe(5);
    expect(p.week!.rows.find((x) => x.provider === 'ollama')).toMatchObject({ inputTokens: 700, costUsd: 0 });
    // The month counts from the 1st (UTC), so the 40-day-old row is out.
    expect(p.month!.total.messages).toBe(5);
  });

  it("counts what the Brain spent with the API's chats, once", () => {
    const brain = db.prepare(
      'INSERT INTO assistant_usage (model, input_tokens, output_tokens, cost_usd, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    const ago = (hours: number) => sqlTime(new Date(now.getTime() - hours * 3600_000));
    brain.run('x', 100, 10, 1, ago(1));
    brain.run('x', 200, 20, 2, ago(3 * 24));
    const alone = Object.fromEntries(usageReport(db, now).periods.map((x) => [x.key, x]));
    expect(alone.today!.rows).toEqual([
      {
        provider: 'claude-api',
        messages: 1,
        inputTokens: 100,
        outputTokens: 10,
        costUsd: 1,
        spentUsd: 1,
        exact: true,
        cachedTokens: 0,
      },
    ]);
    expect(alone.month!.total).toMatchObject({ messages: 2, inputTokens: 300, spentUsd: 3 });
    row(chatB, 'claude-api', 1, 500, 50, 4, true);
    const today = usageReport(db, now).periods.find((x) => x.key === 'today')!;
    expect(today.rows).toHaveLength(1);
    expect(today.rows[0]).toMatchObject({ messages: 2, inputTokens: 600, spentUsd: 5 });
  });

  it("the totals equal the sum over every chat's own usage", () => {
    row(chatA, 'claude', 1, 1234, 56, 0.1);
    row(chatB, 'claude-api', 1, 789, 10, 0.02, true);
    const month = usageReport(db, now).periods.find((x) => x.key === 'month')!.total;
    const a = history.usage(chatA);
    const b = history.usage(chatB);
    expect(month.inputTokens).toBe(a.inputTokens + b.inputTokens);
    expect(month.outputTokens).toBe(a.outputTokens + b.outputTokens);
    expect(month.costUsd).toBeCloseTo(a.costUsd + b.costUsd);
  });

  it('starts today at local midnight and the month on the 1st in UTC', () => {
    const s = periodStarts(now);
    expect(s.today.getHours()).toBe(0);
    expect(s.today.getDate()).toBe(18);
    expect(s.month.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(now.getTime() - s.week.getTime()).toBe(7 * 24 * 3600_000);
  });
});

describe("Claude's plan windows", () => {
  it('reads the windows Claude Code reports, with their reset times', () => {
    const p = planFromSdk(
      {
        subscription_type: 'max',
        rate_limits_available: true,
        rate_limits: {
          five_hour: { utilization: 34.2, resets_at: '2026-11-18T23:00:00Z' },
          seven_day: { utilization: 12, resets_at: '2026-11-22T00:00:00Z' },
          seven_day_opus: null,
          seven_day_sonnet: { utilization: null, resets_at: null },
          model_scoped: [{ display_name: 'Fable', utilization: 140, resets_at: null }],
        },
      },
      5,
    );
    expect(p).toEqual({
      available: true,
      plan: 'max',
      note: null,
      checkedAt: 5,
      windows: [
        { id: 'five_hour', label: '5-hour window', usedPercent: 34.2, resetsAt: '2026-11-18T23:00:00Z' },
        { id: 'seven_day', label: 'Weekly, all models', usedPercent: 12, resetsAt: '2026-11-22T00:00:00Z' },
        { id: 'model_Fable', label: 'Weekly, Fable', usedPercent: 100, resetsAt: null },
      ],
    });
    expect(fullestWindow(p)!.id).toBe('model_Fable');
  });

  it('says "not available" in words for an API key, a changed shape or nothing at all', () => {
    expect(planFromSdk({ subscription_type: null, rate_limits_available: false, rate_limits: null })).toMatchObject({
      available: false,
      note: 'Plan limits apply only to a Claude plan sign-in.',
    });
    expect(planFromSdk(undefined).available).toBe(false);
    expect(planFromSdk({ rate_limits_available: true, rate_limits: { five_hour: 'soon' } })).toMatchObject({
      available: false,
      note: 'No limits were reported.',
    });
    expect(fullestWindow(null)).toBeNull();
  });
});

describe('the words and colors around usage', () => {
  it('the context ring turns amber at 80% and red at 95%', () => {
    expect([0, 79.9, 80, 94.9, 95, 100].map(contextLevel)).toEqual(['ok', 'ok', 'warn', 'warn', 'danger', 'danger']);
  });

  it('says times in words', () => {
    const t = new Date(2026, 10, 18, 15, 0, 0).getTime();
    expect(checkedWords(t - 20_000, t)).toBe('just now');
    expect(checkedWords(t - 60_000, t)).toBe('1 minute ago');
    expect(checkedWords(t - 5 * 60_000, t)).toBe('5 minutes ago');
    expect(resetWords(new Date(2026, 10, 18, 21, 0).toISOString(), t)).toMatch(/^resets at 9:00/);
    expect(resetWords(new Date(2026, 10, 19, 9, 30).toISOString(), t)).toMatch(/^resets tomorrow at 9:30/);
    expect(resetWords(new Date(2026, 10, 22, 9, 30).toISOString(), t)).toMatch(/^resets Sunday at 9:30/);
    expect(resetWords(null, t)).toBe('');
    expect([0, 1000, 59_000, 60_000, 125_000, 3600_000, 3_900_000].map(formatDuration)).toEqual([
      '0 seconds',
      '1 second',
      '59 seconds',
      '1 minute',
      '2 minutes',
      '1 hour',
      '1 hour 5 minutes',
    ]);
    expect(activityWords({ kind: 'tool', tool: 'Bash' })).toBe('Running a command');
    expect(activityWords({ kind: 'tool', tool: 'mcp__github__list_issues' })).toBe('Using list_issues');
    expect(activityWords({ kind: 'tool', tool: 'mcp__brave_search__web_search' })).toBe('Using web_search');
    expect(activityWords({ kind: 'waiting', tool: 'Edit' })).toBe('Waiting for your OK to use Edit');
  });
});

describe('Account & Usage', () => {
  it("reads who's signed in, the plan's windows, and what's using them", () => {
    const r = accountUsageFrom(
      {
        subscription_type: 'team',
        rate_limits_available: true,
        rate_limits: { five_hour: { utilization: 92, resets_at: '2026-11-25T19:00:00Z' } },
        behaviors: {
          day: {
            request_count: 40,
            session_count: 3,
            behaviors: [{ key: 'long_context', pct: 50, count: 3 }],
            agents: [{ name: 'general-purpose', pct: 10 }],
            skills: [],
            plugins: [],
            mcp_servers: [],
          },
          week: {
            request_count: 200,
            session_count: 15,
            behaviors: [],
            recommendations: [
              { key: 'cache_miss', pct: 93, title: 'Start fresh when you switch tasks', detail: 'run /clear' },
            ],
            agents: [],
            skills: [],
            plugins: [],
            mcp_servers: [],
          },
        },
      },
      {
        email: 'someone@example.test',
        organization: 'Example Org',
        subscriptionType: 'team',
        tokenSource: 'claude.ai',
      },
    );
    expect(r.account).toEqual({
      email: 'someone@example.test',
      organization: 'Example Org',
      plan: 'team',
      auth: 'Claude plan sign-in',
    });
    expect(r.plan.windows[0]).toMatchObject({ id: 'five_hour', usedPercent: 92 });
    // Without recommendations, the behaviors themselves, in words.
    expect(r.insights!.day!.items).toEqual([{ title: 'Long conversations', detail: null, pct: 50 }]);
    expect(r.insights!.day!.sources).toEqual([{ kind: 'Agent', name: 'general-purpose', pct: 10 }]);
    expect(r.insights!.week).toMatchObject({
      requests: 200,
      sessions: 15,
      items: [{ title: 'Start fresh when you switch tasks', detail: 'run /clear', pct: 93 }],
    });
  });

  it('an API key sign-in has no plan windows and no scan', () => {
    expect(
      accountUsageFrom(
        { subscription_type: null, rate_limits_available: false, rate_limits: null, behaviors: null },
        { apiKeySource: 'ANTHROPIC_API_KEY' },
      ),
    ).toMatchObject({ account: { auth: 'API key' }, insights: null, plan: { available: false } });
  });
});

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({
  tiers: vi.fn(),
  state: vi.fn(),
  settings: vi.fn(),
  connections: vi.fn(),
  status: vi.fn(),
  onEvent: vi.fn(),
}));
vi.mock('../../src/api', () => ({
  api: {
    budgets: { tiers: calls.tiers },
    orchestrator: { state: calls.state },
    settings: { get: calls.settings },
    connections: { list: calls.connections },
    providers: { status: calls.status },
    chats: { onEvent: calls.onEvent },
  },
  unwrap: async (p: Promise<{ data: unknown }>) => (await p).data,
}));

import type { ProviderStatus, ProviderTierView, SubOrchestrator } from '../../electron/shared/types';
import {
  describeProjectLimit,
  onTurnsEnded,
  projectHasLimit,
  readLimits,
  validateLimitDraft,
  visiblePlans,
} from '../../src/components/OrchestratorPane';

function makePlan(provider: ProviderTierView['provider'], overrides?: Partial<ProviderTierView>): ProviderTierView {
  return {
    provider,
    tierId:
      provider === 'ollama' ? 'ollama_local' : provider === 'api' || provider === 'claude-api' ? 'api_usd' : 'tier_20',
    monthlyUsdCap: null,
    probeDeltaTokens: 5_000_000,
    estimatedWindowTokens: 50_000_000,
    projectedPercent: provider === 'ollama' ? null : 18,
    calibrated: true,
    lastProbedPercent: 18,
    lastProbedAt: '2026-12-10 10:00:00',
    tokensSinceProbe: 0,
    tokensUntilProbe: 5_000_000,
    ...overrides,
  };
}

function makeProject(overrides?: Partial<SubOrchestrator['budget']>): Pick<SubOrchestrator, 'budget'> {
  return {
    budget: {
      gameId: '1',
      windowKind: 'weekly',
      globalMaxPercent: null,
      perProvider: {},
      onLimitReached: 'pause',
      paused: false,
      updatedAt: null,
      ...overrides,
    },
  };
}

describe('what a finished turn costs the page', () => {
  afterEach(() => vi.useRealTimers());

  it('asks the AI programs who is signed in only when told to; the rest is read each time', async () => {
    const statuses: ProviderStatus[] = [{ id: 'codex', ok: false, detail: 'Signed out', signIn: 'chatgpt' }];
    calls.tiers.mockResolvedValue({ ok: true, data: [makePlan('codex')] });
    calls.state.mockResolvedValue({ ok: true, data: { connected: ['codex'], games: [] } });
    calls.settings.mockResolvedValue({ ok: true, data: { apiKeys: { tier2: true } } });
    calls.connections.mockResolvedValue({ ok: true, data: [{ hasKey: true, kind: 'openai' }] });
    calls.status.mockResolvedValue({ ok: true, data: statuses });

    const turn = await readLimits(false);
    expect(calls.status).not.toHaveBeenCalled();
    expect(turn).toMatchObject({ hasClaudeApiKey: true, hasApiKeyConnection: true, statuses: null });
    expect(turn.plans).toHaveLength(1);

    expect((await readLimits(true)).statuses).toEqual(statuses);
    expect(calls.status).toHaveBeenCalledTimes(1);

    // What didn't answer says nothing, so the page keeps what it had.
    calls.settings.mockRejectedValue(new Error('no'));
    calls.connections.mockResolvedValue({ ok: false, error: 'no' });
    calls.status.mockRejectedValue(new Error('no'));
    expect(await readLimits(true)).toMatchObject({ hasClaudeApiKey: null, hasApiKeyConnection: null, statuses: null });
  });

  it('reloads once for turns that end together, and not at all for turns that start or after it is stopped', () => {
    vi.useFakeTimers();
    let tell: (e: { event: { kind: string; busy?: boolean } }) => void = () => undefined;
    const off = vi.fn();
    calls.onEvent.mockImplementation((listener: typeof tell) => {
      tell = listener;
      return off;
    });
    const reload = vi.fn();
    const stop = onTurnsEnded(reload);
    tell({ event: { kind: 'busy', busy: true } });
    tell({ event: { kind: 'draft' } });
    vi.advanceTimersByTime(5000);
    expect(reload).not.toHaveBeenCalled();
    for (let i = 0; i < 10; i++) tell({ event: { kind: 'busy', busy: false } });
    vi.advanceTimersByTime(5000);
    expect(reload).toHaveBeenCalledTimes(1);
    tell({ event: { kind: 'busy', busy: false } });
    stop();
    vi.advanceTimersByTime(5000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(off).toHaveBeenCalledTimes(1);
  });
});

describe('UsageLimitsPane pure helpers', () => {
  it('shows only connected plans and hides API key rows unless a key is set', () => {
    const all: ProviderTierView[] = [
      makePlan('claude'),
      makePlan('codex'),
      makePlan('gemini'),
      makePlan('ollama'),
      makePlan('claude-api'),
      makePlan('api'),
    ];
    const statuses: ProviderStatus[] = [
      { id: 'claude', ok: true, detail: 'Signed in', signIn: 'claude.ai' },
      { id: 'codex', ok: true, detail: 'Signed in', signIn: 'chatgpt' },
      { id: 'gemini', ok: false, detail: 'Not installed', signIn: '' },
      { id: 'ollama', ok: true, detail: 'Unused', signIn: '', unused: true },
    ];

    const shown = visiblePlans(all, {
      connected: ['claude', 'codex', 'gemini', 'ollama', 'claude-api', 'api'],
      statuses,
      hasClaudeApiKey: false,
      hasApiKeyConnection: false,
    });
    expect(shown.map((p) => p.provider)).toEqual(['claude', 'codex']);

    const withKeys = visiblePlans(all, {
      connected: ['claude', 'claude-api', 'api'],
      statuses,
      hasClaudeApiKey: true,
      hasApiKeyConnection: true,
    });
    expect(withKeys.map((p) => p.provider)).toEqual(['claude', 'claude-api', 'api']);
  });

  it('formats project limits in plain language', () => {
    expect(projectHasLimit(makeProject())).toBe(false);
    expect(describeProjectLimit(makeProject())).toBe('No limit');

    const capped = makeProject({ globalMaxPercent: 40, windowKind: 'weekly', onLimitReached: 'pause' });
    expect(projectHasLimit(capped)).toBe(true);
    expect(describeProjectLimit(capped)).toBe('Stops at 40% of all plans, counted over 7 days');

    const lower = makeProject({
      globalMaxPercent: 65,
      perProvider: { claude: 30 },
      windowKind: 'five_hour',
      onLimitReached: 'downgrade_effort',
    });
    expect(describeProjectLimit(lower)).toBe('Lowers effort at 65% of all plans, 30% of Claude, counted over 5 hours');

    const perOnly = makeProject({
      globalMaxPercent: null,
      perProvider: { codex: 25 },
      windowKind: 'monthly',
      onLimitReached: 'pause',
    });
    expect(projectHasLimit(perOnly)).toBe(true);
    expect(describeProjectLimit(perOnly)).toBe('Stops at 25% of Codex, counted over this month');
  });

  it('validates dialog inputs inline with plain error messages', () => {
    const ok = validateLimitDraft(
      {
        globalPercent: '40',
        windowKind: 'weekly',
        onLimitReached: 'pause',
        perProvider: { claude: '25', codex: '' },
        paused: false,
      },
      ['claude', 'codex'],
    );
    expect(ok).toEqual({
      ok: true,
      value: {
        globalMaxPercent: 40,
        windowKind: 'weekly',
        onLimitReached: 'pause',
        perProvider: { claude: 25 },
        paused: false,
      },
    });

    const tooHigh = validateLimitDraft(
      {
        globalPercent: '150',
        windowKind: 'weekly',
        onLimitReached: 'pause',
        perProvider: {},
        paused: false,
      },
      ['claude'],
    );
    expect(tooHigh.ok).toBe(false);
    if (!tooHigh.ok) expect(tooHigh.error).toMatch(/between 1 and 100/);

    const badPer = validateLimitDraft(
      {
        globalPercent: '',
        windowKind: 'weekly',
        onLimitReached: 'pause',
        perProvider: { claude: '0' },
        paused: false,
      },
      ['claude'],
    );
    expect(badPer.ok).toBe(false);
    if (!badPer.ok) expect(badPer.error).toContain('Claude');
  });

  it('limits.css uses only defined styles.css tokens with no hard-coded colors or sub-12px text', () => {
    const stylesCss = readFileSync(path.resolve(__dirname, '../../src/styles.css'), 'utf8');
    const limitsCss = readFileSync(path.resolve(__dirname, '../../src/components/limits.css'), 'utf8');

    const definedTokens = new Set<string>();
    for (const m of stylesCss.matchAll(/(--[a-z0-9-]+)\s*:/gi)) {
      definedTokens.add(m[1]!);
    }

    const usedTokens = [...limitsCss.matchAll(/var\((--[a-z0-9-]+)\)/gi)].map((m) => m[1]!);
    expect(usedTokens.length).toBeGreaterThan(8);
    for (const token of usedTokens) {
      expect(definedTokens.has(token), `Undefined CSS variable in limits.css: ${token}`).toBe(true);
    }

    expect(limitsCss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(limitsCss).not.toMatch(/\b(?:rgb|rgba|hsl|oklch)\(/i);
    expect(limitsCss).not.toMatch(/text-transform\s*:\s*uppercase/i);
    for (const m of limitsCss.matchAll(/font-size\s*:\s*(\d+(?:\.\d+)?)px/gi)) {
      expect(Number(m[1])).toBeGreaterThanOrEqual(12);
    }
  });
});

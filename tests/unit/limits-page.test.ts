// The page with a limit for each project as it runs: what is read when, and that the plans on it are those of Plans and
// usage.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('react', async (real) => ({ ...(await real<object>()), ...(await import('../fakes/page-hooks')).hooks }));
const calls = vi.hoisted(() => ({
  state: vi.fn(),
  recheck: vi.fn(),
  check: vi.fn(),
  tell: (_e: { event: { kind: string; busy: boolean } }): void => undefined,
}));
const claude = { key: 'claude', provider: 'claude', id: null, name: 'Claude' };
const codex = { key: 'codex', provider: 'codex', id: null, name: 'ChatGPT' };
const gemini = { key: 'gemini', provider: 'gemini', id: null, name: 'Gemini' };
const plans = { claude: { available: true }, codex: null, gemini: null };
vi.mock('../../src/settings/plans', async (real) => ({
  ...(await real<object>()),
  usePlans: () => ({ accounts: [claude, codex, gemini], plans, checking: false, check: calls.check }),
}));
vi.mock('../../src/api', () => {
  const ok = (data: unknown) => Promise.resolve({ ok: true, data });
  return {
    api: {
      usage: { report: () => ok({ periods: [{ key: 'month', rows: [{ provider: 'codex' }] }] }) },
      budgets: { recheck: calls.recheck },
      orchestrator: { state: calls.state },
      chats: {
        onEvent: (listener: typeof calls.tell) => {
          calls.tell = listener;
          return () => undefined;
        },
      },
    },
    unwrap: async (p: Promise<{ data: unknown }>) => (await p).data,
  };
});
vi.mock('../../src/recording', () => ({ useRedactor: () => ({ name: (n: string) => n }) }));
vi.mock('../../src/components/loadingPhase', () => ({ useLoadingPhase: (l: boolean) => (l ? 'loader' : 'ready') }));

import { UsageLimitsPane } from '../../src/components/OrchestratorPane';
import { draw } from '../fakes/page-hooks';

const state = (used: number) => ({
  ok: true,
  data: {
    connected: [],
    games: [
      {
        gameId: '7',
        gameName: 'Harbor Notes',
        status: 'idle',
        usage: { globalPercent: used },
        budget: {
          windowKind: 'weekly',
          globalMaxPercent: null,
          perProvider: {},
          onLimitReached: 'pause',
          paused: false,
        },
      },
    ],
  },
});
const onBack = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  onBack.mockReset();
  calls.check.mockReset();
  calls.recheck.mockReset().mockResolvedValue({ ok: true, data: [] });
  calls.state.mockReset().mockResolvedValue(state(3));
});
afterEach(() => vi.useRealTimers());

const open = async () => {
  const page = draw(UsageLimitsPane, { onBack, onError: (m: string) => expect.fail(m) } as Parameters<
    typeof UsageLimitsPane
  >[0]);
  await page.settle();
  return {
    ...page,
    turnsEnd: async (turns: number) => {
      for (let i = 0; i < turns; i++) calls.tell({ event: { kind: 'busy', busy: false } });
      await vi.advanceTimersByTimeAsync(1000);
      await page.settle();
    },
  };
};

it('has the plans of Plans and usage, and the way back there', async () => {
  const page = await open();
  // The ones that say how much is left, and the ones that answered this month: the same rule as on that page.
  expect(page.find((e) => 'accounts' in e)).toMatchObject({ accounts: [claude, codex], plans });
  (page.find('limits-back') as unknown as { onClick(): void }).onClick();
  expect(onBack).toHaveBeenCalledTimes(1);
});

it('reads the shares again after turns, once for several that end together', async () => {
  const page = await open();
  expect(calls.state).toHaveBeenCalledTimes(1);
  await page.turnsEnd(10);
  await page.turnsEnd(1);
  expect(calls.state).toHaveBeenCalledTimes(3);
  // No AI is asked about its plan for that.
  expect(calls.check).not.toHaveBeenCalled();
});

it('looks again when Settings closes over it, and when asked to', async () => {
  const page = await open();
  page.props({ settingsOpen: true });
  await page.settle();
  expect(calls.check).not.toHaveBeenCalled();
  page.props({ settingsOpen: false });
  await page.settle();
  expect(calls.check).toHaveBeenCalledWith(false);

  const group = page.find((e) => e.testId === 'limits-plans-group') as {
    actions: { props: { onClick(): void } };
  } | null;
  group!.actions.props.onClick();
  await page.settle();
  expect(calls.check).toHaveBeenLastCalledWith(true);
  expect(calls.recheck).toHaveBeenCalledTimes(1);
});

it('waits for the first reading even when a turn ends meanwhile', async () => {
  let answer: (v: unknown) => void = () => undefined;
  calls.state.mockReturnValueOnce(new Promise((done) => (answer = done)));
  const page = await open();
  await page.turnsEnd(1);
  expect(page.find('usage-limits-loading')).not.toBeNull();
  answer(state(3));
  await page.settle();
  expect(page.find('usage-limits-loading')).toBeNull();
  expect(page.find('limit-project-7')).not.toBeNull();
});

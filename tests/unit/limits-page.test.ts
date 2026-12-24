// The Usage limits page as it runs: a finished turn reads the numbers again, never who is signed in.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('react', async (real) => ({ ...(await real<object>()), ...(await import('../fakes/page-hooks')).hooks }));
const calls = vi.hoisted(() => ({
  tiers: vi.fn(),
  status: vi.fn(),
  recheck: vi.fn(),
  tell: (_e: { event: { kind: string; busy: boolean } }): void => undefined,
}));
vi.mock('../../src/api', () => {
  const ok = (data: unknown) => Promise.resolve({ ok: true, data });
  return {
    api: {
      usage: { plan: () => ok({ plan: null }) },
      budgets: { tiers: calls.tiers, recheck: calls.recheck },
      orchestrator: { state: () => ok({ connected: ['codex'], games: [] }) },
      settings: { get: () => ok({ apiKeys: {} }) },
      connections: { list: () => ok([]) },
      providers: { status: calls.status },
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

const signedIn = (ok: boolean) => ({ ok: true, data: [{ id: 'codex', ok, detail: '', signIn: '' }] });
beforeEach(() => {
  vi.useFakeTimers();
  const plans = { ok: true, data: [{ provider: 'codex', tierId: 'tier_20', calibrated: true }] };
  calls.tiers.mockReset().mockResolvedValue(plans);
  calls.recheck.mockReset().mockResolvedValue(plans);
  calls.status.mockReset().mockResolvedValue(signedIn(false));
});
afterEach(() => vi.useRealTimers());

const open = async () => {
  const page = draw(UsageLimitsPane, { onError: (m) => expect.fail(m) } as Parameters<typeof UsageLimitsPane>[0]);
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

it('reads who is signed in when it opens, when asked to check again and when Settings closes over it', async () => {
  const page = await open();
  expect(calls.status).toHaveBeenCalledTimes(1);
  expect(page.find('limits-no-plans')).not.toBeNull();

  await page.turnsEnd(10);
  await page.turnsEnd(1);
  expect(calls.tiers).toHaveBeenCalledTimes(3);
  expect(calls.status).toHaveBeenCalledTimes(1);
  // What it read about sign-ins still holds.
  expect(page.find('limits-no-plans')).not.toBeNull();

  // Signed in from Settings, which opened over the page.
  page.props({ settingsOpen: true });
  await page.settle();
  expect(calls.status).toHaveBeenCalledTimes(1);
  calls.status.mockResolvedValue(signedIn(true));
  page.props({ settingsOpen: false });
  await page.settle();
  expect(calls.status).toHaveBeenCalledTimes(2);
  expect(page.find('limits-no-plans')).toBeNull();

  const plans = page.find((e) => e.testId === 'limits-plans-group') as {
    actions: { props: { onClick(): void } };
  } | null;
  plans!.actions.props.onClick();
  await page.settle();
  expect(calls.recheck).toHaveBeenCalledTimes(1);
  expect(calls.status).toHaveBeenCalledTimes(3);
});

it('shows the newest numbers, however long the sign-ins took', async () => {
  const plan = (dollarCap: number) => ({
    ok: true,
    data: [{ provider: 'codex', tierId: 'tier_20', calibrated: true, dollarCap }],
  });
  calls.status.mockResolvedValue(signedIn(true));
  calls.tiers.mockResolvedValue(plan(1));
  const page = await open();
  const shown = () => (page.find((e) => 'plan' in e)?.plan as { dollarCap: number }).dollarCap;
  expect(shown()).toBe(1);

  // Settings closes over the page: the sign-ins are asked for, and a turn ends before they answer.
  let answer: (v: unknown) => void = () => undefined;
  calls.status.mockReturnValue(new Promise((done) => (answer = done)));
  page.props({ settingsOpen: true });
  await page.settle();
  page.props({ settingsOpen: false });
  await page.settle();
  calls.tiers.mockResolvedValue(plan(2));
  await page.turnsEnd(1);
  expect(shown()).toBe(2);
  answer(signedIn(true));
  await page.settle();
  expect(shown()).toBe(2);
});

it('waits for the first reading even when a turn ends meanwhile, so no plan shows that then goes away', async () => {
  let answer: (v: unknown) => void = () => undefined;
  calls.status.mockReturnValue(new Promise((done) => (answer = done)));
  const page = await open();
  await page.turnsEnd(1);
  expect(page.find('usage-limits-loading')).not.toBeNull();
  answer(signedIn(false));
  await page.settle();
  expect(page.find('usage-limits-loading')).toBeNull();
  expect(page.find('limits-no-plans')).not.toBeNull();
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Run = (file: string, args: string[], o: { env?: NodeJS.ProcessEnv }) => Promise<unknown>;
const run = vi.hoisted(() => vi.fn<Run>());
vi.mock('../../electron/programs', () => ({ runProgram: run }));
vi.mock('../../electron/subscriptions/antigravity', () => ({ AGY: { again: async () => null } }));

import type { Program } from '../../electron/providers/find';
import { cliStatuses } from '../../electron/subscriptions/status';

// Who is signed in, as the AIs' own programs say: one page can ask for it once for each team and account.
describe('the sign-ins', () => {
  let signedIn = true;
  let checks: ReturnType<typeof cliStatuses>;
  const started = () =>
    run.mock.calls.map(([file, , o]) => `${file} ${o.env?.CLAUDE_CONFIG_DIR ?? o.env?.CODEX_HOME ?? ''}`.trim());

  beforeEach(() => {
    vi.useFakeTimers();
    signedIn = true;
    run
      .mockReset()
      .mockImplementation(async (file) =>
        file === 'claude'
          ? { error: null, stdout: JSON.stringify({ loggedIn: signedIn, authMethod: 'claude.ai' }), stderr: '' }
          : { error: signedIn ? null : { code: 1 }, stdout: '', stderr: signedIn ? 'Logged in' : 'Not logged in' },
      );
    const program = (file: string) => ({ again: async () => file }) as unknown as Program;
    checks = cliStatuses({ claude: program('claude'), codex: program('codex') });
  });
  afterEach(() => vi.useRealTimers());

  it('starts each program once for everybody who asks at the same time, and one for each other account', async () => {
    const [all, again, mine, work, codex] = await Promise.all([
      checks.statuses(),
      checks.statuses(),
      checks.accountStatus(null),
      checks.accountStatus('C:/accounts/work'),
      checks.codexAccountStatus(null),
    ]);
    expect(started().sort()).toEqual(['claude', 'claude C:/accounts/work', 'codex']);
    expect(all.map((s) => [s.id, s.ok, s.detail])).toEqual([
      ['claude', true, 'Signed in (claude.ai)'],
      ['codex', true, 'Logged in'],
      ['gemini', false, "Antigravity CLI isn't installed."],
    ]);
    expect(again).toEqual(all);
    expect(mine).toEqual({ signedIn: true, detail: 'Signed in (claude.ai)' });
    expect(work.signedIn && codex.signedIn).toBe(true);
    // Some seconds later the answer still counts, and then not any more.
    signedIn = false;
    vi.advanceTimersByTime(10_000);
    expect((await checks.accountStatus(null)).signedIn).toBe(true);
    expect(run).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(5000);
    expect(await checks.accountStatus(null)).toEqual({ signedIn: false, detail: 'Not signed in' });
    expect((await checks.statuses())[1]).toMatchObject({ id: 'codex', ok: false, detail: 'Not logged in' });
  });

  it('asks again at once after a sign-in or a sign-out', async () => {
    expect((await checks.statuses())[0]!.ok).toBe(true);
    signedIn = false;
    checks.forgetStatuses();
    expect((await checks.statuses())[0]!.ok).toBe(false);
    // Said while a check is under way: that one may have asked before it.
    signedIn = true;
    checks.forgetStatuses();
    const early = checks.accountStatus(null);
    checks.forgetStatuses();
    const late = checks.accountStatus(null);
    await Promise.all([early, late]);
    expect(started().filter((s) => s === 'claude')).toHaveLength(4);
  });
});

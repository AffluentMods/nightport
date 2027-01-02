// The subscription models, the same in both editions: Claude Code, Codex and Gemini (Antigravity's
// agy), each run through its own CLI with the person's own sign-in. Nightport never sees a sign-in
// or a key for them. The editions differ only in which programs they run (./exe.ts).
// No Electron imports.
import type { EditionLayer } from '../edition-layer';
import { AGY, AntigravityProvider } from './antigravity';
import { ClaudeAccounts } from './claude-accounts';
import { ClaudeProvider } from './claude';
import { CodexProvider } from './codex';
import type { ClaudeSdk } from './claude-types';
import type { CliPrograms } from './exe';
import { cliStatuses } from './status';

type SubscriptionParts = Pick<
  EditionLayer,
  'accounts' | 'providers' | 'statuses' | 'signInPrograms' | 'accountStatus' | 'codexAccountStatus' | 'forgetStatuses'
>;

/**
 * The subscription parts for a build's programs. `claudeClient` is how Claude Code is driven: by
 * default Nightport's own client (./claude-cli.ts); the private edition passes the package it ships.
 */
export function subscriptionLayer(programs: CliPrograms, claudeClient?: () => Promise<ClaudeSdk>): SubscriptionParts {
  const checks = cliStatuses(programs);
  return {
    accounts: (store, root) => new ClaudeAccounts(store, root),
    providers: (d) => ({
      claude: new ClaudeProvider({
        log: d.log,
        appVersion: d.appVersion,
        memory: d.memory,
        localAi: d.localAi,
        crew: d.crew,
        mcp: d.mcp,
        steps: d.steps,
        executable: programs.claude.now() ?? undefined,
        ...(claudeClient ? { loadSdk: claudeClient } : {}),
      }),
      // Codex and Gemini chats reach the other chats of their folder, and the Settings servers,
      // through Nightport's pipe.
      codex: new CodexProvider(d.memory, () => programs.codex.find(), d.pipe, { steps: d.steps, hook: d.stepHook }),
      // Gemini through Google's own Antigravity CLI, in its own agy folder.
      gemini: new AntigravityProvider({ home: d.agyHome, memory: d.memory, pipe: d.pipe, steps: d.steps }),
    }),
    statuses: checks.statuses,
    signInPrograms: { claude: programs.claude, codex: programs.codex, gemini: AGY },
    accountStatus: checks.accountStatus,
    codexAccountStatus: checks.codexAccountStatus,
    forgetStatuses: checks.forgetStatuses,
  };
}

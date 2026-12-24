// The subscription models, the same in both editions: Claude Code, Codex and Gemini (Antigravity's
// agy), each run through its own CLI with the person's own sign-in. Nightport never sees a sign-in
// or a key for them. The editions differ only in which programs they run (./exe.ts).
// No Electron imports.
import { spawn } from 'node:child_process';
import type { EditionLayer } from '../edition-layer';
import { AntigravityProvider } from './antigravity';
import { ClaudeAccounts } from './claude-accounts';
import { ClaudeProvider } from './claude';
import { CodexProvider } from './codex';
import type { ClaudeSdk } from './claude-types';
import type { CliPrograms } from './exe';
import { cliStatuses } from './status';

type SubscriptionParts = Pick<
  EditionLayer,
  | 'accounts'
  | 'providers'
  | 'statuses'
  | 'accountStatus'
  | 'claudeSignIn'
  | 'codexAccountStatus'
  | 'codexSignIn'
  | 'forgetStatuses'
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
        executable: programs.claude.now() ?? undefined,
        ...(claudeClient ? { loadSdk: claudeClient } : {}),
      }),
      // Codex and Gemini chats reach the other chats of their folder, and the Settings servers,
      // through Nightport's pipe.
      codex: new CodexProvider(d.memory, () => programs.codex.find(), d.pipe),
      // Gemini through Google's own Antigravity CLI, in its own agy folder.
      gemini: new AntigravityProvider({ home: d.agyHome, memory: d.memory, pipe: d.pipe }),
    }),
    statuses: checks.statuses,
    accountStatus: checks.accountStatus,
    codexAccountStatus: checks.codexAccountStatus,
    forgetStatuses: checks.forgetStatuses,
    // Codex's own sign-in (codex login), in a console window of its own, with the account's
    // CODEX_HOME. It finishes in the browser it opens; Nightport never sees it.
    codexSignIn: async (folder) => {
      const exe = await programs.codex.again();
      if (!exe) throw new Error("Codex isn't installed. Install it, then try again.");
      if (process.platform !== 'win32') throw new Error('Open a terminal and run: codex login. Then come back here.');
      if (/["%!&|<>^]/.test(exe) || (folder && /["%!&|<>^]/.test(folder)))
        throw new Error('Codex is installed in a folder whose name Nightport cannot pass safely to the console.');
      const run = exe.endsWith('.js') ? `node "${exe}"` : `"${exe}"`;
      const child = spawn('cmd.exe', ['/d', '/c', `start "Codex sign-in" ${run} login`], {
        env: folder ? { ...process.env, CODEX_HOME: folder } : process.env,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        windowsVerbatimArguments: true,
      });
      child.on('error', () => undefined);
      child.unref();
    },
    // Claude Code's own sign-in, in a console window of its own, with the account's folder. The
    // sign-in finishes in the browser it opens; Nightport never sees it.
    claudeSignIn: async (folder) => {
      const exe = await programs.claude.again();
      if (!exe) throw new Error("Claude Code isn't installed. Install it, then try again.");
      if (process.platform !== 'win32')
        throw new Error('Open a terminal and run: claude auth login. Then come back here.');
      // cmd.exe reads these as commands, even inside quotes (% and !) or to end them (").
      if (/["%!&|<>^]/.test(exe))
        throw new Error('Claude Code is installed in a folder whose name Nightport cannot pass safely to the console.');
      const run = exe.endsWith('.js') ? `node "${exe}"` : `"${exe}"`;
      const child = spawn('cmd.exe', ['/d', '/c', `start "Claude sign-in" ${run} auth login`], {
        env: folder ? { ...process.env, CLAUDE_CONFIG_DIR: folder } : process.env,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        windowsVerbatimArguments: true,
      });
      child.on('error', () => undefined);
      child.unref();
    },
  };
}

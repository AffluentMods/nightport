// Whether each provider is ready. The subscription models' checks (their CLIs' own status commands)
// are in electron/subscriptions/status.ts, run through the edition layer; Ollama and the API key are here.
import type { ProviderId, ProviderStatus } from '../shared/types';
import type { OllamaProvider } from './ollama';

export const SIGN_IN: Record<ProviderId, string> = {
  api: 'Add a connection with your API key in Settings, Your AIs.',
  claude:
    "Install Claude Code (claude.com/claude-code) if it isn't, then in a terminal run `claude`, type `/login` and finish the sign-in.",
  // Installed for good, so Nightport finds it later (a one-off npx run leaves nothing on PATH). The
  // scoped name: a bare `codex` package on npm is an unrelated one.
  codex: 'In a terminal, run `npm install -g @openai/codex`, then `codex login`, and sign in with ChatGPT.',
  gemini:
    "Install Google's Antigravity CLI (in PowerShell: irm https://antigravity.google/cli/install.ps1 | iex), then run agy once in a terminal and sign in with your Google account.",
  ollama: 'Get the free AI on this computer in Settings, Your AIs (or start Ollama if you installed it yourself).',
  'claude-api': 'Not set up: Tier 2 answers with Ollama.',
};

export async function providerStatuses(
  ollama: Pick<OllamaProvider, 'status'> | null,
  claudeApi: { keySet: boolean; busy: boolean } = { keySet: false, busy: false },
  /** The subscription models' own checks (the edition layer's; none in the public edition). */
  subscriptions: () => Promise<ProviderStatus[]> = async () => [],
): Promise<ProviderStatus[]> {
  const o = ollama ? await ollama.status() : { ok: false, detail: 'Not configured' };
  return Promise.all([
    ...(await subscriptions()),
    Promise.resolve({ id: 'ollama' as const, ...o, signIn: SIGN_IN.ollama }),
    Promise.resolve({
      id: 'claude-api' as const,
      ok: claudeApi.keySet && !claudeApi.busy,
      // No key is the usual case now: Settings leaves it out rather than flag it.
      ...(claudeApi.keySet ? {} : { unused: true }),
      detail: !claudeApi.keySet
        ? 'No API key yet; Ollama answers for Tier 2'
        : claudeApi.busy
          ? 'Resting after errors; Ollama answers for now'
          : 'API key set (kept encrypted on this computer)',
      signIn: SIGN_IN['claude-api'],
    }),
  ]);
}

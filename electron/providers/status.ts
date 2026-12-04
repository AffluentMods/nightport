// Whether each provider is ready. The subscription models' checks (their CLIs' own status commands)
// are the edition layer's (electron/private/providers/status.ts); Ollama and the API key are here.
import type { ProviderId, ProviderStatus } from '../shared/types';
import type { OllamaProvider } from './ollama';

export const SIGN_IN: Record<ProviderId, string> = {
  api: 'Add a connection with your API key in Settings, Connections.',
  claude: 'In a terminal, run `claude`, then type `/login` and finish the sign-in.',
  // The scoped name works from any folder. A bare `npx codex` outside the code folder fetches an
  // unrelated package that happens to have that name.
  codex: 'In a terminal, run `npx @openai/codex login` and sign in with ChatGPT.',
  gemini:
    "Install Google's Antigravity CLI (in PowerShell: irm https://antigravity.google/cli/install.ps1 | iex), then run agy once in a terminal and sign in with your Google account.",
  ollama: 'Start Ollama, and pull a model with `ollama pull <model>`.',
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
          : 'API key set (kept with Windows safeStorage)',
      signIn: SIGN_IN['claude-api'],
    }),
  ]);
}

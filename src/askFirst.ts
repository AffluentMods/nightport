// What Ask first really means for each AI, in plain words: only Claude asks before its own steps. Said beside the
// choice (the message box, a new chat, Home), from how each one is run (electron/subscriptions/claude.ts,
// codex.ts, antigravity.ts). docs/SECURITY.md has the details.
import type { ProviderId } from '../electron/shared/types';

const WORDS: Partial<Record<ProviderId, string>> = {
  claude: 'Claude asks on a card before it changes your files or runs a command that could change something.',
  codex:
    "ChatGPT can't ask before its own commands and file changes. It can write in the folder your project is in, other projects there too, in its chat folder and in temporary folders. Writing anywhere else fails. On Windows its commands can still delete your files in other folders.",
  gemini:
    'Gemini runs commands without asking, deletes included. It asks before it writes a file outside the folder your project is in.',
};

/** What this AI does on Ask first; null for one that only answers. */
export const askFirstWords = (provider: ProviderId): string | null => WORDS[provider] ?? null;

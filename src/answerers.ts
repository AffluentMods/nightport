// Who can answer a chat: each AI I'm signed in to (by account, when there's more than one), and my
// model profiles. For moving a chat from one to another.
import { useMemo } from 'react';
import type { Chat, ProviderId } from '../electron/shared/types';
import { useClaudeAccounts, useProviderAccounts } from './claudeAccounts';
import { useProfilesStore } from './public-ui/profilesStore';
import { useRecording } from './recording';

export interface Answerer {
  key: string;
  name: string;
  provider: ProviderId;
  claudeAccount?: string | null;
  codexAccount?: string | null;
  profileId?: string | null;
}

export function useAnswerers(): Answerer[] {
  const claude = useClaudeAccounts();
  const accounts = useProviderAccounts();
  const { profiles } = useProfilesStore();
  const { redactor: r, version } = useRecording();
  return useMemo(() => {
    const codex = accounts.filter((a) => a.provider === 'codex');
    return [
      ...(claude.length > 1
        ? claude.map((a) => ({
            key: `claude-${a.id}`,
            name: `Claude (${r.name(a.name)})`,
            provider: 'claude' as const,
            claudeAccount: a.isDefault ? null : a.id,
          }))
        : [{ key: 'claude', name: 'Claude', provider: 'claude' as const, claudeAccount: null }]),
      ...(codex.length > 1
        ? codex.map((a) => ({
            key: `codex-${a.id}`,
            name: `Codex (${r.name(a.name)})`,
            provider: 'codex' as const,
            codexAccount: a.builtIn ? null : a.id,
          }))
        : [{ key: 'codex', name: 'Codex', provider: 'codex' as const, codexAccount: null }]),
      { key: 'gemini', name: 'Gemini', provider: 'gemini' as const },
      { key: 'ollama', name: 'Ollama (on this PC)', provider: 'ollama' as const },
      ...profiles.map((p) => ({
        key: `profile-${p.id}`,
        name: r.name(p.name),
        provider: 'api' as const,
        profileId: p.id,
      })),
    ];
  }, [claude, accounts, profiles, r, version]);
}

/** Whether this is who answers the chat now. A profile chat changes profile in its own list. */
export function isAnswering(a: Answerer, chat: Pick<Chat, 'provider' | 'claudeAccount' | 'codexAccount'>): boolean {
  if (a.provider !== chat.provider) return false;
  if (a.provider === 'api') return true;
  const same = (x: Answerer) =>
    a.provider === 'claude'
      ? (x.claudeAccount ?? null) === (chat.claudeAccount ?? null)
      : (x.codexAccount ?? null) === (chat.codexAccount ?? null);
  if (a.provider !== 'claude' && a.provider !== 'codex') return true;
  // A removed account must not hide every replacement from that provider.
  return same(a);
}

const about = (n: number) =>
  n < 1000 ? 'under 1,000' : `about ${(Math.round(n / 1000) * 1000).toLocaleString('en-US')}`;

/** What I'm asked before a chat moves to another AI. */
export function switchQuestion(
  name: string,
  cost: { tokens: number; whole: boolean; everyMessage: boolean },
): { title: string; body: string } {
  const reads = cost.everyMessage
    ? `${name} keeps no memory of its own, so it reads this chat with every message: ${about(cost.tokens)} tokens now.`
    : `${name} hasn't seen this chat, so your next message also sends it ${cost.whole ? 'what was said here' : 'the latest part of it'}: ${about(cost.tokens)} tokens, once.`;
  return {
    title: `Switch this chat to ${name}?`,
    body: `${reads} Nothing is used until you send. It doesn't get the files and commands from earlier steps, but it can open files again. You can switch back the same way.`,
  };
}

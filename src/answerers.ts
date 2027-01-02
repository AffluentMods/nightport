// Who can answer a chat: each AI I'm signed in to (by account, when there's more than one), and my
// model profiles. For moving a chat from one to another.
import { useCallback, useMemo } from 'react';
import type { AiVersion, ModelProfile } from '../electron/shared/profiles';
import { PROVIDER_NAMES, type Chat, type ProviderId } from '../electron/shared/types';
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

/** My own version of an AI I am signed in to, as who answers: its AI and account, and the version itself. */
export const versionTarget = (v: AiVersion) => ({
  provider: v.on.provider as ProviderId,
  ...(v.on.provider === 'claude' ? { claudeAccount: v.on.account } : {}),
  ...(v.on.provider === 'codex' ? { codexAccount: v.on.account } : {}),
  profileId: v.id,
});

/** Whether this is such a version: what makes teams and comparisons can't take one yet. */
export const isVersion = (a: Pick<Answerer, 'provider' | 'profileId'>): boolean =>
  a.provider !== 'api' && Boolean(a.profileId);

/** Whether the account a version runs on was removed. While the accounts are still being read: not yet. */
export function useAccountGone(): (v: ModelProfile) => boolean {
  const accounts = useProviderAccounts();
  return useCallback(
    (v) =>
      Boolean(v.on?.account) &&
      accounts.length > 0 &&
      !accounts.some((a) => a.provider === v.on!.provider && a.id === v.on!.account),
    [accounts],
  );
}

/** The same AI on the same account: it knows the chat already, and has the same plan. */
export const sameAi = (
  a: Pick<Answerer, 'provider' | 'claudeAccount' | 'codexAccount'>,
  b: Pick<Answerer, 'provider' | 'claudeAccount' | 'codexAccount'>,
): boolean =>
  a.provider !== 'api' &&
  a.provider === b.provider &&
  (a.provider !== 'claude' || (a.claudeAccount ?? null) === (b.claudeAccount ?? null)) &&
  (a.provider !== 'codex' || (a.codexAccount ?? null) === (b.codexAccount ?? null));

export function useAnswerers(): Answerer[] {
  const claude = useClaudeAccounts();
  const accounts = useProviderAccounts();
  const { profiles, versions } = useProfilesStore();
  const gone = useAccountGone();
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
            name: `${PROVIDER_NAMES.codex} (${r.name(a.name)})`,
            provider: 'codex' as const,
            codexAccount: a.builtIn ? null : a.id,
          }))
        : [{ key: 'codex', name: PROVIDER_NAMES.codex, provider: 'codex' as const, codexAccount: null }]),
      { key: 'gemini', name: 'Gemini', provider: 'gemini' as const },
      { key: 'ollama', name: 'Ollama (on this computer)', provider: 'ollama' as const },
      ...profiles.map((p) => ({
        key: `profile-${p.id}`,
        name: r.name(p.name),
        provider: 'api' as const,
        profileId: p.id,
      })),
      ...versions
        .filter((v) => !gone(v))
        .map((v) => ({ key: `version-${v.id}`, name: r.name(v.name), ...versionTarget(v) })),
    ];
  }, [claude, accounts, profiles, versions, gone, r, version]);
}

/** Whether this is who answers the chat now: the same AI and account, and the same version of mine or none. */
export function isAnswering(
  a: Answerer,
  chat: Pick<Chat, 'provider' | 'claudeAccount' | 'codexAccount' | 'profileId'>,
): boolean {
  if (a.provider !== chat.provider || (a.profileId ?? null) !== (chat.profileId ?? null)) return false;
  return a.provider === 'api' || sameAi(a, chat);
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

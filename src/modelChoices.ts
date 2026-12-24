// The models a new chat can run on, as the New Hivemind dialog and a team's "Add a builder" offer them: each
// of my accounts, the local model and my saved profiles, with whether each is connected.
import { useEffect, useMemo, useState } from 'react';
import type { HivemindMemberSpec, ProviderId } from '../electron/shared/types';
import type { TrioAccount } from '../electron/chat/trio';
import { api, unwrap } from './api';
import { useProviderAccounts } from './claudeAccounts';
import { useProfilesStore } from './public-ui/profilesStore';
import { useRecording } from './recording';

export interface ModelChoice {
  key: string;
  label: string;
  sub: string;
  spec: HivemindMemberSpec;
  defaultOn: boolean;
  provider: ProviderId;
  color?: string;
  icon?: string;
}

export function useModelChoices(claudeAccounts: TrioAccount[]): {
  choices: ModelChoice[];
  /** Which models are signed in and running, by choice; a missing one is still being checked. */
  connected: Record<string, boolean>;
} {
  const { profiles } = useProfilesStore();
  const codexAccounts = useProviderAccounts().filter((a) => a.provider === 'codex');
  const codexKey = codexAccounts.map((a) => `${a.id}:${a.name}`).join('|');
  const { redactor: rec, version: recVersion } = useRecording();
  const [ollamaReady, setOllamaReady] = useState(false);
  const [connected, setConnected] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let live = true;
    const add = (more: Record<string, boolean>) => {
      if (live) setConnected((cur) => ({ ...cur, ...more }));
    };
    void unwrap(api.providers.status())
      .then((list) =>
        add(Object.fromEntries(list.filter((s) => s.id === 'gemini' || s.id === 'ollama').map((s) => [s.id, s.ok]))),
      )
      .catch(() => undefined);
    void unwrap(api.accounts.list({ status: true }))
      .then((list) =>
        add(
          Object.fromEntries(
            list
              .filter((a) => a.signedIn !== undefined)
              .map((a) => [
                a.provider === 'codex' && a.builtIn ? 'codex' : `${a.provider}:${a.builtIn ? 'default' : a.id}`,
                a.signedIn!,
              ]),
          ),
        ),
      )
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    void api.setup
      .detectClients()
      .then((r) => {
        if (!r.ok) return;
        const ol = r.data.find((c) => c.id === 'ollama');
        if (ol?.connected) setOllamaReady(true);
      })
      .catch(() => undefined);
  }, []);

  const choices = useMemo<ModelChoice[]>(() => {
    const out: ModelChoice[] = [];
    {
      const accounts = claudeAccounts.length ? claudeAccounts : [{ id: 'default', name: 'Personal', isDefault: true }];
      accounts.forEach((acc, i) => {
        out.push({
          key: `claude:${acc.isDefault ? 'default' : acc.id}`,
          // Only shown: the account's stand-in while recording mode is on.
          label: accounts.length > 1 ? `Claude (${rec.name(acc.name)})` : 'Claude',
          sub: acc.isDefault ? 'Default Claude Code account' : `Claude Code · ${rec.name(acc.name)}`,
          spec: { provider: 'claude', claudeAccount: acc.isDefault ? null : acc.id },
          defaultOn: i === 0 || /work/i.test(acc.name) || acc.id === 'work',
          provider: 'claude',
        });
      });
      out.push({
        key: 'gemini',
        label: 'Gemini',
        sub: 'Google AI plan (Antigravity)',
        spec: { provider: 'gemini' },
        defaultOn: true,
        provider: 'gemini',
      });
      const codex = codexAccounts.length ? codexAccounts : [{ id: 'codex-default', name: 'Default', builtIn: true }];
      codex.forEach((acc, i) => {
        out.push({
          key: acc.builtIn ? 'codex' : `codex:${acc.id}`,
          label: codex.length > 1 ? `Codex (${rec.name(acc.name)})` : 'Codex',
          sub: acc.builtIn ? 'OpenAI Codex CLI' : `Codex CLI · ${rec.name(acc.name)}`,
          spec: acc.builtIn ? { provider: 'codex' } : { provider: 'codex', codexAccount: acc.id },
          defaultOn: i === 0,
          provider: 'codex',
        });
      });
      out.push({
        key: 'ollama',
        label: 'Ollama (open model)',
        sub: ollamaReady ? 'Running locally' : 'Local open-weight model',
        spec: { provider: 'ollama' },
        defaultOn: ollamaReady,
        provider: 'ollama',
      });
    }
    for (const p of profiles) {
      out.push({
        key: `profile:${p.id}`,
        label: p.name,
        sub: p.model,
        spec: { provider: 'api', profileId: p.id, title: p.name },
        defaultOn: out.length < 4,
        provider: 'api',
        color: p.color,
        icon: p.icon,
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claudeAccounts, codexKey, profiles, ollamaReady, rec, recVersion]);

  return { choices, connected };
}

// How each AI stands, asked once for both pages that say it (Common and Your AIs), so they never say two things.
import { useCallback, useEffect, useState } from 'react';
import type { AiReady } from '../../electron/shared/sign-in';
import type { ProviderAccountInfo, ProviderStatus } from '../../electron/shared/types';
import { useReadiness, type Readiness } from '../aiReady';
import { api, unwrap } from '../api';

export interface Ais {
  /** Null until they are known. */
  accounts: ProviderAccountInfo[] | null;
  statuses: ProviderStatus[] | null;
  /** Its own program says it: Nightport's other list only knows that the program is here. */
  gemini: AiReady | null;
  failed: boolean;
  checking: boolean;
  load(again?: boolean): void;
}

/** `on`: false where only the computer can be asked (a phone's browser). */
export function useAis(on = true): Ais {
  const [accounts, setAccounts] = useState<ProviderAccountInfo[] | null>(null);
  const [statuses, setStatuses] = useState<ProviderStatus[] | null>(null);
  const [gemini, setGemini] = useState<AiReady | null>(null);
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState(false);

  const load = useCallback(
    (again = false) => {
      if (!on) return;
      setChecking(true);
      void Promise.all([
        unwrap(api.accounts.list({ status: true })).then(setAccounts),
        unwrap(api.providers.status({ again })).then(setStatuses),
        unwrap(api.aiSignIn.ready({ again })).then((all) => setGemini(all.gemini)),
      ])
        .then(() => setFailed(false))
        .catch(() => setFailed(true))
        .finally(() => setChecking(false));
    },
    [on],
  );
  useEffect(() => {
    load();
    // Something may have been installed or signed in to meanwhile.
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);
  return { accounts, statuses, gemini, failed, checking, load };
}

const FREE = 'the one on this computer';

/** The AIs that are ready, by name; null while that is still being looked at. */
export function readyNames(ais: Pick<Ais, 'accounts' | 'statuses' | 'gemini'>): string[] | null {
  const { accounts, statuses, gemini } = ais;
  if (!accounts || !statuses || !gemini) return null;
  const any = (provider: ProviderAccountInfo['provider']) =>
    accounts.some((a) => a.provider === provider && a.signedIn === true);
  return [
    ...(any('claude') ? ['Claude'] : []),
    ...(any('codex') ? ['ChatGPT'] : []),
    ...(gemini === 'ready' ? ['Gemini'] : []),
    ...(statuses.find((s) => s.id === 'ollama')?.ok ? [FREE] : []),
  ];
}

/** On a phone: as the phone's own list of the AIs has it. */
function readyOnPc(r: Readiness): string[] | null {
  if (!Object.keys(r.providers).length) return null;
  const names = { claude: 'Claude', codex: 'ChatGPT', gemini: 'Gemini', ollama: FREE } as const;
  return (Object.keys(names) as (keyof typeof names)[]).filter((id) => r.providers[id]?.ok).map((id) => names[id]);
}

/** "Claude, ChatGPT and Gemini are ready". */
export function readyWords(names: readonly string[] | null, failed = false): string {
  if (!names) return failed ? 'Could not look which are ready' : 'Looking which are ready';
  if (!names.length) return 'None is ready yet';
  if (names.length === 1) return `${names[0]} is ready`;
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)} are ready`;
}

/** The line about them on Common. */
export function useReadyLine(onPc: boolean): string {
  const ais = useAis(onPc);
  const phone = useReadiness();
  return onPc ? readyWords(readyNames(ais), ais.failed) : readyWords(readyOnPc(phone));
}

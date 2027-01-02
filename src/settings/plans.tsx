// The plans of my AIs: what each is called and how much of it is used. Plans and usage shows them, and the page with a
// limit for each project shows the same, so the two never say something else.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { SIGN_IN_NAMES } from '../../electron/shared/sign-in';
import type { PlanUsage, ProviderId } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useProviderAccounts } from '../claudeAccounts';
import { MODEL_NAMES } from '../components/Icon';
import { useRedactor } from '../recording';
import { ModelIcon, Row, Tag } from '../ui';
import { contextLevel } from '../words';
import { windowWords } from './usage-words';

export const aiName = (p: ProviderId) => (SIGN_IN_NAMES as Partial<Record<ProviderId, string>>)[p] ?? MODEL_NAMES[p];

/** Amber from 80%, red from 95%, as the context ring. */
const level = (pct: number) => ({ ok: '', warn: 'is-warn', danger: 'is-danger' })[contextLevel(pct)];

export function LimitBar({
  label,
  pct,
  detail,
  testId,
}: {
  label: string;
  pct: number;
  detail: string;
  testId: string;
}) {
  return (
    <div className="limit" data-testid={testId}>
      <div className="limit-head">
        <span className="limit-label">{label}</span>
        <span className={`limit-value ${level(pct)}`}>{detail}</span>
      </div>
      <div
        className="limit-bar"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, Math.round(pct))}
        aria-valuetext={detail}
      >
        <span className={`limit-fill ${level(pct)}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
    </div>
  );
}

export interface PlanAccount {
  key: string;
  provider: ProviderId;
  /** null: the AI's own sign-in. */
  id: string | null;
  name: string;
}

/** Each account that has a plan, and how much of each of its windows is used. */
export function usePlans() {
  const r = useRedactor();
  const list = useProviderAccounts();
  const accounts = useMemo<PlanAccount[]>(() => {
    const named = (p: 'claude' | 'codex'): PlanAccount[] => {
      const all = list.filter((a) => a.provider === p);
      return (all.length ? all : [{ id: '', builtIn: true, name: '' }]).map((a) => ({
        key: a.builtIn ? p : `${p}-${a.id}`,
        provider: p,
        id: a.builtIn ? null : a.id,
        name: all.length > 1 ? `${aiName(p)} (${r.name(a.name)})` : aiName(p),
      }));
    };
    return [
      ...named('claude'),
      ...named('codex'),
      { key: 'gemini', provider: 'gemini', id: null, name: aiName('gemini') },
    ];
  }, [list, r]);
  const [plans, setPlans] = useState<Record<string, PlanUsage | null>>({});
  const [checking, setChecking] = useState(false);
  const check = useCallback(
    (refresh: boolean) => {
      setChecking(true);
      void Promise.all(
        accounts.map((a) =>
          unwrap(
            a.provider === 'claude'
              ? api.usage.plan({ refresh, accountId: a.id })
              : api.providers.limits({ provider: a.provider, accountId: a.id, refresh }),
          )
            .catch(() => null)
            // Each shows as it comes: one slow answer doesn't hold up the rest.
            .then((p) => setPlans((cur) => ({ ...cur, [a.key]: p }))),
        ),
      ).finally(() => setChecking(false));
    },
    [accounts],
  );
  useEffect(() => {
    check(false);
    return api.chats.onEvent(({ event }) => {
      if (event.kind === 'plan') check(false);
    });
  }, [check]);
  return { accounts, plans, checking, check };
}

/** An AI that has no plan here and answered nothing this month isn't one of mine. */
export const plansShown = (
  accounts: readonly PlanAccount[],
  plans: Record<string, PlanUsage | null>,
  used: ReadonlySet<string>,
) => accounts.filter((a) => a.key === 'claude' || plans[a.key]?.available || used.has(a.provider));

/** Each plan on a row, with a bar for each of its limits. */
export function PlanRows({
  accounts,
  plans,
}: {
  accounts: readonly PlanAccount[];
  plans: Record<string, PlanUsage | null>;
}) {
  return (
    <>
      {accounts.map((a) => {
        const plan = plans[a.key];
        return (
          <div key={a.key} className="sp-setting" data-testid={`usage-account-${a.key}`}>
            <Row
              leading={
                <ModelIcon provider={a.provider} size={18} account={a.provider === 'claude' ? a.id : undefined} />
              }
              title={a.name}
              subtitle={
                plan === undefined ? (
                  'Asking about its plan'
                ) : plan?.available ? undefined : (
                  <span data-testid={`plan-unavailable-${a.key}`}>
                    {plan?.note ?? 'It did not say how much is used.'}
                  </span>
                )
              }
              trailing={plan?.plan && <Tag>{`${plan.plan[0]!.toUpperCase()}${plan.plan.slice(1)}`}</Tag>}
            />
            {plan?.available && plan.windows.length > 0 && (
              <div className="sp-windows">
                {plan.windows.map((w) => (
                  <LimitBar
                    key={w.id}
                    label={w.label}
                    pct={w.usedPercent}
                    detail={windowWords(w)}
                    testId={`plan-${a.key}-${w.id}`}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

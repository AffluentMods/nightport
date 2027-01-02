// The model behind each one that joins: its name, how much of its plan is used, and a panel to change it.
import { useEffect, useId, useState } from 'react';
import type {
  Chat,
  ChatPermissionMode,
  EffortLevel,
  ModelOption,
  PlanUsage,
  ProviderId,
} from '../../../electron/shared/types';
import { currentModel } from '../../../electron/shared/models';
import { api, unwrap } from '../../api';
import { EFFORT_WORDS } from '../../components/ModelMenu';
import { useProfilesStore } from '../../public-ui/profilesStore';
import { Select } from '../../ui';

/** One that joins, as its panel needs it: a chat, or one that gets its chat with the start. */
export type Seat = Pick<
  Chat,
  'id' | 'provider' | 'claudeAccount' | 'profileId' | 'model' | 'effort' | 'permissionMode'
> & {
  codexAccount?: string | null;
  /** No chat yet: its picks are kept for the next talks too. */
  guest?: boolean;
};

export interface SeatPick {
  model?: string | null;
  effort?: EffortLevel | null;
  permissionMode?: ChatPermissionMode;
}

const MODES: { value: ChatPermissionMode; label: string }[] = [
  { value: 'default', label: 'Ask first' },
  { value: 'acceptEdits', label: 'Accept edits' },
  { value: 'plan', label: 'Plan only' },
  { value: 'auto', label: 'Auto' },
  { value: 'fullAuto', label: 'Full auto' },
];

const accountOf = (c: Seat) =>
  (c.provider === 'claude' ? c.claudeAccount : c.provider === 'codex' ? c.codexAccount : null) ?? null;
/** The plans in play: one for each AI, and each Claude or ChatGPT account. */
const planKey = (c: Seat) => `${c.provider}:${accountOf(c) ?? ''}`;

/** What is known of the seats' models and plans; read again when `refreshKey` changes (each round). */
export function useSeatInfo(seats: readonly Seat[], refreshKey: string) {
  const { profileById } = useProfilesStore();
  const [models, setModels] = useState<Partial<Record<ProviderId, ModelOption[]>>>({});
  const [plans, setPlans] = useState<Record<string, PlanUsage | null>>({});
  const plan = seats.filter((m) => m.provider !== 'api');

  const providers = [...new Set(plan.map((m) => m.provider))];
  useEffect(() => {
    for (const p of providers)
      if (!models[p])
        void unwrap(api.providers.models({ provider: p }))
          .then((list) => setModels((cur) => ({ ...cur, [p]: list })))
          .catch(() => setModels((cur) => ({ ...cur, [p]: [] })));
  }, [providers.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const wanted = [...new Map(plan.map((m) => [planKey(m), m])).values()];
  useEffect(() => {
    let live = true;
    for (const m of wanted)
      void unwrap(api.providers.limits({ provider: m.provider, accountId: accountOf(m) }))
        .then((l) => live && setPlans((cur) => ({ ...cur, [planKey(m)]: l })))
        .catch(() => live && setPlans((cur) => ({ ...cur, [planKey(m)]: null })));
    return () => {
      live = false;
    };
  }, [wanted.map(planKey).join(','), refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const profileOf = (c: Seat) => (c.provider === 'api' && c.profileId ? (profileById.get(c.profileId) ?? null) : null);
  return {
    modelsOf: (c: Seat): ModelOption[] => models[c.provider] ?? [],
    modelName: (c: Seat): string =>
      profileOf(c)?.model ??
      currentModel(models[c.provider] ?? [], c.model, null)?.displayName ??
      c.model ??
      'Its usual model',
    planOf: (c: Seat): PlanUsage | null | undefined => (c.provider === 'api' ? null : plans[planKey(c)]),
    /** The fullest window of its plan in percent, or null when it isn't reported. */
    used: (c: Seat): number | null => {
      const p = c.provider === 'api' ? null : plans[planKey(c)];
      if (!p?.available || !p.windows.length) return null;
      return Math.round(Math.max(...p.windows.map((w) => w.usedPercent)));
    },
    profileOf,
  };
}
export type SeatInfo = ReturnType<typeof useSeatInfo>;

/** Its model, how hard it thinks, what Claude may do by itself, and its plan's usage in full. */
export function SeatPanel({
  seat,
  who,
  info,
  onPick,
}: {
  seat: Seat;
  who: string;
  info: SeatInfo;
  onPick(pick: SeatPick): void;
}) {
  const base = useId();
  const list = info.modelsOf(seat);
  const profile = info.profileOf(seat);
  const current = currentModel(list, seat.model, null);
  const efforts = current?.efforts ?? [];
  const plan = info.planOf(seat);
  return (
    <div className="seat-panel" role="group" aria-label={`Model for ${who}`} data-testid="huddle-models-menu">
      {profile ? (
        <p className="seat-note">Uses {profile.model}. Change it in Settings, Your AIs.</p>
      ) : (
        <div className="seat-field">
          <label htmlFor={`${base}m`}>Model</label>
          {list.length === 0 ? (
            <span className="seat-note">No models listed for this AI.</span>
          ) : (
            <Select
              id={`${base}m`}
              value={current?.value ?? ''}
              onChange={(e) => {
                const o = list.find((x) => x.value === e.target.value);
                // An effort the other model doesn't take goes back to Auto.
                if (o)
                  onPick({
                    model: o.value,
                    ...(seat.effort && !o.efforts.includes(seat.effort) ? { effort: null } : {}),
                  });
              }}
              data-testid="huddle-seat-model"
            >
              {!current && <option value="">{seat.model ?? 'Its usual model'}</option>}
              {list.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.displayName}
                </option>
              ))}
            </Select>
          )}
        </div>
      )}
      {efforts.length > 0 && (
        <div className="seat-field">
          <label htmlFor={`${base}e`}>How hard it thinks</label>
          <Select
            id={`${base}e`}
            value={seat.effort ?? ''}
            onChange={(e) => onPick({ effort: (e.target.value || null) as EffortLevel | null })}
            data-testid="huddle-seat-effort"
          >
            <option value="">Auto</option>
            {efforts.map((e) => (
              <option key={e} value={e}>
                {EFFORT_WORDS[e]}
              </option>
            ))}
          </Select>
        </div>
      )}
      {seat.provider === 'claude' && !seat.guest && (
        <div className="seat-field">
          <label htmlFor={`${base}p`}>What it may do by itself</label>
          <Select
            id={`${base}p`}
            value={seat.permissionMode}
            onChange={(e) => onPick({ permissionMode: e.target.value as ChatPermissionMode })}
            data-testid="huddle-seat-permissions"
          >
            {MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </Select>
        </div>
      )}
      {seat.guest && !profile && <p className="seat-note">Kept for your next talks, until you change it.</p>}
      {seat.provider !== 'api' && plan !== undefined && (
        <div className="seat-usage" data-testid="huddle-usage">
          {plan?.available
            ? plan.windows.map((w) => (
                <div key={w.label} className="seat-usage-row">
                  <span>{w.label}</span>
                  <progress max={100} value={Math.round(w.usedPercent)} aria-hidden="true" />
                  <span>{Math.round(w.usedPercent)}% used</span>
                </div>
              ))
            : (plan?.note ?? "This plan doesn't say how much of it is used.")}
        </div>
      )}
    </div>
  );
}

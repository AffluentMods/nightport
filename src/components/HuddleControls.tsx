// Under the huddle's message box: one chip per member with its model and its plan's usage. The chips
// wrap, so any number fit a narrow window. A chip opens that member's menu: its plan's usage in full,
// its model (and effort, and for Claude what it may do without asking); picking a model closes it.
import { useEffect, useRef, useState } from 'react';
import type {
  Chat,
  ChatPermissionMode,
  EffortLevel,
  ModelOption,
  PlanUsage,
  ProviderId,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useProfilesStore } from '../public-ui/profilesStore';
import { Icon, ModelIcon } from './Icon';
import { ProfileGlyph } from './ProfileGlyph';
import { EFFORT_WORDS, currentModel } from './ModelMenu';

const MODES: { value: ChatPermissionMode; label: string }[] = [
  { value: 'default', label: 'Ask first' },
  { value: 'acceptEdits', label: 'Accept edits' },
  { value: 'plan', label: 'Plan only' },
  { value: 'auto', label: 'Auto' },
];

/** How an AI is named to me: Codex runs on my ChatGPT plan. */
const AI_NAMES: Partial<Record<ProviderId, string>> = { claude: 'Claude', codex: 'ChatGPT', gemini: 'Gemini' };

interface Props {
  members: Chat[];
  /** A member changed (its model, effort or permissions). */
  onChanged(chat: Chat): void;
  onError(message: string): void;
  /** Read again after each round. */
  refreshKey: string;
}

/** The plans in play: one per AI, and per Claude account. */
const planKey = (c: Chat) => `${c.provider}:${c.provider === 'claude' ? (c.claudeAccount ?? '') : ''}`;

export function HuddleControls({ members, onChanged, onError, refreshKey }: Props) {
  const { profileById } = useProfilesStore();
  /** The member whose menu is open. */
  const [openId, setOpenId] = useState<number | null>(null);
  const [models, setModels] = useState<Partial<Record<ProviderId, ModelOption[]>>>({});
  const [plans, setPlans] = useState<Record<string, PlanUsage | null>>({});
  const root = useRef<HTMLDivElement>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  // Each non-API AI's models, once.
  const providers = [...new Set(members.filter((m) => m.provider !== 'api').map((m) => m.provider))];
  useEffect(() => {
    for (const p of providers)
      if (!models[p])
        void unwrap(api.providers.models({ provider: p }))
          .then((list) => setModels((cur) => ({ ...cur, [p]: list })))
          .catch(() => setModels((cur) => ({ ...cur, [p]: [] })));
  }, [providers.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  // Each subscription plan's limits, now and after each round (API profiles have no subscription plan bar).
  const plansWanted = [...new Map(members.filter((m) => m.provider !== 'api').map((m) => [planKey(m), m])).values()];
  useEffect(() => {
    let live = true;
    for (const m of plansWanted)
      void unwrap(api.providers.limits({ provider: m.provider, accountId: m.claudeAccount ?? null }))
        .then((l) => live && setPlans((cur) => ({ ...cur, [planKey(m)]: l })))
        .catch(() => live && setPlans((cur) => ({ ...cur, [planKey(m)]: null })));
    return () => {
      live = false;
    };
  }, [plansWanted.map(planKey).join(','), refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Closes on a click outside or Escape.
  useEffect(() => {
    if (openId === null) return;
    const away = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpenId(null);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpenId(null);
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [openId]);

  const set = (
    chat: Chat,
    opts: { model?: string | null; effort?: EffortLevel | null; permissionMode?: ChatPermissionMode },
  ) =>
    void unwrap(api.chats.setOptions({ chatId: chat.id, ...opts }))
      .then(onChanged)
      .catch(report);

  const profileOf = (c: Chat) => (c.provider === 'api' && c.profileId ? (profileById.get(c.profileId) ?? null) : null);
  const nameOf = (c: Chat) => {
    const prof = profileOf(c);
    if (prof) return prof.model;
    const list = models[c.provider] ?? [];
    return currentModel(list, c.model, null)?.displayName ?? c.model ?? 'Default';
  };
  const who = (c: Chat) => {
    const prof = profileOf(c);
    if (prof) return prof.name;
    return `${AI_NAMES[c.provider] ?? c.provider} · ${c.title}`;
  };

  /** This member's plan: the fullest window first, as a percent, or null when not reported. */
  const usageOf = (c: Chat) => {
    if (c.provider === 'api') return null;
    const plan = plans[planKey(c)];
    if (!plan?.available) return { plan, pct: null as number | null };
    const top = [...plan.windows].sort((a, b) => b.usedPercent - a.usedPercent)[0];
    return { plan, pct: top ? Math.round(top.usedPercent) : null };
  };

  const glyph = (c: Chat, size: number) => {
    const prof = profileOf(c);
    return prof ? (
      <ProfileGlyph icon={prof.icon} color={prof.color} size={size} />
    ) : (
      <ModelIcon provider={c.provider} account={c.claudeAccount} size={size} />
    );
  };

  const m = openId === null ? undefined : members.find((x) => x.id === openId);
  const list = m ? (models[m.provider] ?? []) : [];
  const current = m ? currentModel(list, m.model, null) : null;
  const efforts = current?.efforts ?? [];
  const mUsage = m ? usageOf(m) : null;

  return (
    <div className="room-controls" ref={root} data-testid="huddle-models">
      {members.map((c) => {
        const u = usageOf(c);
        const on = openId === c.id;
        return (
          <button
            key={c.id}
            type="button"
            className={`room-member ${on ? 'on' : ''} ${u?.pct != null && u.pct >= 85 ? 'hot' : ''}`}
            aria-haspopup="true"
            aria-expanded={on}
            onClick={() => setOpenId(on ? null : c.id)}
            title={`${who(c)}: ${nameOf(c)}${u?.pct != null ? `, ${u.pct}% of its plan used` : ''}`}
            data-testid={`huddle-model-${c.id}`}
          >
            {glyph(c, 12)}
            <span className="room-member-model">{profileOf(c) ? profileOf(c)!.name : nameOf(c)}</span>
            {u && (
              <span className="room-member-usage" data-testid="huddle-usage-item">
                <span className="room-usage-bar" aria-hidden="true">
                  <span style={{ width: `${u.pct ?? 0}%` }} />
                </span>
                {u.pct === null ? '-' : `${u.pct}%`}
              </span>
            )}
            <Icon name="chevronDown" size={12} className={on ? 'flip-y' : ''} />
          </button>
        );
      })}

      {m && (
        <div
          className="room-models-menu"
          role="group"
          aria-label={`Model for ${who(m)}`}
          data-testid="huddle-models-menu"
        >
          <div className="room-model-head">
            {glyph(m, 14)}
            <span className="room-model-who">{who(m)}</span>
          </div>
          {mUsage && (
            <div className="room-model-usage" data-testid="huddle-usage">
              {mUsage.plan?.available
                ? mUsage.plan.windows.map((w) => (
                    <div key={w.label} className="room-model-usage-row">
                      <span>{w.label}</span>
                      <span className="room-usage-bar" aria-hidden="true">
                        <span style={{ width: `${Math.round(w.usedPercent)}%` }} />
                      </span>
                      <span className="room-usage-pct">{Math.round(w.usedPercent)}% used</span>
                    </div>
                  ))
                : (mUsage.plan?.note ?? "This plan doesn't report its usage.")}
            </div>
          )}
          {!profileOf(m) && (
            <ul className="room-model-list" role="radiogroup" aria-label={`Model for ${who(m)}`}>
              {list.length === 0 && <li className="muted">No models listed for this AI.</li>}
              {list.map((o) => {
                const on = current?.value === o.value;
                return (
                  <li key={o.value}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={on}
                      className={on ? 'on' : ''}
                      onClick={() => {
                        set(m, { model: o.value });
                        setOpenId(null);
                      }}
                      title={o.description}
                    >
                      <span className="room-model-name">{o.displayName}</span>
                      {o.group && <span className="room-model-group">{o.group}</span>}
                      {on && <Icon name="check" size={13} />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {profileOf(m) && (
            <p className="room-model-note">Uses {profileOf(m)!.model}. Change it in Settings, Model profiles.</p>
          )}
          {efforts.length > 0 && (
            <div className="room-model-row">
              <span>Effort</span>
              <div className="room-chips">
                <button
                  type="button"
                  className={m.effort === null ? 'on' : ''}
                  onClick={() => set(m, { effort: null })}
                >
                  Auto
                </button>
                {efforts.map((e) => (
                  <button
                    key={e}
                    type="button"
                    className={m.effort === e ? 'on' : ''}
                    onClick={() => set(m, { effort: e })}
                  >
                    {EFFORT_WORDS[e]}
                  </button>
                ))}
              </div>
            </div>
          )}
          {m.provider === 'claude' && (
            <div className="room-model-row">
              <span>Permissions</span>
              <div className="room-chips">
                {MODES.map((x) => (
                  <button
                    key={x.value}
                    type="button"
                    className={m.permissionMode === x.value ? 'on' : ''}
                    onClick={() => set(m, { permissionMode: x.value })}
                  >
                    {x.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

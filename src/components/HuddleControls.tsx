// Under the huddle's message box: one chip per member with its model and its plan's usage. The chips
// wrap, so any number fit a narrow window. A chip opens that member's menu: its plan's usage in full,
// its model (and effort, and for Claude what it may do without asking); picking a model closes it.
import { useEffect, useRef, useState } from 'react';
import { useRedactor } from '../recording';
import type {
  Chat,
  ChatPermissionMode,
  EffortLevel,
  ModelOption,
  PlanUsage,
  ProviderId,
} from '../../electron/shared/types';
import { currentModel } from '../../electron/shared/models';
import { api, unwrap } from '../api';
import { useProfilesStore } from '../public-ui/profilesStore';
import { Icon, ModelIcon } from './Icon';
import { ProfileGlyph } from './ProfileGlyph';
import { EFFORT_WORDS } from './ModelMenu';

const MODES: { value: ChatPermissionMode; label: string }[] = [
  { value: 'default', label: 'Ask first' },
  { value: 'acceptEdits', label: 'Accept edits' },
  { value: 'plan', label: 'Plan only' },
  { value: 'auto', label: 'Auto' },
  { value: 'fullAuto', label: 'Full auto' },
];

/** How an AI is named to me: Codex runs on my ChatGPT plan. */
const AI_NAMES: Partial<Record<ProviderId, string>> = { claude: 'Claude', codex: 'ChatGPT', gemini: 'Gemini' };

/** A member as its chip needs it: a chat, or one that joins once the huddle starts (a guest). */
export type HuddleSeat = Pick<
  Chat,
  'id' | 'title' | 'provider' | 'claudeAccount' | 'profileId' | 'model' | 'effort' | 'permissionMode'
> & {
  /** Not a chat yet: its label. Its picks go to onGuest. */
  guest?: string;
  codexAccount?: string | null;
};

interface Props {
  members: HuddleSeat[];
  /** The member whose menu is open (the Members column opens one too). */
  openId: number | null;
  setOpenId(id: number | null): void;
  /** Once it runs: the chips fold into one line that says who is in, until I open it. */
  folded?: boolean;
  /** Opened from the Members column: the menu is on its side. */
  atEnd?: boolean;
  /** A pick for a chat that hasn't joined yet. */
  onGuest?(id: number, pick: { model: string | null; effort: EffortLevel | null }): void;
  /** Each member's model by name, for the Members column. */
  onNames?(names: Record<number, string>): void;
  /** A member changed (its model, effort or permissions). */
  onChanged(chat: Chat): void;
  onError(message: string): void;
  /** Read again after each round. */
  refreshKey: string;
}

const accountOf = (c: HuddleSeat) =>
  (c.provider === 'claude' ? c.claudeAccount : c.provider === 'codex' ? c.codexAccount : null) ?? null;
/** The plans in play: one per AI, and per Claude or Codex account. */
const planKey = (c: HuddleSeat) => `${c.provider}:${accountOf(c) ?? ''}`;

export function HuddleControls({
  members,
  openId,
  setOpenId,
  folded = false,
  atEnd,
  onGuest,
  onNames,
  onChanged,
  onError,
  refreshKey,
}: Props) {
  const rec = useRedactor();
  const { profileById } = useProfilesStore();
  const [models, setModels] = useState<Partial<Record<ProviderId, ModelOption[]>>>({});
  const [plans, setPlans] = useState<Record<string, PlanUsage | null>>({});
  const root = useRef<HTMLDivElement>(null);
  const [unfolded, setUnfolded] = useState(false);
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
      void unwrap(api.providers.limits({ provider: m.provider, accountId: accountOf(m) }))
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
      const at = e.target as Element;
      // The Members column's model buttons toggle the menu themselves.
      if (!root.current?.contains(at) && !at.closest?.('.room-strip-model')) setOpenId(null);
    };
    // Escape closes only the menu, and the focus goes back to what opened it.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      const opener =
        root.current?.querySelector<HTMLElement>('.room-member[aria-expanded="true"]') ??
        document.querySelector<HTMLElement>('.room-strip-model[aria-expanded="true"]');
      setOpenId(null);
      opener?.focus();
    };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (
    chat: HuddleSeat,
    opts: { model?: string | null; effort?: EffortLevel | null; permissionMode?: ChatPermissionMode },
  ) => {
    if (chat.guest !== undefined) {
      onGuest?.(chat.id, { model: chat.model, effort: chat.effort, ...opts });
      return;
    }
    void unwrap(api.chats.setOptions({ chatId: chat.id, ...opts }))
      .then(onChanged)
      .catch(report);
  };
  /** Another model; an effort it doesn't take goes back to Auto. */
  const pickModel = (c: HuddleSeat, o: ModelOption) =>
    set(c, { model: o.value, ...(c.effort && !o.efforts.includes(c.effort) ? { effort: null } : {}) });

  const profileOf = (c: HuddleSeat) =>
    c.provider === 'api' && c.profileId ? (profileById.get(c.profileId) ?? null) : null;
  const nameOf = (c: HuddleSeat) => {
    const prof = profileOf(c);
    if (prof) return prof.model;
    const list = models[c.provider] ?? [];
    return currentModel(list, c.model, null)?.displayName ?? c.model ?? 'Default';
  };
  const who = (c: HuddleSeat) => {
    if (c.guest !== undefined) return c.guest;
    const prof = profileOf(c);
    if (prof) return prof.name;
    return `${AI_NAMES[c.provider] ?? c.provider} · ${rec.name(c.title)}`;
  };

  /** This member's plan: the fullest window first, as a percent, or null when not reported. */
  const usageOf = (c: HuddleSeat) => {
    if (c.provider === 'api') return null;
    const plan = plans[planKey(c)];
    if (!plan?.available) return { plan, pct: null as number | null };
    const top = [...plan.windows].sort((a, b) => b.usedPercent - a.usedPercent)[0];
    return { plan, pct: top ? Math.round(top.usedPercent) : null };
  };

  const glyph = (c: HuddleSeat, size: number) => {
    const prof = profileOf(c);
    return prof ? (
      <ProfileGlyph icon={prof.icon} color={prof.color} size={size} />
    ) : (
      <ModelIcon provider={c.provider} account={c.claudeAccount} size={size} />
    );
  };

  const names = Object.fromEntries(members.map((c) => [c.id, nameOf(c)]));
  useEffect(() => onNames?.(names), [JSON.stringify(names)]); // eslint-disable-line react-hooks/exhaustive-deps

  const m = openId === null ? undefined : members.find((x) => x.id === openId);
  const list = m ? (models[m.provider] ?? []) : [];
  const current = m ? currentModel(list, m.model, null) : null;
  const efforts = current?.efforts ?? [];
  const mUsage = m ? usageOf(m) : null;

  const chips = !folded || unfolded;
  // The fullest plan among them is the one worth a word while the chips are away.
  const fullest = folded
    ? members
        .map((c) => ({ c, pct: usageOf(c)?.pct ?? -1 }))
        .reduce<{ c: HuddleSeat; pct: number } | null>((a, b) => (b.pct > (a?.pct ?? -1) ? b : a), null)
    : null;

  return (
    <div className="room-controls" ref={root} data-testid="huddle-models">
      {folded && members.length > 0 && (
        <button
          type="button"
          className="ghost small room-members-line"
          aria-expanded={unfolded}
          title={unfolded ? 'Hide their models and plans' : 'Show their models and plans'}
          onClick={() => {
            setOpenId(null);
            setUnfolded((v) => !v);
          }}
          data-testid="huddle-models-toggle"
        >
          <span className="room-members-faces" aria-hidden="true">
            {members.map((c) => (
              <span key={c.id}>{glyph(c, 12)}</span>
            ))}
          </span>
          <span>
            {members.length} {members.length === 1 ? 'model' : 'models'}
          </span>
          {fullest && (
            <span className={fullest.pct >= 85 ? 'room-members-hot' : 'muted'}>
              {profileOf(fullest.c)?.name ?? AI_NAMES[fullest.c.provider] ?? fullest.c.provider} plan {fullest.pct}%
              used
            </span>
          )}
          <Icon name="chevronDown" size={12} className={unfolded ? 'flip-y' : ''} />
        </button>
      )}
      {(chips ? members : []).map((c) => {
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
            {/* Who answers first (Claude, Codex, Gemini, or the profile's own name), then its model. */}
            <span className="room-member-model">
              {profileOf(c) ? profileOf(c)!.name : (AI_NAMES[c.provider] ?? c.provider)}
              {!profileOf(c) && <span className="room-member-sub"> · {nameOf(c)}</span>}
            </span>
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
          className={`room-models-menu${atEnd ? ' at-end' : ''}`}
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
                        pickModel(m, o);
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
          {m.guest !== undefined && <p className="room-model-note">Used in every huddle until you change it.</p>}
          {m.provider === 'claude' && m.guest === undefined && (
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

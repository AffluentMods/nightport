// Usage limits page (Settings -> Usage limits).
// Answers one calm question: "Do I want to cap how much of my plans a project may use?"
// Everything here is optional. Main-process role/routing code is left untouched until decided.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  PROVIDER_NAMES,
  type BudgetTierId,
  type BudgetWindow,
  type LimitPolicy,
  type OrchestratorState,
  type ProviderId,
  type ProviderStatus,
  type ProviderTierView,
  type SubOrchestrator,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { Icon } from './Icon';
import { SettingsGroup } from './SettingsKit';
import './limits.css';
import { useLoadingPhase } from './loadingPhase';
import { createBusyDebouncer } from './needsYouLogic';
import { Select } from './Select';

const PLAN_SIZE_LABEL: Record<BudgetTierId, string> = {
  tier_20: 'About $20 a month',
  tier_100: 'About $100 a month',
  tier_200: 'About $200 a month',
  api_usd: 'API key, monthly cap',
  ollama_local: 'Local, free',
  custom: 'Custom',
};

const WINDOW_LABEL: Record<BudgetWindow, string> = {
  five_hour: 'Last 5 hours',
  weekly: 'Last 7 days',
  monthly: 'This month',
};

const WINDOW_SHORT: Record<BudgetWindow, string> = {
  five_hour: '5 hours',
  weekly: '7 days',
  monthly: 'this month',
};

const POLICY_OPTIONS: readonly { id: 'pause' | 'downgrade_effort'; label: string }[] = [
  { id: 'pause', label: 'Pause the project' },
  { id: 'downgrade_effort', label: 'Lower the effort' },
];

const PLAN_NAMES: Partial<Record<ProviderId, string>> = {
  api: 'API key models',
  'claude-api': 'Claude (API key)',
};

export function planDisplayName(p: ProviderId): string {
  return PLAN_NAMES[p] ?? PROVIDER_NAMES[p] ?? p;
}

export interface ConnectedPlanContext {
  connected: readonly ProviderId[];
  statuses?: readonly ProviderStatus[];
  hasClaudeApiKey: boolean;
  hasApiKeyConnection: boolean;
}

/** Keeps only plans the person actually has connected; API key rows appear only when a key is saved. */
export function visiblePlans(plans: readonly ProviderTierView[], ctx: ConnectedPlanContext): ProviderTierView[] {
  const connectedSet = new Set<ProviderId>(ctx.connected);
  const statusById = new Map<ProviderId, ProviderStatus>((ctx.statuses ?? []).map((s) => [s.id, s]));
  return plans.filter((p) => {
    if (p.provider === 'claude-api') return ctx.hasClaudeApiKey;
    if (p.provider === 'api') return ctx.hasApiKeyConnection;
    if (!connectedSet.has(p.provider)) return false;
    const st = statusById.get(p.provider);
    if (st && (!st.ok || st.unused)) return false;
    return true;
  });
}

/** True when a project has any combined or per-model percentage limit set. */
export function projectHasLimit(project: Pick<SubOrchestrator, 'budget'>): boolean {
  const b = project.budget;
  if (b.globalMaxPercent !== null) return true;
  return Object.values(b.perProvider).some((v) => typeof v === 'number');
}

/** Plain-language sentence describing a project's limit for its list row. */
export function describeProjectLimit(project: Pick<SubOrchestrator, 'budget'>): string {
  const b = project.budget;
  const perEntries = (Object.entries(b.perProvider) as [ProviderId, number | undefined][]).filter(
    (entry): entry is [ProviderId, number] => typeof entry[1] === 'number',
  );
  if (b.globalMaxPercent === null && perEntries.length === 0) return 'No limit';

  const verb = b.onLimitReached === 'downgrade_effort' ? 'Lowers effort at' : 'Stops at';
  const parts: string[] = [];
  if (b.globalMaxPercent !== null) parts.push(`${b.globalMaxPercent}% of all plans`);
  for (const [prov, pct] of perEntries) {
    parts.push(`${pct}% of ${planDisplayName(prov)}`);
  }
  return `${verb} ${parts.join(', ')}, counted over ${WINDOW_SHORT[b.windowKind]}`;
}

export interface LimitDraft {
  globalPercent: string;
  windowKind: BudgetWindow;
  onLimitReached: 'pause' | 'downgrade_effort';
  perProvider: Record<string, string>;
  paused: boolean;
}

export interface ParsedLimitDraft {
  globalMaxPercent: number | null;
  windowKind: BudgetWindow;
  onLimitReached: LimitPolicy;
  perProvider: Partial<Record<ProviderId, number>>;
  paused: boolean;
}

/** Validates the dialog form fields and returns either parsed values or a plain error sentence. */
export function validateLimitDraft(
  draft: LimitDraft,
  meteredProviders: readonly ProviderId[],
): { ok: true; value: ParsedLimitDraft } | { ok: false; error: string } {
  const parsePct = (raw: string, label: string): { ok: true; value: number | null } | { ok: false; error: string } => {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: true, value: null };
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n < 1 || n > 100) {
      return { ok: false, error: `${label} must be a number between 1 and 100.` };
    }
    return { ok: true, value: Math.round(n * 10) / 10 };
  };

  const globalRes = parsePct(draft.globalPercent, 'The combined plan limit');
  if (!globalRes.ok) return globalRes;

  const per: Partial<Record<ProviderId, number>> = {};
  for (const p of meteredProviders) {
    const res = parsePct(draft.perProvider[p] ?? '', `The limit for ${planDisplayName(p)}`);
    if (!res.ok) return res;
    if (res.value !== null) per[p] = res.value;
  }

  return {
    ok: true,
    value: {
      globalMaxPercent: globalRes.value,
      windowKind: draft.windowKind,
      onLimitReached: draft.onLimitReached,
      perProvider: per,
      paused: draft.paused,
    },
  };
}

function UsageMeter({ percent, label }: { percent: number | null; label: string }) {
  const clamped = percent === null ? 0 : Math.min(100, Math.max(0, Math.round(percent)));
  const tone = percent !== null && percent >= 95 ? 'full' : percent !== null && percent >= 80 ? 'high' : '';
  return (
    <div className="ul-meter-wrap">
      <div
        className={`ul-meter ${tone}`}
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
      >
        <span style={{ width: `${clamped}%` }} />
      </div>
      <span className="ul-meter-value">{percent === null ? 'Unlimited' : `${clamped}%`}</span>
    </div>
  );
}

function PlanRow({
  reportedName,
  plan,
  onChanged,
  onError,
}: {
  reportedName?: string | null;
  plan: ProviderTierView;
  onChanged(): void;
  onError(message: string): void;
}) {
  const idPrefix = useId();
  const [cap, setCap] = useState(plan.monthlyUsdCap === null ? '' : String(plan.monthlyUsdCap));
  useEffect(() => setCap(plan.monthlyUsdCap === null ? '' : String(plan.monthlyUsdCap)), [plan.monthlyUsdCap]);

  const update = (tierId: BudgetTierId, monthlyUsdCap?: number | null) => {
    void unwrap(
      api.budgets.setTier({
        provider: plan.provider,
        tierId,
        ...(monthlyUsdCap === undefined ? {} : { monthlyUsdCap }),
      }),
    )
      .then(onChanged)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  };

  const isApiUsd = plan.tierId === 'api_usd';
  const name = planDisplayName(plan.provider);

  return (
    <div className="set-row ul-plan-row" data-testid={`limit-plan-${plan.provider}`}>
      <label className="set-row-label ul-plan-name" htmlFor={`${idPrefix}-size`}>
        {name}
      </label>
      <div className="ul-plan-controls">
        {isApiUsd && (
          <input
            className="text-input ul-cap-input"
            type="number"
            min={0}
            step={1}
            placeholder="$ cap"
            aria-label={`${name} monthly dollar cap`}
            value={cap}
            onChange={(e) => setCap(e.target.value)}
            onBlur={() => update('api_usd', cap.trim() === '' ? null : Math.max(0, Number(cap) || 0))}
            data-testid={`limit-plan-cap-${plan.provider}`}
          />
        )}
        <Select
          id={`${idPrefix}-size`}
          className="text-input ul-plan-select"
          value={plan.tierId}
          onChange={(e) => update(e.target.value as BudgetTierId)}
          data-testid={`limit-plan-select-${plan.provider}`}
        >
          {(Object.keys(PLAN_SIZE_LABEL) as BudgetTierId[]).map((id) => (
            <option key={id} value={id}>
              {id === plan.tierId && reportedName
                ? `${reportedName[0]!.toUpperCase()}${reportedName.slice(1)} plan, counted as ${PLAN_SIZE_LABEL[id].toLowerCase()}`
                : PLAN_SIZE_LABEL[id]}
            </option>
          ))}
        </Select>
        <UsageMeter percent={plan.projectedPercent} label={`${name} plan usage`} />
      </div>
    </div>
  );
}

function LimitDialog({
  project,
  meteredProviders,
  onSaved,
  onClose,
}: {
  project: SubOrchestrator;
  meteredProviders: readonly ProviderId[];
  onSaved(): void;
  onClose(): void;
}) {
  const rec = useRedactor();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const idPrefix = useId();
  const b = project.budget;
  const hasExisting = projectHasLimit(project) || b.paused;

  const [globalPercent, setGlobalPercent] = useState(b.globalMaxPercent === null ? '' : String(b.globalMaxPercent));
  const [windowKind, setWindowKind] = useState<BudgetWindow>(b.windowKind);
  const [onLimitReached, setOnLimitReached] = useState<'pause' | 'downgrade_effort'>(
    b.onLimitReached === 'downgrade_effort' ? 'downgrade_effort' : 'pause',
  );
  const [perProvider, setPerProvider] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(b.perProvider).map(([k, v]) => [k, String(v)])),
  );
  const [paused, setPaused] = useState(b.paused);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const el = dialogRef.current;
    if (el && !el.open) el.showModal();
    return () => {
      if (el?.open) el.close();
    };
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);

    const parsed = validateLimitDraft(
      { globalPercent, windowKind, onLimitReached, perProvider, paused },
      meteredProviders,
    );
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }

    setBusy(true);
    try {
      await unwrap(
        api.budgets.setGame({
          gameId: project.gameId,
          windowKind: parsed.value.windowKind,
          globalMaxPercent: parsed.value.globalMaxPercent,
          perProvider: parsed.value.perProvider,
          onLimitReached: parsed.value.onLimitReached,
        }),
      );
      if (parsed.value.paused !== b.paused) {
        await unwrap(api.orchestrator.setPaused({ gameId: project.gameId, paused: parsed.value.paused }));
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await unwrap(
        api.budgets.setGame({
          gameId: project.gameId,
          windowKind: 'weekly',
          globalMaxPercent: null,
          perProvider: {},
          onLimitReached: 'pause',
        }),
      );
      if (b.paused) {
        await unwrap(api.orchestrator.setPaused({ gameId: project.gameId, paused: false }));
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog ul-dialog"
      aria-labelledby={`${idPrefix}-title`}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current && !busy) onClose();
      }}
      data-testid="limit-dialog"
    >
      <form className="modal-card ul-dialog-card" noValidate onSubmit={(e) => void handleSave(e)}>
        <header className="modal-head">
          <div>
            <h2 id={`${idPrefix}-title`}>Limit for {rec.name(project.gameName)}</h2>
            <p className="muted">Leave blank if you do not want a combined cap.</p>
          </div>
          <button
            type="button"
            className="ghost small icon-only"
            aria-label="Close limit dialog"
            disabled={busy}
            onClick={onClose}
            data-testid="limit-dialog-close"
          >
            <Icon name="x" size={16} />
          </button>
        </header>

        <div className="ul-dialog-fields">
          <div className="ul-field">
            <label htmlFor={`${idPrefix}-global`}>Stop at</label>
            <div className="ul-inline-unit">
              <input
                id={`${idPrefix}-global`}
                className="text-input ul-pct-input"
                type="number"
                min={1}
                max={100}
                step={1}
                placeholder="No cap"
                value={globalPercent}
                onChange={(e) => {
                  setGlobalPercent(e.target.value);
                  if (error) setError(null);
                }}
                data-testid="limit-input-global"
              />
              <span className="muted">% of all my plans</span>
            </div>
          </div>

          <div className="ul-field">
            <label htmlFor={`${idPrefix}-window`}>Counted over</label>
            <Select
              id={`${idPrefix}-window`}
              className="text-input"
              value={windowKind}
              onChange={(e) => {
                setWindowKind(e.target.value as BudgetWindow);
                if (error) setError(null);
              }}
              data-testid="limit-input-window"
            >
              {(Object.keys(WINDOW_LABEL) as BudgetWindow[]).map((w) => (
                <option key={w} value={w}>
                  {WINDOW_LABEL[w]}
                </option>
              ))}
            </Select>
          </div>

          <div className="ul-field">
            <label htmlFor={`${idPrefix}-policy`}>When it gets there</label>
            <Select
              id={`${idPrefix}-policy`}
              className="text-input"
              value={onLimitReached}
              onChange={(e) => {
                setOnLimitReached(e.target.value as 'pause' | 'downgrade_effort');
                if (error) setError(null);
              }}
              data-testid="limit-input-policy"
            >
              {POLICY_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </div>

          {meteredProviders.length > 0 && (
            <details className="ul-disclosure" data-testid="limit-per-model-details">
              <summary>Limit each model separately</summary>
              <div className="ul-per-model-grid">
                {meteredProviders.map((p) => (
                  <div className="ul-field" key={p}>
                    <label htmlFor={`${idPrefix}-p-${p}`}>{planDisplayName(p)}</label>
                    <div className="ul-inline-unit">
                      <input
                        id={`${idPrefix}-p-${p}`}
                        className="text-input ul-pct-input"
                        type="number"
                        min={1}
                        max={100}
                        step={1}
                        placeholder="No cap"
                        value={perProvider[p] ?? ''}
                        onChange={(e) => {
                          setPerProvider((cur) => ({ ...cur, [p]: e.target.value }));
                          if (error) setError(null);
                        }}
                        data-testid={`limit-input-${p}`}
                      />
                      <span className="muted">%</span>
                    </div>
                  </div>
                ))}
              </div>
            </details>
          )}

          <label className="ul-checkbox-row">
            <input
              type="checkbox"
              checked={paused}
              onChange={(e) => {
                setPaused(e.target.checked);
                if (error) setError(null);
              }}
              data-testid="limit-input-paused"
            />
            <span>Pause this project now</span>
          </label>
        </div>

        {error && (
          <p className="ul-error-text" role="alert" data-testid="limit-dialog-error">
            {error}
          </p>
        )}

        <footer className="modal-foot ul-dialog-foot">
          {hasExisting && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void handleRemove()}
              data-testid="limit-remove-btn"
            >
              Remove limit
            </button>
          )}
          <span className="ul-spacer" />
          <button type="button" className="secondary" disabled={busy} onClick={onClose} data-testid="limit-cancel-btn">
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy} data-testid="limit-save-btn">
            {busy ? 'Saving...' : 'Save limit'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

/**
 * What the page shows. Who is signed in is read only when asked for (null: not asked, or no answer):
 * that starts each AI's own program, and the rest starts none. Those can take seconds, so the numbers are
 * read after them: read before, they would put back what a turn that ended meanwhile had already changed.
 */
export async function readLimits(signIns: boolean) {
  const statuses = signIns ? await api.providers.status().catch(() => null) : null;
  const [plans, state, settings, connections] = await Promise.all([
    unwrap(api.budgets.tiers()),
    unwrap(api.orchestrator.state()),
    api.settings.get().catch(() => null),
    api.connections.list().catch(() => null),
  ]);
  return {
    plans,
    state,
    hasClaudeApiKey: settings?.ok ? Boolean(settings.data.apiKeys.tier2) : null,
    hasApiKeyConnection: connections?.ok ? connections.data.some((c) => c.hasKey && c.kind !== 'ollama') : null,
    statuses: statuses?.ok ? statuses.data : null,
  };
}

/** Calls `reload` after a chat's turn ends, once for turns that end together, until stopped. */
export function onTurnsEnded(reload: () => void): () => void {
  const soon = createBusyDebouncer(reload);
  const off = api.chats.onEvent(({ event }) => {
    if (event.kind === 'busy' && !event.busy) soon.trigger();
  });
  return () => {
    off();
    soon.cancel();
  };
}

export function UsageLimitsPane({
  settingsOpen = false,
  onError,
}: {
  /** Settings is open over this page: sign-ins changed there show once it closes. */
  settingsOpen?: boolean;
  onError(message: string): void;
}) {
  const rec = useRedactor();
  const [claudePlan, setClaudePlan] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void api.usage
      .plan({ refresh: false })
      .then((r) => {
        if (live && r.ok) setClaudePlan(r.data.plan);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const [plans, setPlans] = useState<ProviderTierView[]>([]);
  const [state, setState] = useState<OrchestratorState | null>(null);
  const [statuses, setStatuses] = useState<ProviderStatus[]>([]);
  const [hasClaudeApiKey, setHasClaudeApiKey] = useState(false);
  const [hasApiKeyConnection, setHasApiKeyConnection] = useState(false);

  const [loading, setLoading] = useState(true);

  const loadingPhase = useLoadingPhase(loading);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [resumingId, setResumingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const load = useCallback(
    async (showSpinner = false, signIns = showSpinner) => {
      if (showSpinner) setLoading(true);
      setLoadError(null);
      try {
        const now = await readLimits(signIns);
        setPlans(now.plans);
        setState(now.state);
        if (now.hasClaudeApiKey !== null) setHasClaudeApiKey(now.hasClaudeApiKey);
        if (now.hasApiKeyConnection !== null) setHasApiKeyConnection(now.hasApiKeyConnection);
        if (now.statuses) setStatuses(now.statuses);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setLoadError(msg);
        onError(msg);
      } finally {
        // A turn that ends during the first load doesn't show the page before that load is done.
        if (showSpinner) setLoading(false);
      }
    },
    [onError],
  );

  useEffect(() => {
    void load(true);
    return onTurnsEnded(() => void load());
  }, [load]);

  const wasOpen = useRef(settingsOpen);
  useEffect(() => {
    if (wasOpen.current && !settingsOpen) void load(false, true);
    wasOpen.current = settingsOpen;
  }, [load, settingsOpen]);

  const shownPlans = useMemo(
    () =>
      visiblePlans(plans, {
        connected: state?.connected ?? [],
        statuses,
        hasClaudeApiKey,
        hasApiKeyConnection,
      }),
    [plans, state?.connected, statuses, hasClaudeApiKey, hasApiKeyConnection],
  );

  const meteredProviders = useMemo(
    () => shownPlans.filter((p) => p.tierId !== 'ollama_local').map((p) => p.provider),
    [shownPlans],
  );

  const anyUncalibrated = useMemo(
    () => shownPlans.some((p) => p.tierId !== 'ollama_local' && p.tierId !== 'api_usd' && !p.calibrated),
    [shownPlans],
  );

  const editingProject = useMemo(
    () => (editingId ? (state?.games.find((g) => g.gameId === editingId) ?? null) : null),
    [editingId, state?.games],
  );

  const handleRecheck = async () => {
    setChecking(true);
    try {
      const refreshed = await unwrap(api.budgets.recheck({}));
      setPlans(refreshed);
      await load(false, true);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
    }
  };

  const handleResume = async (projectId: string) => {
    setResumingId(projectId);
    try {
      await unwrap(api.orchestrator.setPaused({ gameId: projectId, paused: false }));
      await load(false);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setResumingId(null);
    }
  };

  return (
    <section className="settings ul-page" data-testid="usage-limits-pane">
      <div className="page">
        <h1>Usage limits</h1>
        <p className="page-intro">
          Nothing here is required. Set a limit only if you want a project to stop or slow down before it uses too much
          of your plans.
        </p>

        {loadingPhase === 'loader' && (
          <div className="set-card ul-state-card" data-testid="usage-limits-loading">
            <p className="muted">Loading your plans and project limits...</p>
          </div>
        )}

        {loadingPhase === 'ready' && loadError && (
          <div className="set-card ul-state-card" role="alert" data-testid="usage-limits-error">
            <p className="ul-error-text">{loadError}</p>
            <div>
              <button type="button" className="secondary small" onClick={() => void load(true)}>
                Retry loading
              </button>
            </div>
          </div>
        )}

        {loadingPhase === 'ready' && !loadError && (
          <>
            <SettingsGroup
              title="Your plans"
              actions={
                <button
                  type="button"
                  className="secondary small"
                  disabled={checking}
                  onClick={() => void handleRecheck()}
                  data-testid="limits-recheck"
                >
                  <Icon name="refresh" size={13} />
                  {checking ? 'Checking...' : 'Re-check usage'}
                </button>
              }
              testId="limits-plans-group"
            >
              {shownPlans.length === 0 ? (
                <div className="ul-empty-row muted" data-testid="limits-no-plans">
                  No plans connected yet. Connect an AI in Settings to track plan usage here.
                </div>
              ) : (
                shownPlans.map((p) => (
                  <PlanRow
                    key={p.provider}
                    plan={p}
                    reportedName={p.provider === 'claude' ? claudePlan : null}
                    onChanged={() => void load(false)}
                    onError={onError}
                  />
                ))
              )}
            </SettingsGroup>
            {shownPlans.length > 0 && (
              <p className="ul-card-footnote muted" data-testid="limits-plans-footnote">
                {anyUncalibrated
                  ? 'Nightport estimates usage from these chats until your provider reports it.'
                  : 'Between provider checks, Nightport estimates usage from these chats.'}
              </p>
            )}

            <SettingsGroup title="Project limits" testId="limits-projects-group">
              {!state || state.games.length === 0 ? (
                <div className="ul-empty-row muted" data-testid="limits-empty-projects">
                  No projects yet. Add one on Home, then you can set a limit for it here.
                </div>
              ) : (
                state.games.map((proj) => {
                  const hasLimit = projectHasLimit(proj);
                  const paused = proj.budget.paused || proj.status === 'paused';
                  const used = Math.round(proj.usage.globalPercent);
                  return (
                    <div
                      key={proj.gameId}
                      className="set-row ul-project-row"
                      data-testid={`limit-project-${proj.gameId}`}
                      data-paused={paused ? 'true' : 'false'}
                    >
                      <div className="set-row-text">
                        <div className="ul-project-head">
                          <span className="set-row-label">{rec.name(proj.gameName)}</span>
                          {paused && (
                            <span className="badge ul-badge-paused" data-testid={`limit-paused-badge-${proj.gameId}`}>
                              Paused
                            </span>
                          )}
                        </div>
                        <div className="set-row-hint">
                          {describeProjectLimit(proj)} · {used}% used
                        </div>
                      </div>
                      <div className="ul-project-actions">
                        {paused && (
                          <button
                            type="button"
                            className="secondary small"
                            disabled={resumingId === proj.gameId}
                            onClick={() => void handleResume(proj.gameId)}
                            data-testid={`limit-resume-${proj.gameId}`}
                          >
                            {resumingId === proj.gameId ? 'Resuming...' : 'Resume project'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="secondary small"
                          onClick={() => setEditingId(proj.gameId)}
                          data-testid={`limit-edit-${proj.gameId}`}
                        >
                          {hasLimit ? 'Change limit' : 'Set a limit'}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </SettingsGroup>
          </>
        )}

        {editingProject && (
          <LimitDialog
            project={editingProject}
            meteredProviders={meteredProviders}
            onSaved={() => void load(false)}
            onClose={() => setEditingId(null)}
          />
        )}
      </div>
    </section>
  );
}

/** Backwards-compatible alias while Settings navigation is wired. */
export { UsageLimitsPane as OrchestratorPane };

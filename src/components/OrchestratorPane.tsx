// Limits for each project, opened from Plans and usage: how much of my plans a project may use, if I want a limit at
// all. The plans are the same names and numbers as on Plans and usage.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  BudgetWindow,
  LimitPolicy,
  OrchestratorState,
  ProviderId,
  SubOrchestrator,
  UsageReport,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { aiName, PlanRows, plansShown, usePlans } from '../settings/plans';
import { Icon } from './Icon';
import { SettingsGroup } from './SettingsKit';
import './limits.css';
import { useLoadingPhase } from './loadingPhase';
import { createBusyDebouncer } from './needsYouLogic';
import { Select } from './Select';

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

const WINDOW_IN: Record<BudgetWindow, string> = {
  five_hour: 'in the last 5 hours',
  weekly: 'in the last 7 days',
  monthly: 'this month',
};

const POLICY_OPTIONS: readonly { id: 'pause' | 'downgrade_effort'; label: string }[] = [
  { id: 'pause', label: 'Pause the project' },
  { id: 'downgrade_effort', label: 'Lower the effort' },
];

const PLAN_NAMES: Partial<Record<ProviderId, string>> = {
  api: 'AIs on a key',
  'claude-api': 'Claude with a key',
};

export function planDisplayName(p: ProviderId): string {
  return PLAN_NAMES[p] ?? aiName(p) ?? p;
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
  onBack,
  onError,
}: {
  /** Settings is open over this page: sign-ins changed there show once it closes. */
  settingsOpen?: boolean;
  /** To Plans and usage, where this page is opened from. */
  onBack(): void;
  onError(message: string): void;
}) {
  const rec = useRedactor();
  const { accounts, plans, checking, check } = usePlans();
  const [state, setState] = useState<OrchestratorState | null>(null);
  const [report, setReport] = useState<UsageReport | null>(null);
  const [loading, setLoading] = useState(true);
  const loadingPhase = useLoadingPhase(loading);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [resumingId, setResumingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const load = useCallback(
    async (showSpinner = false) => {
      if (showSpinner) setLoading(true);
      setLoadError(null);
      try {
        // What answered this month says which AIs are mine; without it, the ones that say how much is left do.
        const [now, month] = await Promise.all([
          unwrap(api.orchestrator.state()),
          unwrap(api.usage.report()).catch(() => null),
        ]);
        setState(now);
        if (month) setReport(month);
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
    if (wasOpen.current && !settingsOpen) {
      void load();
      check(false);
    }
    wasOpen.current = settingsOpen;
  }, [load, check, settingsOpen]);

  const shownPlans = useMemo(
    () =>
      plansShown(
        accounts,
        plans,
        new Set<string>(report?.periods.find((x) => x.key === 'month')?.rows.map((x) => x.provider) ?? []),
      ),
    [accounts, plans, report],
  );

  const editingProject = useMemo(
    () => (editingId ? (state?.games.find((g) => g.gameId === editingId) ?? null) : null),
    [editingId, state?.games],
  );
  // The plans on this page, and whatever this project has a limit for already, so it can be changed.
  const meteredProviders = useMemo(
    () => [
      ...new Set([
        ...shownPlans.map((a) => a.provider),
        ...(Object.keys(editingProject?.budget.perProvider ?? {}) as ProviderId[]),
      ]),
    ],
    [shownPlans, editingProject],
  );

  const handleRecheck = () => {
    check(true);
    // The share of each project is worked out from the same readings.
    unwrap(api.budgets.recheck({}))
      .then(() => load())
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  };

  const handleResume = async (projectId: string) => {
    setResumingId(projectId);
    try {
      await unwrap(api.orchestrator.setPaused({ gameId: projectId, paused: false }));
      await load();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setResumingId(null);
    }
  };

  return (
    <section className="settings ul-page" data-testid="usage-limits-pane">
      <div className="page">
        <button type="button" className="ghost small ul-back" onClick={onBack} data-testid="limits-back">
          <Icon name="chevronLeft" size={14} />
          Back to plans and usage
        </button>
        <h1>Limits for each project</h1>
        <p className="page-intro">
          You need no limits here. Set one only if a project should stop or slow down before it uses too much of your
          plans.
        </p>

        {loadingPhase === 'loader' && (
          <div className="set-card ul-state-card" data-testid="usage-limits-loading">
            <p className="muted">Loading your projects and their limits.</p>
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
            <SettingsGroup title="Your projects" testId="limits-projects-group">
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
                          {describeProjectLimit(proj)}. Used about {used}% of your plans{' '}
                          {WINDOW_IN[proj.budget.windowKind]}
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

            <SettingsGroup
              title="Your plans"
              actions={
                <button
                  type="button"
                  className="secondary small"
                  disabled={checking}
                  onClick={handleRecheck}
                  data-testid="limits-recheck"
                >
                  <Icon name="refresh" size={13} />
                  {checking ? 'Checking' : 'Check again'}
                </button>
              }
              testId="limits-plans-group"
            >
              <PlanRows accounts={shownPlans} plans={plans} />
            </SettingsGroup>
            <p className="ul-card-footnote muted" data-testid="limits-plans-footnote">
              How much a project used is worked out from its chats here, so it is not exact.
            </p>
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

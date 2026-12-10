import { useCallback, useEffect, useState } from 'react';
import {
  EFFORT_LEVELS,
  PROVIDER_IDS,
  PROVIDER_NAMES,
  TASK_DOMAINS,
  type BudgetTierId,
  type BudgetWindow,
  type Chat,
  type EffortLevel,
  type LimitPolicy,
  type ModelRef,
  type OrchestratorRole,
  type OrchestratorState,
  type ProviderId,
  type ProviderTierView,
  type RoleAssignment,
  type SubOrchestrator,
  type TaskDomain,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { Icon } from './Icon';
import { SettingRow, SettingsGroup } from './SettingsKit';

// The Orchestrator page: which plan each provider is on and where its usage stands, each game's
// budget and routed team, the specialist roles, and the ranked order of models per kind of task.
// Routing picks who does the work. It never allows a tool: every card still asks.

const TIER_LABEL: Record<BudgetTierId, string> = {
  tier_20: '$20 plan',
  tier_100: '$100 plan',
  tier_200: '$200 plan',
  api_usd: 'API key, monthly cap',
  ollama_local: 'Local, free',
  custom: 'Custom',
};
const WINDOW_LABEL: Record<BudgetWindow, string> = {
  five_hour: 'Last 5 hours',
  weekly: 'Last 7 days',
  monthly: 'This month',
};
const POLICY_OPTIONS: { id: LimitPolicy; label: string }[] = [
  { id: 'pause', label: 'Pause' },
  { id: 'downgrade_effort', label: 'Lower effort, then pause' },
];
const DOMAIN_LABEL: Record<TaskDomain, string> = {
  coding: 'Coding',
  architecture: 'Architecture',
  ui_vision: 'UI and vision',
  art_3d: '3D art',
  audio: 'Audio',
  playtest: 'Playtest',
  security_review: 'Security review',
  boilerplate: 'Boilerplate',
};
const STATUS_LABEL: Record<SubOrchestrator['status'], string> = {
  idle: 'No goal yet',
  active: 'Working',
  paused: 'Paused',
  blocked: 'Blocked by its budget',
};

const OWN_NAMES: Partial<Record<ProviderId, string>> = {
  api: 'API key models',
  'claude-api': 'Claude (API key)',
};
const name = (p: ProviderId) => OWN_NAMES[p] ?? PROVIDER_NAMES[p] ?? p;
const millions = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`);
const report = (onError: (m: string) => void) => (e: unknown) => onError(e instanceof Error ? e.message : String(e));

function Meter({ percent, limit, testId }: { percent: number | null; limit?: number | null; testId?: string }) {
  const p = percent ?? 0;
  const over = limit !== undefined && limit !== null && p >= limit;
  return (
    <div className="orch-meter" data-testid={testId}>
      <div
        className={`orch-meter-bar ${over ? 'over' : p >= 80 ? 'high' : ''}`}
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={p}
      >
        <span style={{ width: `${Math.min(100, p)}%` }} />
        {limit !== undefined && limit !== null && <i style={{ left: `${Math.min(100, limit)}%` }} />}
      </div>
      <span className="orch-meter-text">{percent === null ? 'No limit' : `${p}%`}</span>
    </div>
  );
}

export function OrchestratorPane({ onError }: { onError(message: string): void }) {
  const [tiers, setTiers] = useState<ProviderTierView[]>([]);
  const [state, setState] = useState<OrchestratorState | null>(null);
  const [checking, setChecking] = useState(false);
  const fail = report(onError);

  const load = useCallback(() => {
    unwrap(api.budgets.tiers()).then(setTiers).catch(report(onError));
    unwrap(api.orchestrator.state()).then(setState).catch(report(onError));
  }, [onError]);

  useEffect(() => {
    load();
    // Usage moves as turns end: the page follows.
    return api.chats.onEvent(({ event }) => {
      if (event.kind === 'busy' && !event.busy) load();
    });
  }, [load]);

  const recheck = () => {
    setChecking(true);
    unwrap(api.budgets.recheck({}))
      .then(setTiers)
      .catch(fail)
      .finally(() => {
        setChecking(false);
        load();
      });
  };

  return (
    <section className="settings orchestrator" data-testid="orchestrator-pane">
      <div className="page">
        <h1>Team routing</h1>
        <p className="page-intro">
          Give each project a goal and a share of your plans. Nightport picks which model takes each role inside that
          share. Every tool that asks for your OK still asks.
        </p>

        <SettingsGroup
          title="Plans and pacing"
          description="Tokens are counted locally after every turn. Your real usage is checked again each time enough of them have gone by, and the percent is corrected."
          actions={
            <button
              type="button"
              className="secondary"
              disabled={checking}
              onClick={recheck}
              data-testid="budgets-recheck"
            >
              <Icon name="refresh" size={14} />
              {checking ? 'Checking' : 'Re-check usage'}
            </button>
          }
          testId="orch-tiers"
        >
          {tiers.map((t) => (
            <TierRow key={t.provider} tier={t} onChanged={load} onError={onError} />
          ))}
        </SettingsGroup>

        <SettingsGroup
          title="Projects"
          description="One routing plan per project. A project at its limit pauses or lowers effort, as you choose."
          bare
          testId="orch-games"
        >
          {state && state.games.length === 0 && (
            <div className="set-card">
              <p className="muted orch-empty">No projects yet. Add a project folder in the sidebar, then give it a goal here.</p>
            </div>
          )}
          {state?.games.map((g) => (
            <GameCard key={g.gameId} game={g} connected={state.connected} onChanged={load} onError={onError} />
          ))}
        </SettingsGroup>

        {state && <RolesGroup state={state} onChanged={load} onError={onError} />}
        {state && <MatrixGroup state={state} onChanged={load} onError={onError} />}
      </div>
    </section>
  );
}

function TierRow({
  tier,
  onChanged,
  onError,
}: {
  tier: ProviderTierView;
  onChanged(): void;
  onError(m: string): void;
}) {
  const [cap, setCap] = useState(tier.monthlyUsdCap === null ? '' : String(tier.monthlyUsdCap));
  useEffect(() => setCap(tier.monthlyUsdCap === null ? '' : String(tier.monthlyUsdCap)), [tier.monthlyUsdCap]);
  const set = (tierId: BudgetTierId, monthlyUsdCap?: number | null) =>
    void unwrap(
      api.budgets.setTier({
        provider: tier.provider,
        tierId,
        ...(monthlyUsdCap === undefined ? {} : { monthlyUsdCap }),
      }),
    )
      .then(onChanged)
      .catch(report(onError));
  const usd = tier.tierId === 'api_usd';
  const hint =
    tier.tierId === 'ollama_local'
      ? 'Runs on this PC. Never limited.'
      : usd
        ? tier.monthlyUsdCap
          ? `Spend this month against $${tier.monthlyUsdCap}.`
          : 'Set a monthly cap to measure spend against.'
        : `${tier.calibrated ? 'Checked against real usage' : 'An estimate until the first check'}. Next check in ${millions(tier.tokensUntilProbe)} tokens.`;
  return (
    <SettingRow label={name(tier.provider)} hint={hint} testId={`tier-${tier.provider}`}>
      <div className="orch-tier">
        <Meter percent={tier.projectedPercent} testId={`tier-meter-${tier.provider}`} />
        {usd && (
          <input
            className="text-input orch-num"
            type="number"
            min={0}
            step={1}
            placeholder="$ cap"
            aria-label={`${name(tier.provider)} monthly cap in dollars`}
            value={cap}
            onChange={(e) => setCap(e.target.value)}
            onBlur={() => set('api_usd', cap.trim() === '' ? null : Math.max(0, Number(cap) || 0))}
            data-testid={`tier-cap-${tier.provider}`}
          />
        )}
        <select
          className="text-input"
          aria-label={`${name(tier.provider)} plan`}
          value={tier.tierId}
          onChange={(e) => set(e.target.value as BudgetTierId)}
          data-testid={`tier-select-${tier.provider}`}
        >
          {(Object.keys(TIER_LABEL) as BudgetTierId[]).map((id) => (
            <option key={id} value={id}>
              {TIER_LABEL[id]}
            </option>
          ))}
        </select>
      </div>
    </SettingRow>
  );
}

function Assignment({ a }: { a: RoleAssignment }) {
  const where =
    a.status === 'assigned' && a.provider
      ? `${name(a.provider)}${a.model ? ` ${a.model}` : ''}${a.effort ? `, ${a.effort}` : ''}`
      : a.status === 'paused'
        ? 'Waiting on the budget'
        : 'No model available';
  return (
    <span
      className={`badge orch-assign ${a.status}`}
      title={a.reasons.join(' ') || undefined}
      data-testid={`assign-${a.roleId}`}
      data-status={a.status}
    >
      <strong>{a.roleName}</strong>
      {where}
      {a.crossModelApplied && <Icon name="shield" size={12} />}
    </span>
  );
}

function GameCard({
  game,
  connected,
  onChanged,
  onError,
}: {
  game: SubOrchestrator;
  connected: ProviderId[];
  onChanged(): void;
  onError(m: string): void;
}) {
  const b = game.budget;
  const [windowKind, setWindowKind] = useState(b.windowKind);
  const [global, setGlobal] = useState(b.globalMaxPercent === null ? '' : String(b.globalMaxPercent));
  const [per, setPer] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(b.perProvider).map(([k, v]) => [k, String(v)])),
  );
  const [policy, setPolicy] = useState<LimitPolicy>(
    b.onLimitReached === 'reroute_fallback' ? 'pause' : b.onLimitReached,
  );
  const [goal, setGoal] = useState('');
  const [projectChats, setProjectChats] = useState<Chat[]>([]);
  const [targetChatId, setTargetChatId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const pid = Number(game.gameId);
    if (!Number.isInteger(pid) || pid <= 0) return;
    void unwrap(api.chats.list({ projectId: pid }))
      .then((list) => {
        setProjectChats(list);
        const lead =
          list.find((c) => c.teamRoleName && /lead/i.test(c.teamRoleName)) ?? list[list.length - 1] ?? null;
        setTargetChatId((prev) => (prev && list.some((c) => c.id === prev) ? prev : (lead?.id ?? null)));
      })
      .catch(() => undefined);
  }, [game.gameId]);
  const fail = report(onError);
  const run = (p: Promise<unknown>) => {
    setBusy(true);
    void p
      .then(onChanged)
      .catch(fail)
      .finally(() => setBusy(false));
  };
  const pct = (s: string) => Math.min(100, Math.max(0, Number(s) || 0));
  const save = () =>
    run(
      unwrap(
        api.budgets.setGame({
          gameId: game.gameId,
          windowKind,
          globalMaxPercent: global.trim() === '' ? null : pct(global),
          perProvider: Object.fromEntries(
            Object.entries(per)
              .filter(([, v]) => v.trim() !== '')
              .map(([k, v]) => [k, pct(v)]),
          ),
          onLimitReached: policy,
        }),
      ),
    );
  const metered = connected.filter((p) => p !== 'ollama');
  return (
    <div className="set-card orch-game" data-testid={`orch-game-${game.gameId}`} data-status={game.status}>
      <div className="orch-game-head">
        <strong>{game.gameName}</strong>
        <span className={`badge orch-status ${game.status}`} data-testid="orch-game-status">
          {STATUS_LABEL[game.status]}
        </span>
        <button
          type="button"
          className="secondary small orch-push"
          disabled={busy}
          onClick={() =>
            run(unwrap(api.orchestrator.setPaused({ gameId: game.gameId, paused: game.status !== 'paused' })))
          }
          data-testid="orch-game-pause"
        >
          <Icon name={game.status === 'paused' ? 'play' : 'pause'} size={13} />
          {game.status === 'paused' ? 'Resume' : 'Pause'}
        </button>
      </div>
      {game.goal && <p className="orch-goal">{game.goal}</p>}

      <div className="orch-usage">
        <span className="small-label">Used across all models, {WINDOW_LABEL[b.windowKind].toLowerCase()}</span>
        <Meter percent={game.usage.globalPercent} limit={b.globalMaxPercent} testId="orch-game-meter" />
      </div>
      {game.usage.providers.length > 0 && (
        <div className="orch-usage-lines small-label">
          {game.usage.providers.map((p) => (
            <span key={p.provider}>
              {name(p.provider)}: {p.percent === null ? 'no limit' : `${p.percent}%`} ({millions(p.weightedTokens)}{' '}
              tokens)
            </span>
          ))}
        </div>
      )}

      <div className="orch-team" data-testid="orch-game-team">
        {game.assignments.map((a) => (
          <Assignment key={a.roleId} a={a} />
        ))}
      </div>

      <div className="orch-budget">
        <label className="orch-field">
          <span>Max of all plans</span>
          <span className="orch-pct">
            <input
              className="text-input orch-num"
              type="number"
              min={0}
              max={100}
              placeholder="none"
              value={global}
              onChange={(e) => setGlobal(e.target.value)}
              data-testid="orch-game-max"
            />
            %
          </span>
        </label>
        {metered.map((p) => (
          <label className="orch-field" key={p}>
            <span>Max of {name(p)}</span>
            <span className="orch-pct">
              <input
                className="text-input orch-num"
                type="number"
                min={0}
                max={100}
                placeholder="none"
                value={per[p] ?? ''}
                onChange={(e) => setPer((cur) => ({ ...cur, [p]: e.target.value }))}
                data-testid={`orch-game-max-${p}`}
              />
              %
            </span>
          </label>
        ))}
        <label className="orch-field">
          <span>Counted over</span>
          <select
            className="text-input"
            value={windowKind}
            onChange={(e) => setWindowKind(e.target.value as BudgetWindow)}
          >
            {(Object.keys(WINDOW_LABEL) as BudgetWindow[]).map((w) => (
              <option key={w} value={w}>
                {WINDOW_LABEL[w]}
              </option>
            ))}
          </select>
        </label>
        <label className="orch-field">
          <span>At the limit</span>
          <select
            className="text-input"
            value={policy}
            onChange={(e) => setPolicy(e.target.value as LimitPolicy)}
            data-testid="orch-game-policy"
          >
            {POLICY_OPTIONS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="secondary" disabled={busy} onClick={save} data-testid="orch-game-save">
          Save budget
        </button>
      </div>

      <div className="orch-delegate">
        {projectChats.length > 0 && (
          <select
            className="text-input orch-target-chat"
            aria-label={`Target chat for ${game.gameName}`}
            value={targetChatId ?? ''}
            onChange={(e) => setTargetChatId(Number(e.target.value) || null)}
            data-testid="orch-game-target"
          >
            {projectChats.map((c) => (
              <option key={c.id} value={c.id}>
                Send to: {c.title}
              </option>
            ))}
          </select>
        )}
        <input
          className="text-input"
          placeholder="A goal for this project. Sent to the chosen chat as your message."
          aria-label={`Goal for ${game.gameName}`}
          value={goal}
          maxLength={8000}
          onChange={(e) => setGoal(e.target.value)}
          data-testid="orch-game-goal"
        />
        <button
          type="button"
          disabled={busy || !goal.trim() || game.status === 'paused'}
          onClick={() =>
            run(
              unwrap(
                api.orchestrator.delegate({
                  gameId: game.gameId,
                  goal,
                  ...(targetChatId ? { chatId: targetChatId } : {}),
                }),
              ).then(() => setGoal('')),
            )
          }
          data-testid="orch-game-delegate"
        >
          <Icon name="send" size={14} />
          Send goal
        </button>
      </div>
    </div>
  );
}

const EMPTY_ROLE = {
  name: '',
  taskDomain: 'coding' as TaskDomain,
  instruction: '',
  defaultProvider: null as ProviderId | null,
  defaultModel: '',
  effort: null as EffortLevel | null,
  allowedMcps: '',
  fallback: [] as ProviderId[],
};

function RolesGroup({
  state,
  onChanged,
  onError,
}: {
  state: OrchestratorState;
  onChanged(): void;
  onError(m: string): void;
}) {
  // undefined: closed. null: a new role. A role: editing it.
  const [editing, setEditing] = useState<OrchestratorRole | null | undefined>(undefined);
  const [draft, setDraft] = useState(EMPTY_ROLE);
  const fail = report(onError);
  const open = (r: OrchestratorRole | null) => {
    setEditing(r);
    setDraft(
      r
        ? {
            name: r.name,
            taskDomain: r.taskDomain,
            instruction: r.instruction,
            defaultProvider: r.defaultProvider,
            defaultModel: r.defaultModel ?? '',
            effort: r.effort,
            allowedMcps: r.allowedMcps.join(', '),
            fallback: r.fallbackChain.map((f) => f.provider),
          }
        : EMPTY_ROLE,
    );
  };
  const save = () =>
    void unwrap(
      api.orchestrator.saveRole({
        ...(editing ? { id: editing.id } : {}),
        name: draft.name,
        taskDomain: draft.taskDomain,
        instruction: draft.instruction,
        defaultProvider: draft.defaultProvider,
        defaultModel: draft.defaultModel.trim() || null,
        effort: draft.effort,
        allowedMcps: draft.allowedMcps
          .split(',')
          .map((m) => m.trim())
          .filter(Boolean),
        fallbackChain: draft.fallback.map((provider) => ({ provider })),
      }),
    )
      .then(() => {
        setEditing(undefined);
        onChanged();
      })
      .catch(fail);
  return (
    <SettingsGroup
      title="Roles"
      description="A role is a job description for a specialist. It grants nothing: permissions stay with each chat and its cards."
      actions={
        <button type="button" className="secondary" onClick={() => open(null)} data-testid="orch-role-add">
          <Icon name="plus" size={14} />
          Add a role
        </button>
      }
      testId="orch-roles"
    >
      {state.roles.map((r) => (
        <SettingRow
          key={r.id}
          label={r.name}
          hint={`${DOMAIN_LABEL[r.taskDomain]}${r.defaultProvider ? `, ${name(r.defaultProvider)}${r.defaultModel ? ` ${r.defaultModel}` : ''}` : ', by the matrix'}${r.effort ? `, ${r.effort} effort` : ''}`}
          testId={`orch-role-${r.id}`}
        >
          <div className="row-actions">
            <button type="button" className="secondary small" onClick={() => open(r)} data-testid="orch-role-edit">
              Edit
            </button>
            {!r.isBuiltin && (
              <button
                type="button"
                className="secondary small danger"
                onClick={() =>
                  void unwrap(api.orchestrator.removeRole({ id: r.id }))
                    .then(onChanged)
                    .catch(fail)
                }
                data-testid="orch-role-remove"
              >
                Remove
              </button>
            )}
          </div>
        </SettingRow>
      ))}
      {editing !== undefined && (
        <div className="orch-role-form" data-testid="orch-role-form">
          <div className="orch-form-grid">
            <label className="orch-field">
              <span>Name</span>
              <input
                className="text-input"
                value={draft.name}
                maxLength={60}
                autoFocus
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                data-testid="orch-role-name"
              />
            </label>
            <label className="orch-field">
              <span>Kind of task</span>
              <select
                className="text-input"
                value={draft.taskDomain}
                onChange={(e) => setDraft({ ...draft, taskDomain: e.target.value as TaskDomain })}
                data-testid="orch-role-domain"
              >
                {TASK_DOMAINS.map((d) => (
                  <option key={d} value={d}>
                    {DOMAIN_LABEL[d]}
                  </option>
                ))}
              </select>
            </label>
            <label className="orch-field">
              <span>Model</span>
              <select
                className="text-input"
                value={draft.defaultProvider ?? ''}
                onChange={(e) => setDraft({ ...draft, defaultProvider: (e.target.value || null) as ProviderId | null })}
              >
                <option value="">Auto-picked</option>
                {PROVIDER_IDS.map((p) => (
                  <option key={p} value={p}>
                    {name(p)}
                  </option>
                ))}
              </select>
            </label>
            <label className="orch-field">
              <span>Model name (optional)</span>
              <input
                className="text-input mono"
                value={draft.defaultModel}
                maxLength={200}
                disabled={!draft.defaultProvider}
                onChange={(e) => setDraft({ ...draft, defaultModel: e.target.value })}
              />
            </label>
            <label className="orch-field">
              <span>Effort</span>
              <select
                className="text-input"
                value={draft.effort ?? ''}
                onChange={(e) => setDraft({ ...draft, effort: (e.target.value || null) as EffortLevel | null })}
              >
                <option value="">The model's own</option>
                {EFFORT_LEVELS.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
            <label className="orch-field">
              <span>MCP servers it uses (names, comma separated)</span>
              <input
                className="text-input mono"
                value={draft.allowedMcps}
                placeholder="android_device, browser"
                onChange={(e) => setDraft({ ...draft, allowedMcps: e.target.value })}
              />
            </label>
          </div>
          <label className="orch-field">
            <span>
              Instruction <span className="muted">{draft.instruction.length} of 1200</span>
            </span>
            <textarea
              className="text-input"
              rows={4}
              maxLength={1200}
              value={draft.instruction}
              onChange={(e) => setDraft({ ...draft, instruction: e.target.value })}
              data-testid="orch-role-instruction"
            />
          </label>
          <RankEditor
            label="Fallbacks, in order"
            ranking={draft.fallback}
            onChange={(fallback) => setDraft({ ...draft, fallback })}
            testId="orch-role-fallback"
          />
          <div className="row-actions">
            <button type="button" disabled={!draft.name.trim()} onClick={save} data-testid="orch-role-save">
              Save role
            </button>
            <button type="button" className="secondary" onClick={() => setEditing(undefined)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </SettingsGroup>
  );
}

/** An ordered list of providers: move up, remove, add. */
function RankEditor({
  label,
  ranking,
  onChange,
  testId,
}: {
  label: string;
  ranking: ProviderId[];
  onChange(next: ProviderId[]): void;
  testId: string;
}) {
  const left = PROVIDER_IDS.filter((p) => !ranking.includes(p));
  return (
    <div className="orch-rank" data-testid={testId}>
      <span className="small-label">{label}</span>
      <div className="orch-rank-list">
        {ranking.length === 0 && <span className="muted">None</span>}
        {ranking.map((p, i) => (
          <span className="badge orch-rank-item" key={p} data-testid={`${testId}-item`}>
            <span className="muted">{i + 1}</span>
            {name(p)}
            {i > 0 && (
              <button
                type="button"
                className="link-button inline"
                title="Move up"
                aria-label={`Move ${name(p)} up`}
                onClick={() => onChange(ranking.map((x, j) => (j === i - 1 ? p : j === i ? ranking[i - 1]! : x)))}
              >
                <Icon name="chevronLeft" size={12} />
              </button>
            )}
            <button
              type="button"
              className="link-button inline"
              title="Remove"
              aria-label={`Remove ${name(p)}`}
              onClick={() => onChange(ranking.filter((x) => x !== p))}
            >
              <Icon name="x" size={12} />
            </button>
          </span>
        ))}
        {left.length > 0 && (
          <select
            className="text-input orch-rank-add"
            aria-label={`Add to ${label}`}
            value=""
            onChange={(e) => e.target.value && onChange([...ranking, e.target.value as ProviderId])}
            data-testid={`${testId}-add`}
          >
            <option value="">Add</option>
            {left.map((p) => (
              <option key={p} value={p}>
                {name(p)}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}

function MatrixGroup({
  state,
  onChanged,
  onError,
}: {
  state: OrchestratorState;
  onChanged(): void;
  onError(m: string): void;
}) {
  const fail = report(onError);
  const set = (taskDomain: TaskDomain, providers: ProviderId[], old: ModelRef[]) =>
    void unwrap(
      api.orchestrator.setMatrix({
        taskDomain,
        // A model name set elsewhere stays with its provider.
        ranking: providers.map((provider) => old.find((r) => r.provider === provider) ?? { provider }),
      }),
    )
      .then(onChanged)
      .catch(fail);
  return (
    <SettingsGroup
      title="Model order per kind of task"
      description="Your ranking. A role with no model of its own goes to the first one here that is connected and inside the project's budget."
      testId="orch-matrix"
    >
      <SettingRow
        label="Review with a different model"
        hint="With two or more model families connected, the security review goes to another family than the one that built the project."
        htmlFor="orch-cross"
      >
        <input
          id="orch-cross"
          type="checkbox"
          className="switch"
          checked={state.crossModelReview}
          onChange={(e) =>
            void unwrap(api.orchestrator.setCrossReview({ on: e.target.checked }))
              .then(onChanged)
              .catch(fail)
          }
          data-testid="orch-cross-review"
        />
      </SettingRow>
      {state.matrix.map((m) => (
        <SettingRow key={m.taskDomain} label={DOMAIN_LABEL[m.taskDomain]} stack testId={`orch-matrix-${m.taskDomain}`}>
          <RankEditor
            label="Ranked"
            ranking={m.ranking.map((r) => r.provider).filter((p, i, a) => a.indexOf(p) === i)}
            onChange={(next) => set(m.taskDomain, next, m.ranking)}
            testId={`orch-rank-${m.taskDomain}`}
          />
        </SettingRow>
      ))}
    </SettingsGroup>
  );
}

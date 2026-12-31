import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  OrchestratorState,
  PlanUsage,
  PlanWindow,
  ProviderId,
  UsagePeriod,
  UsageReport,
  UsageRow,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useProviderAccounts } from '../claudeAccounts';
import { ModelComparison, type ModelPerformanceReport } from './ModelComparison';
import { useRecording, useRedactor } from '../recording';
import { Icon, MODEL_NAMES, ModelIcon } from './Icon';
import { describeProjectLimit, projectHasLimit } from './OrchestratorPane';
import { checkedWords, contextLevel, resetWords } from '../words';
import { isRemote } from '../remote/bridge';
import './usage.css';

const num = (n: number) => n.toLocaleString('en-US');
const money = (n: number) => `$${n.toFixed(n > 0 && n < 0.01 ? 4 : 2)}`;

const PERIOD_WORDS: Record<UsagePeriod['key'], string> = {
  today: 'Today',
  week: 'Last 7 days',
  month: 'This month',
};

const rowName = (r: UsageRow) =>
  r.provider === 'router'
    ? 'Router'
    : r.provider === 'images'
      ? 'Images'
      : r.provider === 'claude'
        ? 'Claude (Claude Code)'
        : r.provider === 'api'
          ? 'API connections'
          : MODEL_NAMES[r.provider];

/** What a row cost, in words: money where money was charged, and who covers it otherwise. */
function CostCell({ r }: { r: UsageRow }) {
  if (r.provider === 'images')
    return r.costUsd > 0 ? (
      <>
        about {money(r.costUsd)}
        <span className="cell-note">Gemini, at Google's prices</span>
      </>
    ) : (
      <>
        Free<span className="cell-note">on this PC</span>
      </>
    );
  if (r.provider === 'claude')
    return (
      <>
        Your plan
        {r.costUsd > 0 && <span className="cell-note">about {money(r.costUsd)} at API prices</span>}
      </>
    );
  if (r.provider === 'claude-api' || r.provider === 'router')
    return r.costUsd > 0 ? (
      <>
        {money(r.costUsd)}
        {!r.exact && <span className="cell-note">partly estimated</span>}
      </>
    ) : (
      <>Free</>
    );
  if (r.provider === 'ollama')
    return (
      <>
        Free<span className="cell-note">on this PC</span>
      </>
    );
  // Any company's API, or a server on this PC: Nightport doesn't know its prices.
  if (r.provider === 'api')
    return (
      <>
        Not counted here<span className="cell-note">whoever runs the connection may charge for it</span>
      </>
    );
  return <>Your plan</>;
}

/** Amber from 80%, red from 95%, as the context ring. */
const level = (pct: number) => ({ ok: '', warn: 'is-warn', danger: 'is-danger' })[contextLevel(pct)];

function LimitBar({ label, pct, detail, testId }: { label: string; pct: number; detail: string; testId: string }) {
  const shown = Math.round(pct);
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
        aria-valuenow={shown}
        aria-valuetext={detail}
      >
        <span className={`limit-fill ${level(pct)}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
    </div>
  );
}

interface Account {
  key: string;
  provider: ProviderId;
  /** null: the AI's own sign-in. */
  id: string | null;
  name: string;
}

const PLAN_OF: Partial<Record<ProviderId, string>> = { claude: 'Claude', codex: 'ChatGPT', gemini: 'Google AI' };

/** Each account that has a plan: who, and how much of each of its windows is used. */
function Accounts({ used }: { used: ReadonlySet<string> }) {
  const r = useRedactor();
  const list = useProviderAccounts();
  const accounts = useMemo<Account[]>(() => {
    const named = (p: ProviderId, all: typeof list): Account[] =>
      (all.length ? all : [{ id: '', builtIn: true, name: '' }]).map((a) => ({
        key: a.builtIn ? p : `${p}-${a.id}`,
        provider: p,
        id: a.builtIn ? null : a.id,
        name: all.length > 1 ? `${MODEL_NAMES[p]} (${r.name(a.name)})` : MODEL_NAMES[p],
      }));
    return [
      ...named(
        'claude',
        list.filter((a) => a.provider === 'claude'),
      ),
      ...named(
        'codex',
        list.filter((a) => a.provider === 'codex'),
      ),
      { key: 'gemini', provider: 'gemini', id: null, name: MODEL_NAMES.gemini },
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
  // An AI that has no plan here and answered nothing this month isn't one of mine.
  const shown = accounts.filter((a) => a.key === 'claude' || plans[a.key]?.available || used.has(a.provider));
  const checked = Math.max(0, ...Object.values(plans).map((p) => p?.checkedAt ?? 0));
  return (
    <section aria-labelledby="usage-plan" data-testid="usage-plan">
      <div className="section-head">
        <h2 id="usage-plan">Accounts</h2>
        <span className="muted" data-testid="plan-checked">
          {checked > 0 && `Read ${checkedWords(checked)}`}
        </span>
        <button
          type="button"
          className="ghost small"
          onClick={() => check(true)}
          disabled={checking}
          data-testid="plan-check"
        >
          <Icon name="refresh" size={13} />
          {checking ? 'Checking' : 'Check now'}
        </button>
      </div>
      <ul className="panel usage-accounts">
        {shown.map((a) => {
          const plan = plans[a.key];
          return (
            <li key={a.key} className="usage-account" data-testid={`usage-account-${a.key}`}>
              <div className="usage-who">
                <ModelIcon provider={a.provider} size={17} account={a.provider === 'claude' ? a.id : undefined} />
                <div>
                  <strong>{a.name}</strong>
                  {plan?.plan && (
                    <span>
                      {PLAN_OF[a.provider]} {plan.plan[0]!.toUpperCase()}
                      {plan.plan.slice(1)}
                    </span>
                  )}
                </div>
              </div>
              <div className="usage-windows">
                {plan === undefined ? (
                  <p>Asking about its plan.</p>
                ) : plan?.available ? (
                  plan.windows.map((w) => (
                    <LimitBar
                      key={w.id}
                      label={w.label}
                      pct={w.usedPercent}
                      detail={windowDetail(w)}
                      testId={`plan-${a.key}-${w.id}`}
                    />
                  ))
                ) : (
                  <p data-testid={`plan-unavailable-${a.key}`}>{plan?.note ?? "It didn't report its limits."}</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const windowDetail = (w: PlanWindow) =>
  [`${Math.round(w.usedPercent)}% used`, resetWords(w.resetsAt)].filter(Boolean).join(', ');

/** What a chat does when its plan is used up. */
function WhenEmpty({ onError }: { onError(m: string): void }) {
  const [value, setValue] = useState<'ask' | 'wait' | null>(null);
  useEffect(() => {
    unwrap(api.settings.get())
      .then((x) => setValue(x.whenPlanEmpty))
      .catch(() => undefined);
  }, []);
  const pick = (next: 'ask' | 'wait') => {
    const before = value;
    setValue(next);
    unwrap(api.settings.setWhenPlanEmpty({ value: next })).catch((e: unknown) => {
      setValue(before);
      onError(e instanceof Error ? e.message : String(e));
    });
  };
  if (value === null) return null;
  const choice = (id: 'ask' | 'wait', title: string, words: string) => (
    <label className="usage-choice">
      <input
        type="radio"
        name="when-plan-empty"
        checked={value === id}
        onChange={() => pick(id)}
        data-testid={`plan-empty-${id}`}
      />
      <span>
        <strong>{title}</strong>
        <span>{words}</span>
      </span>
    </label>
  );
  return (
    <section aria-labelledby="usage-empty">
      <div className="section-head">
        <h2 id="usage-empty">When a plan runs out in a chat</h2>
      </div>
      <div className="usage-empty" role="radiogroup" aria-labelledby="usage-empty">
        {choice('ask', 'Ask me', 'The chat says when the plan is back and offers your other AIs.')}
        {choice('wait', 'Go on by itself', 'The chat waits, and carries on a minute after the plan is back.')}
      </div>
    </section>
  );
}

/** The projects with a limit of their own, and the way to set one. */
function ProjectLimits({ onOpen }: { onOpen(): void }) {
  const r = useRedactor();
  const [state, setState] = useState<OrchestratorState | null>(null);
  useEffect(() => {
    unwrap(api.orchestrator.state())
      .then(setState)
      .catch(() => undefined);
  }, []);
  const limited = state?.games.filter(projectHasLimit) ?? [];
  return (
    <section aria-labelledby="usage-projects" data-testid="usage-projects">
      <div className="section-head">
        <h2 id="usage-projects">Project limits</h2>
        <button type="button" className="secondary small" onClick={onOpen} data-testid="usage-open-limits">
          {limited.length ? 'Change limits' : 'Set a limit'}
        </button>
      </div>
      {limited.length ? (
        <div className="panel">
          {limited.map((g) => (
            <div key={g.gameId} className="usage-limit-row">
              <div>
                <strong>{r.name(g.gameName)}</strong>
                <span>{describeProjectLimit(g)}</span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">No project has a limit, so any of them can use a whole plan.</p>
      )}
    </section>
  );
}

/** The monthly cap on what Claude may cost through the API. */
function CapField({ cap, onSaved, onError }: { cap: number | null; onSaved(): void; onError(m: string): void }) {
  const [text, setText] = useState(cap === null ? '' : String(cap));
  const usd = text.trim() === '' ? null : Number(text);
  const fine = usd === null || (Number.isFinite(usd) && usd >= 0 && usd <= 100_000);
  const save = () =>
    void unwrap(api.settings.setTier2Cap({ usd }))
      .then(onSaved)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  return (
    <form
      className="usage-cap"
      onSubmit={(e) => {
        e.preventDefault();
        if (fine && usd !== cap) save();
      }}
    >
      <label htmlFor="usage-cap">Monthly cap in dollars</label>
      <input
        id="usage-cap"
        className="text-input"
        inputMode="decimal"
        value={text}
        placeholder="No cap"
        onChange={(e) => setText(e.target.value)}
        aria-invalid={!fine}
        data-testid="usage-cap"
      />
      <button type="submit" className="secondary small" disabled={!fine || usd === cap} data-testid="usage-cap-save">
        Save cap
      </button>
    </form>
  );
}

/** One usage counter for every model (11.4). */
export function UsagePane({
  onError,
  onOpenLimits,
}: {
  onError(message: string): void;
  /** Usage limits, where a project's own limit is set. */
  onOpenLimits(): void;
}) {
  const recording = useRecording().state.on;
  const [performance, setPerformance] = useState<ModelPerformanceReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [showPerformance, setShowPerformance] = useState(false);
  useEffect(() => {
    if (recording) setShowPerformance(false);
  }, [recording]);
  async function measure() {
    if (loading) return;
    setLoading(true);
    setShowPerformance(true);
    try {
      setPerformance(await unwrap(api.usage.modelPerformance()));
    } catch (e) {
      setShowPerformance(false);
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }
  const [report, setReport] = useState<UsageReport | null>(null);
  const [period, setPeriod] = useState<UsagePeriod['key']>('today');

  const load = useCallback(() => {
    unwrap(api.usage.report())
      .then(setReport)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  }, [onError]);
  useEffect(() => {
    load();
    // A finished turn changes the numbers.
    return api.chats.onEvent(({ event }) => {
      if ((event.kind === 'busy' && !event.busy) || event.kind === 'usage') load();
    });
  }, [load]);

  const used = useMemo(
    () => new Set<string>(report?.periods.find((x) => x.key === 'month')?.rows.map((x) => x.provider) ?? []),
    [report],
  );
  if (!isRemote && !recording && showPerformance && performance)
    return (
      <>
        <button className="btn" onClick={() => setShowPerformance(false)}>
          Back to usage
        </button>
        <ModelComparison report={performance} onRefresh={measure} />
      </>
    );
  if (!report) return <section className="settings" data-testid="usage-pane" />;
  const p = report.periods.find((x) => x.key === period)!;
  const today = report.periods.find((x) => x.key === 'today')!;
  const { spentUsd, capUsd, hasKey } = report.tier2;
  // Money too, but known to be an estimate, or not known at all: not in the sum.
  const leftOut = [
    ...(p.rows.some((r) => r.provider === 'images' && r.costUsd > 0) ? ['Gemini images'] : []),
    ...(p.rows.some((r) => r.provider === 'api') ? ['chats on API connections'] : []),
  ];
  const lede =
    today.total.messages === 0
      ? 'No model has answered yet today.'
      : `Today, ${today.rows.length === 1 ? '1 model' : `${today.rows.length} models`} answered ${today.total.messages === 1 ? 'once' : `${num(today.total.messages)} times`}, using ${num(today.total.inputTokens + today.total.outputTokens)} tokens.`;

  return (
    <section className="settings" data-testid="usage-pane">
      <div className="page usage-page">
        <h1>Plans and usage</h1>
        <p className="page-intro" data-testid="usage-lede">
          {lede} What runs on your plans or on this PC costs nothing extra; Gemini images and what runs on an API key
          cost money.
        </p>

        {!isRemote && !recording && (
          <button className="btn" disabled={loading} onClick={measure} data-testid="open-performance">
            {loading ? 'Measuring...' : 'Model performance by task'}
          </button>
        )}
        <Accounts used={used} />
        {!isRemote && <WhenEmpty onError={onError} />}

        <div className="section-head usage-top">
          <h2>Tokens by model</h2>
          <div className="segmented" role="group" aria-label="Period">
            {report.periods.map((x) => (
              <button
                key={x.key}
                type="button"
                aria-pressed={x.key === period}
                onClick={() => setPeriod(x.key)}
                data-testid={`usage-period-${x.key}`}
              >
                {PERIOD_WORDS[x.key]}
              </button>
            ))}
          </div>
        </div>

        <div className="panel">
          <table className="usage-table" data-testid="usage-table">
            <caption className="visually-hidden">Usage by model, {PERIOD_WORDS[period].toLowerCase()}</caption>
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col" className="num">
                  Turns
                </th>
                <th scope="col" className="num">
                  New text read
                </th>
                <th scope="col" className="num">
                  Read again
                </th>
                <th scope="col" className="num">
                  Written
                </th>
                <th scope="col">Cost</th>
              </tr>
            </thead>
            <tbody>
              <tr className="total-row" data-testid="usage-total">
                <th scope="row">All models</th>
                <td className="num">{num(p.total.messages)}</td>
                <td className="num">{num(p.total.inputTokens)}</td>
                <td className="num">{num(p.total.cachedTokens ?? 0)}</td>
                <td className="num">{num(p.total.outputTokens)}</td>
                <td>
                  {money(p.total.spentUsd)} charged
                  {leftOut.length > 0 && <span className="cell-note">without {leftOut.join(' and ')}</span>}
                </td>
              </tr>
              {p.rows.map((r) => (
                <tr key={r.provider} data-testid={`usage-row-${r.provider}`}>
                  <th scope="row">
                    <span
                      className={`model-dot m-${r.provider === 'router' ? 'router' : r.provider}`}
                      aria-hidden="true"
                    />
                    {rowName(r)}
                  </th>
                  <td className="num">{num(r.messages)}</td>
                  <td className="num">{num(r.inputTokens)}</td>
                  <td className="num">{num(r.cachedTokens ?? 0)}</td>
                  <td className="num">{num(r.outputTokens)}</td>
                  <td>
                    <CostCell r={r} />
                  </td>
                </tr>
              ))}
              {p.rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    Nothing yet in this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="muted">
          All in tokens. A chat reads its earlier messages again on every turn; that is kept apart, and plans and prices
          count it at about a tenth.
        </p>

        {!isRemote && <ProjectLimits onOpen={onOpenLimits} />}

        {(hasKey || spentUsd > 0 || capUsd !== null) && (
          <section aria-labelledby="usage-api" data-testid="usage-api">
            <h2 id="usage-api">Claude through the API</h2>
            {capUsd !== null ? (
              <div className="panel limits">
                <LimitBar
                  label="Claude (API) budget this month"
                  pct={capUsd > 0 ? (spentUsd / capUsd) * 100 : 100}
                  detail={`${money(spentUsd)} of ${money(capUsd)}`}
                  testId="tier2-budget"
                />
              </div>
            ) : (
              <p className="muted" data-testid="tier2-budget">
                {money(spentUsd)} this month, with no cap set.
              </p>
            )}
            {!isRemote && <CapField cap={capUsd} onSaved={load} onError={onError} />}
            <p className="muted" data-testid="cap-covers">
              This covers the Brain, notes saved from chats and Claude (API) chats. Chats on your own API connections
              are not counted or stopped: set a limit for those where the key is from.
            </p>
            <p className="muted" data-testid="router-spend">
              {(() => {
                const router = report.periods.find((x) => x.key === 'month')!.rows.find((r) => r.provider === 'router');
                return router && router.costUsd > 0
                  ? `The router spent ${money(router.costUsd)} this month deciding where messages go.`
                  : 'The router has cost nothing this month.';
              })()}
            </p>
          </section>
        )}
      </div>
    </section>
  );
}

import { useCallback, useEffect, useState } from 'react';
import type { PlanUsage, PlanWindow, UsagePeriod, UsageReport, UsageRow } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { Icon, MODEL_NAMES } from './Icon';
import { checkedWords, contextLevel, resetWords } from '../words';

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

function PlanSection({ plan, checking, onCheck }: { plan: PlanUsage | null; checking: boolean; onCheck(): void }) {
  const windowDetail = (w: PlanWindow) =>
    [`${Math.round(w.usedPercent)}% used`, resetWords(w.resetsAt)].filter(Boolean).join(', ');
  const planName = plan?.plan ? `${plan.plan[0]!.toUpperCase()}${plan.plan.slice(1)} plan` : 'Claude plan';
  return (
    <section aria-labelledby="usage-plan" data-testid="usage-plan">
      <div className="section-head">
        <h2 id="usage-plan">Claude plan limits</h2>
        <button type="button" className="ghost small" onClick={onCheck} disabled={checking} data-testid="plan-check">
          <Icon name="refresh" size={13} />
          {checking ? 'Checking' : 'Check now'}
        </button>
      </div>
      {!plan ? (
        <p className="muted">{checking ? 'Asking Claude Code about your plan.' : 'Not checked yet.'}</p>
      ) : plan.available ? (
        <>
          <p className="muted" data-testid="plan-checked">
            {planName}, as Claude Code reported it {checkedWords(plan.checkedAt)}.
          </p>
          <div className="panel limits">
            {plan.windows.map((w) => (
              <LimitBar
                key={w.id}
                label={w.label}
                pct={w.usedPercent}
                detail={windowDetail(w)}
                testId={`plan-${w.id}`}
              />
            ))}
          </div>
        </>
      ) : (
        <p className="muted" data-testid="plan-unavailable">
          {plan.note ?? 'Not available.'}
        </p>
      )}
    </section>
  );
}

/** One usage counter for every model (11.4). */
export function UsagePane({ onError }: { onError(message: string): void }) {
  const [report, setReport] = useState<UsageReport | null>(null);
  const [period, setPeriod] = useState<UsagePeriod['key']>('today');
  const [plan, setPlan] = useState<PlanUsage | null>(null);
  const [checking, setChecking] = useState(false);

  const load = useCallback(() => {
    unwrap(api.usage.report())
      .then(setReport)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  }, [onError]);
  const check = useCallback((refresh: boolean) => {
    setChecking(true);
    unwrap(api.usage.plan({ refresh }))
      .then(setPlan)
      .catch(() => undefined)
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    load();
    check(false);
    // A finished turn changes the numbers.
    return api.chats.onEvent(({ event }) => {
      if ((event.kind === 'busy' && !event.busy) || event.kind === 'usage') load();
      if (event.kind === 'plan') check(false);
    });
  }, [load, check]);

  if (!report) return <section className="settings" data-testid="usage-pane" />;
  const p = report.periods.find((x) => x.key === period)!;
  const today = report.periods.find((x) => x.key === 'today')!;
  const { spentUsd, capUsd } = report.tier2;
  const lede =
    today.total.messages === 0
      ? 'No model has answered yet today.'
      : `Today, ${today.rows.length === 1 ? '1 model' : `${today.rows.length} models`} answered ${today.total.messages === 1 ? 'once' : `${num(today.total.messages)} times`}, using ${num(today.total.inputTokens + today.total.outputTokens)} tokens.`;

  return (
    <section className="settings" data-testid="usage-pane">
      <div className="page usage-page">
        <h1>Usage</h1>
        <p className="page-intro" data-testid="usage-lede">
          {lede} Money is only charged for Gemini images; your plans and this PC cover the rest.
        </p>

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
                  Tokens in
                </th>
                <th scope="col" className="num">
                  Tokens out
                </th>
                <th scope="col">Cost</th>
              </tr>
            </thead>
            <tbody>
              <tr className="total-row" data-testid="usage-total">
                <th scope="row">All models</th>
                <td className="num">{num(p.total.messages)}</td>
                <td className="num">{num(p.total.inputTokens)}</td>
                <td className="num">{num(p.total.outputTokens)}</td>
                <td>{money(p.total.spentUsd)} charged</td>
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
                  <td className="num">{num(r.outputTokens)}</td>
                  <td>
                    <CostCell r={r} />
                  </td>
                </tr>
              ))}
              {p.rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    Nothing yet in this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <PlanSection plan={plan} checking={checking} onCheck={() => check(true)} />

        {(spentUsd > 0 || capUsd !== null) && (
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

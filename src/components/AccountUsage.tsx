import { useEffect, useRef, useState } from 'react';
import type { AccountUsage, PlanWindow, UsageReport } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useClaudeAccounts } from '../claudeAccounts';
import { contextLevel, resetWords } from '../words';
import { Icon, MODEL_NAMES, ModelIcon, isModelId } from './Icon';

// Account & Usage, as Claude's own panel shows it: who's signed in, the plan's windows with when
// each resets, what's been using them (Claude Code's scan of this PC's chats), and Nightport's own
// count by model. One Claude account at a time; a chat opens it on its own account.

const level = (pct: number) => ({ ok: '', warn: 'is-warn', danger: 'is-danger' })[contextLevel(pct)];

/** "Session (5 hours)", "Weekly (7 days)", "Weekly, Fable". */
export function windowName(w: PlanWindow): string {
  if (w.id === 'five_hour') return 'Session (5 hours)';
  if (w.id === 'seven_day') return 'Weekly (7 days)';
  return w.label;
}

const planName = (p: string | null) => (p ? `Claude ${p[0]!.toUpperCase()}${p.slice(1)}` : null);

const compact = (n: number) =>
  new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

export function AccountUsageDialog({ accountId, onClose }: { accountId: string | null; onClose(): void }) {
  const accounts = useClaudeAccounts();
  const [account, setAccount] = useState<string | null>(accountId);
  const [data, setData] = useState<AccountUsage | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [period, setPeriod] = useState<'day' | 'week'>('day');
  const [report, setReport] = useState<UsageReport | null>(null);
  const box = useRef<HTMLDivElement>(null);

  // What's known already shows at once (the plan's windows from the last reading, the account and
  // scan from earlier); Claude Code's fresh answer, with its scan of this PC's chats, fills in after.
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    let live = true;
    let answered = false;
    setData(null);
    setFailed(null);
    setChecking(true);
    void unwrap(api.usage.accountCached({ accountId: account }))
      .then((d) => {
        if (live && d && !answered) setData(d);
      })
      .catch(() => undefined);
    unwrap(api.usage.account({ accountId: account }))
      .then((d) => {
        answered = true;
        if (live) setData(d);
      })
      .catch((e: unknown) => live && setFailed(e instanceof Error ? e.message : String(e)))
      .finally(() => live && setChecking(false));
    return () => {
      live = false;
    };
  }, [account]);

  useEffect(() => {
    void unwrap(api.usage.report())
      .then(setReport)
      .catch(() => undefined);
    box.current?.focus();
  }, []);

  const insight = data?.insights?.[period] ?? null;
  const nightport = report?.periods.find((p) => p.key === (period === 'day' ? 'today' : 'week')) ?? null;
  const who =
    accounts.length > 1 ? (accounts.find((a) => (account ? a.id === account : a.isDefault))?.name ?? null) : null;

  return (
    <div className="palette-backdrop confirm-backdrop" onMouseDown={onClose}>
      <div
        ref={box}
        className="confirm account-usage"
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-usage-title"
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
        }}
        data-testid="account-usage"
      >
        <div className="au-head">
          <h2 id="account-usage-title">Account &amp; Usage</h2>
          <button
            type="button"
            className="ghost small icon-only"
            onClick={onClose}
            aria-label="Close"
            data-testid="account-usage-close"
          >
            <Icon name="x" size={16} />
          </button>
        </div>

        {accounts.length > 1 && (
          <div className="segmented au-accounts" role="group" aria-label="Claude account">
            {accounts.map((a) => {
              const on = account ? a.id === account : a.isDefault;
              return (
                <button
                  key={a.id}
                  type="button"
                  aria-pressed={on}
                  className={on ? 'active' : ''}
                  onClick={() => setAccount(a.isDefault ? null : a.id)}
                  data-testid={`au-account-${a.id}`}
                >
                  {a.name}
                </button>
              );
            })}
          </div>
        )}

        {!data && !failed && (
          <p className="au-note" role="status">
            Asking Claude Code{who ? ` (${who})` : ''}...
          </p>
        )}
        {failed && <p className="au-note is-danger">{failed}</p>}
        {data && checking && (
          <p className="au-note au-checking" role="status" data-testid="au-checking">
            Checking with Claude Code...
          </p>
        )}

        {data && (
          <>
            <section className="au-section" aria-labelledby="au-account">
              <h3 id="au-account" className="au-label">
                Account{who ? `: ${who}` : ''}
              </h3>
              <dl className="au-rows" data-testid="au-account-rows">
                <dt>Sign-in</dt>
                <dd>{data.account?.auth ?? 'Not reported'}</dd>
                {data.account?.email && (
                  <>
                    <dt>Email</dt>
                    <dd>{data.account.email}</dd>
                  </>
                )}
                {data.account?.organization && (
                  <>
                    <dt>Organization</dt>
                    <dd>{data.account.organization}</dd>
                  </>
                )}
                <dt>Plan</dt>
                <dd>{planName(data.account?.plan ?? data.plan.plan) ?? 'No Claude plan'}</dd>
              </dl>
            </section>

            <section className="au-section" aria-labelledby="au-usage">
              <h3 id="au-usage" className="au-label">
                Usage
              </h3>
              {data.plan.available ? (
                data.plan.windows.map((w) => {
                  const pct = Math.round(w.usedPercent);
                  const reset = resetWords(w.resetsAt);
                  return (
                    <div key={w.id} className="au-window" data-testid={`au-window-${w.id}`}>
                      <div className="au-window-head">
                        <span>{windowName(w)}</span>
                        <span className={level(pct)}>{pct}%</span>
                      </div>
                      <div
                        className="limit-bar"
                        role="meter"
                        aria-label={windowName(w)}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={pct}
                      >
                        <span className={`limit-fill ${level(pct)}`} style={{ width: `${Math.min(100, pct)}%` }} />
                      </div>
                      {reset && <div className="au-sub">{reset[0]!.toUpperCase() + reset.slice(1)}</div>}
                    </div>
                  );
                })
              ) : (
                <p className="au-note">{data.plan.note ?? 'No plan limits to show.'}</p>
              )}
              <button
                type="button"
                className="ghost small au-link"
                onClick={() => void unwrap(api.app.openClaudeUsage()).catch(() => undefined)}
                title="Opens claude.ai's usage page in your browser"
              >
                Manage usage on claude.ai
                <Icon name="external" size={13} />
              </button>
            </section>

            <section className="au-section" aria-labelledby="au-what">
              <div className="au-label-row">
                <h3 id="au-what" className="au-label">
                  What's using it
                </h3>
                <div className="segmented" role="group" aria-label="Period">
                  {(['day', 'week'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      aria-pressed={period === p}
                      className={period === p ? 'active' : ''}
                      onClick={() => setPeriod(p)}
                      data-testid={`au-period-${p}`}
                    >
                      {p === 'day' ? 'Day' : 'Week'}
                    </button>
                  ))}
                </div>
              </div>
              {insight ? (
                <>
                  <p className="au-sub">
                    About, from Claude Code's scan of this PC's chats (
                    {period === 'day' ? 'the last 24 hours' : 'the last 7 days'}
                    ): {insight.requests} requests in {insight.sessions} session{insight.sessions === 1 ? '' : 's'}.
                    Shares overlap.
                  </p>
                  <ul className="au-items" data-testid="au-items">
                    {insight.items.map((it) => (
                      <li key={it.title}>
                        <span>
                          <strong>{it.title}</strong>
                          {it.detail && <span className="au-detail"> · {it.detail}</span>}
                        </span>
                        <span className="au-pct">{Math.round(it.pct)}%</span>
                      </li>
                    ))}
                  </ul>
                  {insight.sources.length > 0 && (
                    <ul className="au-items au-sources">
                      {insight.sources.map((s) => (
                        <li key={`${s.kind}:${s.name}`}>
                          <span>
                            <span className="au-detail">{s.kind}</span> {s.name}
                          </span>
                          <span className="au-pct">{Math.round(s.pct)}%</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : checking ? (
                <p className="au-note" role="status" data-testid="au-scanning">
                  Claude Code is looking through this PC's chats. This part takes the longest.
                </p>
              ) : (
                <p className="au-note">Claude Code didn't report what's been using this plan.</p>
              )}
            </section>

            {nightport && (
              <section className="au-section" aria-labelledby="au-nightport">
                <h3 id="au-nightport" className="au-label">
                  In Nightport {period === 'day' ? 'today' : 'this week'}
                </h3>
                <ul className="au-items" data-testid="au-nightport">
                  {nightport.rows
                    .filter((r) => isModelId(r.provider))
                    .map((r) => (
                      <li key={r.provider}>
                        <span className="au-model">
                          {isModelId(r.provider) && <ModelIcon provider={r.provider} size={13} />}
                          {isModelId(r.provider) ? MODEL_NAMES[r.provider] : r.provider}
                        </span>
                        <span className="au-pct">
                          {r.messages} turn{r.messages === 1 ? '' : 's'}, {compact(r.inputTokens + r.outputTokens)}{' '}
                          tokens
                        </span>
                      </li>
                    ))}
                  {nightport.rows.filter((r) => isModelId(r.provider)).length === 0 && (
                    <li className="au-note">Nothing yet.</li>
                  )}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

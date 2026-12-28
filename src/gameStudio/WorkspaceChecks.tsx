import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { useRedactor } from '../recording';
import type { VerifyPlan, VerifyResult, VerifyRun, VerifyState } from '../../electron/shared/verification';
import type { Result } from '../../electron/shared/types';

async function get<T>(request: Promise<Result<T>>) {
  const result = await request;
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

const STATES: Record<VerifyState, [label: string, badge: string]> = {
  waiting: ['Waiting', 'is-skipped'],
  running: ['Running', 'is-role'],
  passed: ['Passed', 'is-applied'],
  failed: ['Failed', 'is-failed'],
  blocked: ["Didn't run", 'is-unsupported'],
  stopped: ['Stopped', 'is-skipped'],
};
const PROBLEMS_SHOWN = 8;

const tookText = (ms: number | null) =>
  ms === null ? '' : ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`;

/** What one check found: the state first, then where to look, and all it wrote only when I ask. */
function CheckResult({ c, hide }: { c: VerifyResult; hide: boolean }) {
  const [label, badge] = STATES[c.state];
  const left = c.problems.length + c.more - Math.min(c.problems.length, PROBLEMS_SHOWN);
  const touched = (c.touched?.length ?? 0) + c.touchedMore;
  return (
    <li className="gs-verify-row">
      <div className="gs-verify-line">
        <span className={`gs-badge ${badge}`}>{label}</span>
        <strong>{c.title}</strong>
        {!hide && c.folder && <span className="muted">{c.folder}</span>}
        {c.ms !== null && <span className="muted gs-verify-time">{tookText(c.ms)}</span>}
      </div>
      {!hide && (
        <>
          {c.summary && c.summary !== label && <p>{c.summary}</p>}
          {c.problems.length > 0 && (
            <ul className="gs-verify-problems">
              {c.problems.slice(0, PROBLEMS_SHOWN).map((p, i) => (
                <li key={i}>
                  <code>
                    {p.file}
                    {p.line ? `:${p.line}` : ''}
                  </code>{' '}
                  {p.text}
                </li>
              ))}
              {left > 0 && <li className="muted">and {left} more</li>}
            </ul>
          )}
          {!!c.touched?.length && (
            <p className="gs-verify-warn">
              It changed {touched === 1 ? 'a file' : `${touched} files`} itself: {c.touched.slice(0, 5).join(', ')}
              {touched > 5 ? ' and more' : ''}
            </p>
          )}
          <details>
            <summary>{c.ending ? 'Command and output' : 'Command'}</summary>
            <pre>{c.command}</pre>
            {c.ending && <pre>{c.ending}</pre>}
          </details>
        </>
      )}
    </li>
  );
}

export function WorkspaceChecks({ projectId, disabled }: { projectId: number; disabled: boolean }) {
  const rec = useRedactor();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [plan, setPlan] = useState<VerifyPlan>();
  const [picked, setPicked] = useState<string[]>([]);
  const [runs, setRuns] = useState<VerifyRun[]>([]);
  const api = typeof window === 'undefined' ? undefined : window.switchboard?.verification;
  useEffect(() => {
    if (!api || !open) return;
    let seq = 0;
    const refresh = async (id: number) => {
      if (id !== projectId) return;
      const ticket = ++seq;
      try {
        const list = await get(api.runs({ projectId }));
        if (ticket === seq) setRuns(list);
      } catch (e) {
        if (ticket === seq) setError(e instanceof Error ? e.message : String(e));
      }
    };
    const off = api.onChanged((id) => void refresh(id));
    void refresh(projectId);
    return () => {
      seq++;
      off();
    };
  }, [open, api, projectId]);
  useEffect(
    () => () => {
      if (plan && api) void api.dismiss({ planId: plan.id }).catch(() => {});
    },
    [api, plan],
  );
  if (!api) return null;
  async function act(fn: () => Promise<void>) {
    if (disabled || busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="gs-section gs-verify">
      <div className="gs-section-head">
        <button className="gs-section-toggle" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
          <span>Project checks</span>
        </button>
      </div>
      {open && (
        <>
          <p className="muted">
            Run this project's own type check, lint, tests or build. Looking starts nothing: you choose what runs.
          </p>
          {error && (
            <p className="gs-verify-warn" role="alert">
              {rec.on ? 'Check failed. Details hidden during recording.' : error}
            </p>
          )}
          {rec.on ? (
            <p>Stop recording to inspect commands and results.</p>
          ) : (
            <>
              <button
                className="secondary small gs-verify-act"
                type="button"
                disabled={busy || disabled}
                onClick={() =>
                  void act(async () => {
                    setPlan(undefined);
                    setPicked([]);
                    setPlan(await get(api.preview({ projectId })));
                  })
                }
              >
                Preview checks
              </button>
              {plan && (
                <div className="gs-verify-plan">
                  {!plan.checks.length ? (
                    <p>No supported project checks found.</p>
                  ) : (
                    <p>Only run scripts from projects you trust. They can change files or access the network.</p>
                  )}
                  <ul className="gs-verify-list">
                    {plan.checks.map((c) => (
                      <li key={c.id} className="gs-verify-row">
                        <label className="gs-verify-line">
                          <input
                            type="checkbox"
                            disabled={busy || !!c.blocked || disabled}
                            checked={picked.includes(c.id)}
                            onChange={(e) =>
                              setPicked(e.target.checked ? [...picked, c.id] : picked.filter((id) => id !== c.id))
                            }
                          />
                          <strong>{c.title}</strong>
                          <span className="muted">{c.folder || "The project's folder"}</span>
                          <span className="muted gs-verify-time">Up to {c.minutes} min</span>
                        </label>
                        <pre>{[c.command, ...c.scripts.map((s) => `  ${s.name}: ${s.text}`)].join('\n')}</pre>
                        {c.warnings.length > 0 && <p className="gs-verify-warn">{c.warnings.join(', ')}</p>}
                        {c.blocked && <p className="muted">Can't run yet. {c.blocked}</p>}
                      </li>
                    ))}
                  </ul>
                  {plan.more > 0 && <p>{plan.more} more checks aren't listed.</p>}
                  {!!plan.checks.length && (
                    <button
                      className="primary small gs-verify-act"
                      type="button"
                      disabled={busy || disabled || !picked.length}
                      onClick={() =>
                        void act(async () => {
                          const id = plan.id;
                          try {
                            const run = await get(api.run({ planId: id, ids: picked }));
                            setRuns((old) => (old.some((r) => r.id === run.id) ? old : [run, ...old]));
                          } finally {
                            setPlan(undefined);
                            setPicked([]);
                          }
                        })
                      }
                    >
                      Allow and run {picked.length === 1 ? '1 check' : `${picked.length} checks`}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          {runs.slice(0, 5).map((run) => (
            <div className="gs-verify-run" key={run.id}>
              <div className="gs-verify-line">
                <strong>{new Date(run.startedAt).toLocaleString()}</strong>
                {run.commit && !rec.on && <span className="muted">On commit {run.commit.slice(0, 7)}</span>}
                {!run.endedAt && (
                  <button
                    type="button"
                    className="secondary small gs-verify-time"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await get(api.stop({ runId: run.id }));
                      })
                    }
                  >
                    Stop checks
                  </button>
                )}
              </div>
              <ul className="gs-verify-list">
                {run.checks.map((c) => (
                  <CheckResult key={c.id} c={c} hide={rec.on} />
                ))}
              </ul>
              {run.checks.some((c) => c.touched === null && (c.state === 'passed' || c.state === 'failed')) && (
                <p className="muted">Git couldn't say whether these checks changed files.</p>
              )}
            </div>
          ))}
        </>
      )}
    </section>
  );
}

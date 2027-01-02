// How each model has done on this PC, by task. Reads no files and sends nothing: the caller passes
// a ModelPerformanceReport from the local read-only adapter. What wasn't recorded is said, not guessed.
import { Select } from './Select';
import { Fragment, useId, useMemo, useState, type CSSProperties } from 'react';
import {
  EFFORT_LEVELS,
  PROVIDER_IDS,
  PROVIDER_NAMES,
  type EffortLevel,
  type ProviderId,
} from '../../electron/shared/types';
export * from '../../electron/shared/model-performance';
import { wilson95 } from '../../electron/model-comparison/protocol';
import {
  TASK_CATEGORIES,
  type TaskCategory,
  TASK_CATEGORY_LABELS,
  RECORD_SOURCE_LABELS,
  type ModelPerformanceCell,
  type ControlledComparisonResult,
  type ControlledVerdict,
  type ControlledArmStats,
  type ModelPerformanceReport,
  type UnknownBreakdown,
  formatProviderLabel,
  formatArmLabel,
} from '../../electron/shared/model-performance';
import { Icon } from './Icon';

export type ModelComparisonSort = 'tries_desc' | 'checked_desc' | 'fastest';

export interface ModelComparisonFilter {
  provider: ProviderId | 'unknown' | 'all';
  effort: EffortLevel | 'unknown' | 'all';
  task: TaskCategory | 'all';
  checkedOnly: boolean;
  sort: ModelComparisonSort;
}

export const DEFAULT_FILTER: ModelComparisonFilter = {
  provider: 'all',
  effort: 'all',
  task: 'all',
  checkedOnly: false,
  sort: 'tries_desc',
};

export function formatMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return 'Unknown';
  if (Math.round(ms) < 1000) return `${Math.round(ms)} ms`;
  if (ms < 9950) return `${(ms / 1000).toFixed(1)} s`;
  // Rounded first, so 119.6 seconds is 2m and never "1m 60s".
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest > 0 ? `${minutes}m ${rest}s` : `${minutes}m`;
}

export function formatSignedMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return 'Unknown';
  const sign = ms > 0 ? '+' : ms < 0 ? '-' : '';
  return `${sign}${formatMs(Math.abs(ms))}`;
}

/** 100% and 0% only when that is exactly so: 249 of 250 is 99%. */
export function formatPercent(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return 'Unknown';
  const whole = Math.round(rate * 100);
  if (whole >= 100 && rate < 1) return '99%';
  if (whole <= 0 && rate > 0) return '1%';
  return `${whole}%`;
}

export function formatSignedPoints(delta: number | null): string {
  if (delta === null || !Number.isFinite(delta)) return 'Unknown';
  const pts = delta * 100;
  const sign = pts > 0 ? '+' : '';
  return `${sign}${pts.toFixed(1)} points`;
}

export function formatRange(range: readonly [number, number] | null): string {
  if (!range) return 'Unknown';
  return `${Math.round(range[0] * 100)}% to ${Math.round(range[1] * 100)}%`;
}

export function formatDeltaRange(range: readonly [number, number] | null): string {
  if (!range) return 'Unknown';
  return `${formatSignedPoints(range[0])} to ${formatSignedPoints(range[1])}`;
}

export function formatModelLabel(model: string | null): string {
  return model && model.trim() ? model : 'Model not recorded';
}

export function formatEffortLabel(effort: EffortLevel | null): string {
  return effort ? `${effort} effort` : 'Effort not recorded';
}

export function formatTaskLabel(task: TaskCategory): string {
  if (task === 'unknown') return 'Other chats';
  const words = TASK_CATEGORY_LABELS[task].replace(/^Domain: /, '');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface CheckedResult {
  /** Passed and failed by a real check: tests, a game check or proof, or my review of a deliverable. */
  passed: number;
  failed: number;
  total: number;
  /** Null under the low-sample threshold: 1 of 1 is not "100%". */
  rate: number | null;
  range: readonly [number, number] | null;
  /** Kept in Compare with no test behind it. The ones not kept aren't counted as fails, so it can't be a pass rate. */
  picked: number;
  /** Ended in an error, or a team task that got stuck: a sign-in or a usage limit says nothing about the answer. */
  stopped: number;
  unchecked: number;
  incomplete: number;
}

/** What was really checked about a row, apart from what only looks like a pass or a fail. */
export function checkedResult(cell: ModelPerformanceCell, enough: number): CheckedResult {
  const o = cell.outcomes;
  const picked = o.sources.compare_kept ?? 0;
  const stopped = o.sources.provider_error ?? 0;
  const passed = Math.max(0, o.verifiedFirstPass + o.verifiedAfterRetry + o.verifiedPassRetryUnknown - picked);
  const failed = Math.max(0, o.verifiedFail - stopped);
  const total = passed + failed;
  const judged = total > 0 && total >= enough;
  return {
    passed,
    failed,
    total,
    rate: judged ? passed / total : null,
    range: judged ? wilson95(passed, total) : null,
    picked,
    stopped,
    unchecked: o.unverified,
    incomplete: o.incomplete,
  };
}

/** What a row's time measures. A chat's is to its first message, Compare's and Broadcast's to the end of the run. */
export function timeKind(cell: ModelPerformanceCell): 'run' | 'first' | 'mixed' | 'none' {
  const { exactMsCount, coarseWallCount } = cell.latency;
  if (exactMsCount > 0) return coarseWallCount > 0 ? 'mixed' : 'run';
  return coarseWallCount > 0 ? 'first' : 'none';
}

const TIME_WORDS = { run: 'for the whole run', first: 'to the first message', mixed: 'mixed measures', none: '' };
const TIME_ORDER = { first: 0, run: 1, mixed: 2, none: 3 };

/** The rows that match, in order. A row without enough behind it never stands above one that has it. */
export function filterAndSortCells(
  cells: readonly ModelPerformanceCell[],
  filter: ModelComparisonFilter,
  enough: number,
): ModelPerformanceCell[] {
  const matches = (value: string | null, wanted: string) => wanted === 'all' || (value ?? 'unknown') === wanted;
  const rows = cells
    .map((cell) => ({ cell, checked: checkedResult(cell, enough) }))
    .filter(
      ({ cell, checked }) =>
        matches(cell.provider, filter.provider) &&
        matches(cell.effort, filter.effort) &&
        matches(cell.task, filter.task) &&
        (!filter.checkedOnly || checked.total > 0),
    );
  const order = (a: (typeof rows)[number], b: (typeof rows)[number]): number => {
    if (filter.sort === 'checked_desc')
      // By the low end of the likely range, so 5 of 5 doesn't beat 98 of 100.
      return (b.checked.range?.[0] ?? -1) - (a.checked.range?.[0] ?? -1) || b.checked.total - a.checked.total;
    if (filter.sort === 'fastest')
      // Times that measure different things stay apart.
      return (
        TIME_ORDER[timeKind(a.cell)] - TIME_ORDER[timeKind(b.cell)] ||
        (a.cell.latency.medianMs ?? 0) - (b.cell.latency.medianMs ?? 0)
      );
    return 0;
  };
  return rows
    .sort((a, b) => order(a, b) || b.cell.sampleCount - a.cell.sampleCount || a.cell.key.localeCompare(b.cell.key))
    .map((r) => r.cell);
}

/** What the records lack, in plain words. Only what applies is shown. */
const GAPS: readonly (readonly [keyof UnknownBreakdown, string])[] = [
  ['unverifiedOutcomes', 'Nothing checked the result'],
  ['staleTestsAfterEdit', 'Of those, files changed after the tests ran, so the pass no longer counts'],
  ['incompleteRuns', 'Still running, stopped, or waiting for your review'],
  ['missingProvider', "The provider wasn't recorded"],
  ['missingModel', "The model wasn't recorded"],
  ['conflictingAttribution', 'Records disagree about which model answered, so none gets the credit'],
  ['missingEffort', "The effort level wasn't recorded"],
  ['missingTaskCategory', "The kind of task isn't known"],
  ['missingLatency', 'No usable time'],
  ['confoundedLatencyExcluded', 'Of those, left out because the chat was paused or waited for you'],
  ['coarseLatencyOnly', 'Timed to the nearest second only'],
  ['missingRetryCount', "Retries weren't counted"],
  ['unpricedPlanTurns', 'Ran on a plan or on this computer, so there is no exact price'],
  ['unpinnedCompareRunsExcluded', 'Compare runs that lack what a head to head needs'],
];

const VERDICT_META: Record<ControlledVerdict, { label: string; badge: string }> = {
  better: { label: 'Better', badge: 'done' },
  worse: { label: 'Worse', badge: 'error' },
  no_worse: { label: 'No worse', badge: 'done' },
  not_shown: { label: 'No clear difference', badge: 'warn' },
  blocked: { label: 'Blocked', badge: 'error' },
  invalid_protocol: { label: "Can't be judged", badge: 'error' },
};

const STYLES = {
  page: { maxWidth: 1040, display: 'flex', flexDirection: 'column', gap: 16 },
  card: { padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 },
  filterBar: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 },
  filterField: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    minWidth: 140,
    fontSize: 'var(--text-xs)',
    color: 'var(--color-text-2)',
  },
  checkLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    minHeight: 32,
    fontSize: 'var(--text-sm)',
    color: 'var(--color-text-2)',
    cursor: 'pointer',
  },
  tableWrap: { overflowX: 'auto' },
  stack: { display: 'flex', flexDirection: 'column', gap: 4 },
  rowInline: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  twoCol: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: '8px 32px' },
  list: {
    margin: 0,
    padding: 0,
    listStyle: 'none',
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    fontSize: 'var(--text-sm)',
  },
  steps: { margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 8 },
  kvRow: { display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline' },
  value: { textAlign: 'right' },
  heading: { margin: 0 },
  fold: { padding: '12px 18px', fontSize: 'var(--text-sm)' },
  foldBody: { display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 12 },
  armBox: {
    padding: '12px 14px',
    border: '1px solid var(--color-border-subtle)',
    borderRadius: 'var(--radius-md)',
    background: 'var(--color-page)',
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    fontSize: 'var(--text-sm)',
  },
} satisfies Record<string, CSSProperties>;

const num = (n: number) => n.toLocaleString('en-US');
const count = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

type Fact = readonly [label: string, value: string];

function Facts({ facts }: { facts: readonly Fact[] }) {
  return (
    <ul style={STYLES.list}>
      {facts.map(([label, value]) => (
        <li key={label} style={STYLES.kvRow}>
          <span className="muted">{label}</span>
          <span style={STYLES.value}>{value}</span>
        </li>
      ))}
    </ul>
  );
}

function CheckedCell({ checked }: { checked: CheckedResult }) {
  return (
    <>
      {checked.total === 0 ? (
        <span className="muted">Not checked</span>
      ) : (
        <>
          {num(checked.passed)} of {num(checked.total)}
          {checked.rate !== null && ` (${formatPercent(checked.rate)})`}
          <span className="cell-note">
            {checked.range ? `Likely ${formatRange(checked.range)}` : 'Too few to judge'}
          </span>
        </>
      )}
      {checked.stopped > 0 && <span className="cell-note">{num(checked.stopped)} stopped by an error</span>}
    </>
  );
}

/** Everything else that is known about a row, one click away. */
export function RowDetails({ cell, enough }: { cell: ModelPerformanceCell; enough: number }) {
  const { outcomes: o, latency, retries, tokens, ultra } = cell;
  const checked = checkedResult(cell, enough);
  const results: Fact[] = [
    ['Passed the first time', num(o.verifiedFirstPass)],
    ['Passed after a retry', num(o.verifiedAfterRetry)],
  ];
  if (o.verifiedPassRetryUnknown > 0) results.push(['Passed, retries not recorded', num(o.verifiedPassRetryUnknown)]);
  if (checked.picked > 0)
    results.push(['Of these, only kept by you in Compare (not in the score)', num(checked.picked)]);
  results.push(['Failed a check', num(checked.failed)]);
  if (checked.stopped > 0) results.push(['Stopped by an error or stuck (not in the score)', num(checked.stopped)]);
  results.push(['Never checked', num(checked.unchecked)], ['Not finished', num(checked.incomplete)]);

  const cost = tokens.totalExactCostUsd;
  return (
    <div style={STYLES.twoCol}>
      <Facts facts={results} />
      <Facts
        facts={[
          ['Slowest 5% take at least', latency.p95Ms === null ? 'Not recorded' : formatMs(latency.p95Ms)],
          ['Tries with a time', `${num(latency.measuredCount)} of ${num(cell.sampleCount)}`],
          [
            'Tries that were retried',
            retries.measuredCount > 0
              ? `${num(retries.retriedCount)} of the ${num(retries.measuredCount)} counted`
              : 'Not recorded',
          ],
          [
            'Typical tokens for a try',
            tokens.medianTokens === null ? 'Not recorded' : num(Math.round(tokens.medianTokens)),
          ],
          [
            'Exact cost',
            cost === null
              ? 'Not recorded'
              : `$${cost.toFixed(cost > 0 && cost < 0.01 ? 4 : 2)} for ${count(tokens.exactCostCount, 'try', 'tries')}`,
          ],
          ['Ultra', ultra === null ? 'Not recorded' : ultra === 'mixed' ? 'On for some' : ultra ? 'On' : 'Off'],
        ]}
      />
    </div>
  );
}

function ControlledArmCard({ role, stats }: { role: string; stats: ControlledArmStats }) {
  return (
    <div style={STYLES.armBox} data-testid={`controlled-arm-${role.toLowerCase()}`}>
      <div style={STYLES.rowInline}>
        {stats.arm.provider && <span className={`model-dot m-${stats.arm.provider}`} aria-hidden="true" />}
        <strong>
          {role}: {formatArmLabel(stats.arm)}
        </strong>
      </div>
      <Facts
        facts={[
          ['Tasks', `${count(stats.taskCount, 'task')} (${count(stats.runCount, 'run')})`],
          [
            'Passed its checks',
            `${formatPercent(stats.passRate)}${stats.wilson95 ? ` (likely ${formatRange(stats.wilson95)})` : ''}`,
          ],
          ['Passed the first time', formatPercent(stats.firstPassRate)],
          ['Typical time', formatMs(stats.latencyMedianMs)],
          ['Slowest 5% take at least', formatMs(stats.latencyP95Ms)],
          ['Retries each', stats.meanRetries === null ? 'Unknown' : stats.meanRetries.toFixed(2)],
          ['Not finished', num(stats.incompleteOrTimeoutCount)],
        ]}
      />
    </div>
  );
}

function HeadToHead({ cmp }: { cmp: ControlledComparisonResult }) {
  const verdict = VERDICT_META[cmp.verdict];
  return (
    <article className="panel" style={STYLES.card} data-testid={`mc-controlled-${cmp.suiteId}`}>
      <div style={STYLES.kvRow}>
        <div>
          <h2 style={STYLES.heading}>
            {cmp.suiteId} ({formatTaskLabel(cmp.taskCategory)})
          </h2>
          <span className="small-label">
            {count(cmp.pairedTasks, 'task')} given to both, at least {num(cmp.minCases)} needed
          </span>
        </div>
        <span className={`badge ${verdict.badge}`} data-testid={`mc-verdict-${cmp.suiteId}`}>
          {verdict.label}
        </span>
      </div>
      <p style={{ fontSize: 'var(--text-sm)' }}>{cmp.verdictSummary}</p>
      <div style={{ ...STYLES.twoCol, gap: 14 }}>
        <ControlledArmCard role="Baseline" stats={cmp.baseline} />
        <ControlledArmCard role="Candidate" stats={cmp.candidate} />
      </div>
      <Facts
        facts={[
          [
            'Difference in checks passed',
            cmp.passRateDelta === null
              ? 'Unknown'
              : `${formatSignedPoints(cmp.passRateDelta)} (likely ${formatDeltaRange(cmp.deltaBootstrap95)})`,
          ],
          ['Difference in the slowest 5%', formatSignedMs(cmp.latencyP95DeltaMs)],
          [
            'Must-pass tasks the candidate lost',
            cmp.lostMustPassIds.length > 0
              ? `${cmp.lostMustPassIds.length}: ${cmp.lostMustPassIds.join(', ')}`
              : 'None',
          ],
        ]}
      />
      {cmp.violations.length > 0 && (
        <div style={STYLES.armBox} data-testid={`mc-violations-${cmp.suiteId}`}>
          <strong style={{ color: 'var(--color-danger)' }}>Why it can&apos;t be judged</strong>
          <ul style={STYLES.steps}>
            {cmp.violations.map((v) => (
              <li key={v}>{v}</li>
            ))}
          </ul>
        </div>
      )}
      <details>
        <summary>Was it a fair test?</summary>
        <ul style={{ ...STYLES.list, paddingTop: 8 }}>
          {cmp.checks.map((ch) => (
            <li key={ch.id} style={STYLES.kvRow}>
              <span>
                <span className={`badge ${ch.passed ? 'done' : 'error'}`} style={{ marginRight: 8 }}>
                  {ch.passed ? 'Pass' : 'Fail'}
                </span>
                {ch.label}
              </span>
              <span className="small-label" style={STYLES.value}>
                {ch.detail}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </article>
  );
}

export interface ModelComparisonProps {
  report: ModelPerformanceReport;
  initialView?: 'observational' | 'protocol';
  initialFilter?: Partial<ModelComparisonFilter>;
  /** Measures again. A promise keeps the button busy until it settles. */
  onRefresh?: () => void | Promise<void>;
  title?: string;
}

/**
 * The model performance page: how each model has done in my own chats, and the head to heads that
 * meet the rules of a fair test. Opens on one sentence and a short table; the rest is folded away.
 */
export function ModelComparison({
  report,
  initialView = 'observational',
  initialFilter,
  onRefresh,
  title = 'Model performance by task',
}: ModelComparisonProps) {
  const [view, setView] = useState<'observational' | 'protocol'>(initialView);
  const [filter, setFilter] = useState<ModelComparisonFilter>(() => ({ ...DEFAULT_FILTER, ...initialFilter }));
  const [open, setOpen] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const id = useId();
  const enough = report.lowSampleThreshold;
  const change = (part: Partial<ModelComparisonFilter>) => setFilter((f) => ({ ...f, ...part }));

  const refresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const rows = useMemo(() => filterAndSortCells(report.cells, filter, enough), [report.cells, filter, enough]);
  const totals = useMemo(() => {
    const t = { tries: 0, passed: 0, checked: 0, stopped: 0 };
    for (const c of rows) {
      const r = checkedResult(c, enough);
      t.tries += c.sampleCount;
      t.passed += r.passed;
      t.checked += r.total;
      t.stopped += r.stopped;
    }
    return t;
  }, [rows, enough]);

  const present = useMemo(
    () => ({
      tasks: TASK_CATEGORIES.filter((t) => report.cells.some((c) => c.task === t)),
      providers: PROVIDER_IDS.filter((p) => report.cells.some((c) => c.provider === p)),
      noProvider: report.cells.some((c) => c.provider === null),
      efforts: EFFORT_LEVELS.filter((e) => report.cells.some((c) => c.effort === e)),
      noEffort: report.cells.some((c) => c.effort === null),
    }),
    [report.cells],
  );

  const gaps = GAPS.filter(([key]) => report.unknowns[key] > 0);
  const measured = new Date(report.generatedAt);

  const chats = (
    <>
      {rows.length > 0 && (
        <p data-testid="mc-summary">
          <strong>
            {totals.checked > 0
              ? `${num(totals.passed)} of ${count(totals.checked, 'checked result')} passed.`
              : 'None of these results was checked yet.'}
          </strong>{' '}
          {count(totals.tries, 'try', 'tries')} in all
          {totals.stopped > 0 && `, ${num(totals.stopped)} stopped by an error`}.
          {totals.checked === 0 && ' Ask a model to run your tests after a change, and its result counts here.'}
        </p>
      )}
      <p className="small-label" data-testid="mc-observational-warning">
        This isn&apos;t a ranking. A model that gets the harder work can look worse, so use it as a hint.
      </p>

      {report.cells.length > 1 && (
        <div style={STYLES.filterBar} data-testid="mc-filters">
          <label style={STYLES.filterField}>
            <span>Task</span>
            <Select
              value={filter.task}
              onChange={(e) => change({ task: e.target.value as ModelComparisonFilter['task'] })}
              data-testid="mc-filter-task"
            >
              <option value="all">All tasks</option>
              {present.tasks.map((t) => (
                <option key={t} value={t}>
                  {formatTaskLabel(t)}
                </option>
              ))}
            </Select>
          </label>
          <label style={STYLES.filterField}>
            <span>Provider</span>
            <Select
              value={filter.provider}
              onChange={(e) => change({ provider: e.target.value as ModelComparisonFilter['provider'] })}
              data-testid="mc-filter-provider"
            >
              <option value="all">All providers</option>
              {present.providers.map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_NAMES[p]}
                </option>
              ))}
              {present.noProvider && <option value="unknown">Not recorded</option>}
            </Select>
          </label>
          {present.efforts.length > 0 && (
            <label style={STYLES.filterField}>
              <span>Effort</span>
              <Select
                value={filter.effort}
                onChange={(e) => change({ effort: e.target.value as ModelComparisonFilter['effort'] })}
                data-testid="mc-filter-effort"
              >
                <option value="all">All efforts</option>
                {present.efforts.map((lv) => (
                  <option key={lv} value={lv}>
                    {lv}
                  </option>
                ))}
                {present.noEffort && <option value="unknown">Not recorded</option>}
              </Select>
            </label>
          )}
          <label style={STYLES.filterField}>
            <span>Sort by</span>
            <Select
              value={filter.sort}
              onChange={(e) => change({ sort: e.target.value as ModelComparisonSort })}
              data-testid="mc-sort"
            >
              <option value="tries_desc">Most used</option>
              <option value="checked_desc">Best checked results</option>
              <option value="fastest">Fastest</option>
            </Select>
          </label>
          <label style={STYLES.checkLabel}>
            <input
              type="checkbox"
              checked={filter.checkedOnly}
              onChange={(e) => change({ checkedOnly: e.target.checked })}
              data-testid="mc-filter-checked-only"
            />
            Checked results only
          </label>
        </div>
      )}

      {rows.length === 0 ? (
        <div className="panel" style={STYLES.card} data-testid="mc-no-match">
          <p>No rows match these filters.</p>
          <div>
            <button
              type="button"
              className="secondary small"
              onClick={() => setFilter(DEFAULT_FILTER)}
              data-testid="mc-clear-filters"
            >
              Show all rows
            </button>
          </div>
        </div>
      ) : (
        <div className="panel" style={STYLES.tableWrap}>
          <table className="usage-table" data-testid="mc-table">
            <caption className="visually-hidden">How each model has done, by task</caption>
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">Task</th>
                <th scope="col" className="num">
                  Tries
                </th>
                <th scope="col">Passed its checks</th>
                <th scope="col">Typical time</th>
                <th scope="col">
                  <span className="visually-hidden">Details</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((cell, i) => {
                const kind = timeKind(cell);
                const isOpen = open === cell.key;
                return (
                  <Fragment key={cell.key}>
                    <tr data-testid={`mc-row-${cell.key}`}>
                      <th scope="row">
                        {cell.provider && <span className={`model-dot m-${cell.provider}`} aria-hidden="true" />}
                        <span className={cell.provider ? undefined : 'muted'}>
                          {formatProviderLabel(cell.provider)}
                        </span>
                        <span className={cell.model ? 'cell-note mono' : 'cell-note'}>
                          {formatModelLabel(cell.model)}
                        </span>
                        <span className="cell-note">{formatEffortLabel(cell.effort)}</span>
                      </th>
                      <td>{formatTaskLabel(cell.task)}</td>
                      <td className="num">{num(cell.sampleCount)}</td>
                      <td>
                        <CheckedCell checked={checkedResult(cell, enough)} />
                      </td>
                      <td>
                        {kind === 'none' ? (
                          <span className="muted">Not recorded</span>
                        ) : (
                          <>
                            {formatMs(cell.latency.medianMs)}
                            <span className="cell-note">{TIME_WORDS[kind]}</span>
                          </>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="ghost small"
                          aria-expanded={isOpen}
                          aria-controls={isOpen ? `${id}-${i}` : undefined}
                          aria-label={`Details: ${[
                            formatProviderLabel(cell.provider),
                            formatModelLabel(cell.model),
                            formatEffortLabel(cell.effort),
                            formatTaskLabel(cell.task),
                          ].join(', ')}`}
                          onClick={() => setOpen(isOpen ? null : cell.key)}
                          data-testid={`mc-details-${cell.key}`}
                        >
                          Details
                          <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={13} />
                        </button>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr id={`${id}-${i}`} data-testid="mc-row-details">
                        <td colSpan={6}>
                          <RowDetails cell={cell} enough={enough} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <details className="panel" style={STYLES.fold} data-testid="mc-about">
        <summary>What counts, and what is missing</summary>
        <div style={STYLES.foldBody}>
          <ul style={STYLES.steps}>
            <li>
              A result is checked when tests, a game check or your own review decided it. A percentage shows from{' '}
              {enough} checked results on.
            </li>
            <li>
              A try stopped by a sign-in, a usage limit or another error is shown apart. It isn&apos;t held against the
              model.
            </li>
            <li>
              A chat&apos;s time runs to the first message, not to the end of the work. Compare and Broadcast time the
              whole run, so don&apos;t set the two side by side.
            </li>
          </ul>
          <div style={STYLES.stack} data-testid="mc-unknowns-panel">
            <strong>Missing from the records</strong>
            {gaps.length > 0 ? (
              <Facts facts={gaps.map(([key, words]) => [words, num(report.unknowns[key])] as const)} />
            ) : (
              <span className="muted">Nothing is missing.</span>
            )}
          </div>
          <div style={STYLES.stack} data-testid="mc-sources-panel">
            <strong>Where the numbers come from</strong>
            <Facts
              facts={report.sourcesScanned.map(
                (s) =>
                  [
                    RECORD_SOURCE_LABELS[s.source],
                    s.available ? `${num(s.recordsFound)} found` : 'Not available',
                  ] as const,
              )}
            />
          </div>
          {report.caveats.length > 0 && (
            <details data-testid="mc-caveats">
              <summary>Technical notes</summary>
              <ul style={STYLES.steps}>
                {report.caveats.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </details>
    </>
  );

  const nothing = (
    <div className="panel" style={STYLES.card} data-testid="mc-empty">
      <h2 style={STYLES.heading}>Nothing to compare yet</h2>
      <p className="muted">
        {report.totalChatsScanned > 0
          ? `Nightport looked at ${count(report.totalChatsScanned, 'chat')} and found no answers to measure.`
          : 'This page fills in by itself as you use Nightport.'}
      </p>
      <ol style={STYLES.steps}>
        <li>Chat with any model. Each answer is counted, with its time where that can be measured.</li>
        <li>Ask it to run your tests after a change. That is what turns an answer into a pass or a fail.</li>
        <li>Then come back here and measure again.</li>
      </ol>
    </div>
  );

  const headToHead = (
    <div style={{ ...STYLES.stack, gap: 16 }} data-testid="mc-protocol-view">
      {report.controlledComparisons.length === 0 && (
        <div className="panel" style={STYLES.card} data-testid="mc-protocol-empty">
          <h2 style={STYLES.heading}>No fair head to head yet</h2>
          <p className="muted">
            A verdict needs two models doing the same tasks, from the same starting point, judged by the same check.
            Compare doesn&apos;t save all of that yet, so its runs are listed under Your chats and get no verdict here.
          </p>
        </div>
      )}
      {report.controlledComparisons.map((cmp) => (
        <HeadToHead
          key={[cmp.suiteId, formatArmLabel(cmp.baseline.arm), formatArmLabel(cmp.candidate.arm)].join(':')}
          cmp={cmp}
        />
      ))}
      <details className="panel" style={STYLES.fold} data-testid="mc-protocol-checklist">
        <summary>The rules of a fair head to head</summary>
        <ul style={{ ...STYLES.list, paddingTop: 12 }}>
          {report.protocolRequirements.map((req) => (
            <li key={req.id} style={STYLES.stack}>
              <strong>{req.title}</strong>
              <span className="muted">{req.rule}</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );

  return (
    <section className="settings" data-testid="model-comparison-panel">
      <div className="page" style={STYLES.page}>
        <div className="section-head" style={{ marginTop: 0 }}>
          <div>
            <h1>{title}</h1>
            <p className="page-intro">
              How each model has done in your own chats on this computer. Opening this page asks no model anything, and
              no prompts are shown.
            </p>
          </div>
          {onRefresh && (
            <button
              type="button"
              className="ghost small"
              onClick={() => void refresh()}
              disabled={refreshing}
              data-testid="mc-refresh"
            >
              <Icon name="refresh" size={13} />
              {refreshing ? 'Measuring...' : 'Measure again'}
            </button>
          )}
        </div>

        <div style={{ ...STYLES.rowInline, justifyContent: 'space-between' }}>
          <div className="segmented" role="group" aria-label="View">
            <button
              type="button"
              aria-pressed={view === 'observational'}
              onClick={() => setView('observational')}
              data-testid="mc-view-observational"
            >
              Your chats
            </button>
            <button
              type="button"
              aria-pressed={view === 'protocol'}
              onClick={() => setView('protocol')}
              data-testid="mc-view-protocol"
            >
              Head to head{report.controlledComparisons.length > 0 && ` (${report.controlledComparisons.length})`}
            </button>
          </div>
          {!Number.isNaN(measured.getTime()) && (
            <span className="small-label" data-testid="mc-measured-at">
              Measured{' '}
              <time dateTime={report.generatedAt}>
                {measured.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}
              </time>
            </span>
          )}
        </div>

        {view === 'protocol' ? headToHead : report.cells.length === 0 ? nothing : chats}
      </div>
    </section>
  );
}

// Controlled head-to-head model comparison protocol: schema, strict validity checks,
// deterministic seeded paired bootstrap, and Wilson 95% confidence intervals.
// Pure offline evaluation: sends nothing to any provider and accepts no raw prompt text.
import { EFFORT_LEVELS, PROVIDER_IDS, type EffortLevel, type ProviderId } from '../shared/types';
import {
  TASK_CATEGORIES,
  formatArmLabel,
  type ControlledArmIdentity,
  type ControlledArmStats,
  type ControlledCheckResult,
  type ControlledComparisonResult,
  type ControlledVerdict,
  type ProtocolRequirement,
  type TaskCategory,
} from '../shared/model-performance';

export const CONTROLLED_PROTOCOL_VERSION = '1.0';

/** Standard requirements rendered in the panel and enforced by evaluateControlledComparison. */
export const PROTOCOL_REQUIREMENTS: readonly ProtocolRequirement[] = [
  {
    id: 'frozen_suite',
    title: '1. Freeze task suite before running',
    rule: 'Every task has an immutable taskId, pinned baseCommit, deterministic verifierId, and mustPass flag recorded before any arm runs. No prompt text is logged into evaluation artifacts.',
  },
  {
    id: 'explicit_arms',
    title: '2. Pin explicit provider, model and effort',
    rule: 'Both baseline and candidate arms must record an explicit model slug and effort level. Provider defaults or unrecorded effort invalidate a controlled comparison.',
  },
  {
    id: 'matched_environment',
    title: '3. Hold tools, knowledge base and budget constant',
    rule: 'Both arms run from the same base commit with the same tool permissions, knowledge base, wall-clock cap and retry cap. Paired runs remove task difficulty noise.',
  },
  {
    id: 'verified_outcomes_only',
    title: '4. Require fresh, complete verification',
    rule: 'A pass requires automated checks with zero skipped tests and zero edits after the test run. Crashes, timeouts and cancellations always count as 0 and are never dropped.',
  },
  {
    id: 'case_level_stats',
    title: '5. Aggregate at task level with uncertainty ranges',
    rule: 'Multiple runs of one task are averaged per task so N equals distinct tasks, not runs. Decide from the seeded paired bootstrap 95% interval, Wilson 95% intervals and zero lost must-pass tasks.',
  },
];

export interface ControlledTaskSpec {
  taskId: string;
  baseCommit: string;
  verifierId: string;
  mustPass: boolean;
}

export interface ControlledBudgetSpec {
  maxWallMsPerRun: number;
  maxRetriesAllowed: number;
  sameToolPolicy: boolean;
  sameKnowledgeBase: boolean;
}

export interface ControlledThresholds {
  /** Minimum worthwhile paired pass-rate gain (0..1), e.g. 0.05 for +5 pp. */
  minGain: number;
  /** Maximum tolerable paired pass-rate loss (0..1) for a 'no_worse' verdict; 0 disables 'no_worse'. */
  maxLoss: number;
  /** Minimum number of paired tasks required before claiming better/worse/no_worse (typically >= 20). */
  minCases: number;
  /** Optional ceiling on candidate p95 latency in milliseconds. */
  maxP95LatencyMs?: number | null;
  /** Bootstrap resamples (default 4000). */
  rounds?: number;
  /** Deterministic PRNG seed (default 1). */
  seed?: number;
}

export interface ControlledProtocolSpec {
  protocolVersion?: string;
  suiteId: string;
  taskCategory: TaskCategory;
  baseline: ControlledArmIdentity;
  candidate: ControlledArmIdentity;
  tasks: readonly ControlledTaskSpec[];
  budget: ControlledBudgetSpec;
  thresholds: ControlledThresholds;
  /** Only true for A/A calibration checks where baseline and candidate intentionally match. */
  allowSameArmCalibration?: boolean;
}

export type ControlledRunStatus = 'completed' | 'failed' | 'timeout' | 'cancelled' | 'interrupted';

export interface ControlledRunRecord {
  taskId: string;
  arm: 'baseline' | 'candidate';
  runIndex: number;
  baseCommit: string;
  provider: ProviderId | null;
  model: string | null;
  effort: EffortLevel | null;
  ultra?: boolean;
  status: ControlledRunStatus;
  verifiedPassed: boolean | null;
  /** Explicit non-negative integer required by controlled protocol; null/unknown invalidates a pass. */
  skippedTests: number | null;
  changedSinceTests: boolean;
  latencyMs: number | null;
  retries: number | null;
  /** Explicit verifier identity required by controlled protocol; null/empty invalidates the run. */
  verifierId: string | null;
}

/** Wilson 95% confidence interval for a proportion in [0, 1]. Returns null when n <= 0. */
export function wilson95(passed: number, n: number, z = 1.96): readonly [number, number] | null {
  if (!Number.isFinite(passed) || !Number.isFinite(n) || n <= 0) return null;
  const p = Math.max(0, Math.min(1, passed / n));
  const denom = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / denom;
  const half = (z / denom) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

/** Nearest-rank percentile over finite values. Returns null when empty. */
export function percentile(values: readonly number[], p: number): number | null {
  const valid = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!valid.length || !Number.isFinite(p) || p <= 0 || p > 1) return null;
  const idx = Math.max(0, Math.min(valid.length - 1, Math.ceil(p * valid.length) - 1));
  return valid[idx]!;
}

/** Median over finite values. Returns null when empty. */
export function median(values: readonly number[]): number | null {
  const valid = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!valid.length) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 1 ? valid[mid]! : (valid[mid - 1]! + valid[mid]!) / 2;
}

/** Deterministic Mulberry32 PRNG so paired bootstrap ranges reproduce exactly. */
export function seededRandom(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isValidProvider(v: unknown): v is ProviderId {
  return typeof v === 'string' && (PROVIDER_IDS as readonly string[]).includes(v);
}

function isValidEffort(v: unknown): v is EffortLevel {
  return typeof v === 'string' && (EFFORT_LEVELS as readonly string[]).includes(v);
}

function isValidTaskCategory(v: unknown): v is TaskCategory {
  return typeof v === 'string' && (TASK_CATEGORIES as readonly string[]).includes(v);
}

function armsEqual(a: ControlledArmIdentity, b: ControlledArmIdentity): boolean {
  return (
    a.provider === b.provider && a.model === b.model && a.effort === b.effort && Boolean(a.ultra) === Boolean(b.ultra)
  );
}

function runMatchesArm(run: ControlledRunRecord, arm: ControlledArmIdentity): boolean {
  return (
    run.provider === arm.provider &&
    run.model === arm.model &&
    run.effort === arm.effort &&
    Boolean(run.ultra) === Boolean(arm.ultra)
  );
}

function emptyArmStats(arm: ControlledArmIdentity): ControlledArmStats {
  return {
    arm,
    taskCount: 0,
    runCount: 0,
    verifiedPassCount: 0,
    firstPassCount: 0,
    incompleteOrTimeoutCount: 0,
    passRate: null,
    wilson95: null,
    firstPassRate: null,
    latencyMedianMs: null,
    latencyP95Ms: null,
    meanRetries: null,
  };
}

function effectiveRunPass(run: ControlledRunRecord): { passed: boolean; violation: string | null } {
  if (run.status !== 'completed') {
    const contradiction =
      run.verifiedPassed === true
        ? `Run ${run.arm}/${run.taskId}#${run.runIndex} has status ${run.status} but verifiedPassed=true.`
        : null;
    return { passed: false, violation: contradiction };
  }
  if (run.verifiedPassed === null) {
    return {
      passed: false,
      violation: `Run ${run.arm}/${run.taskId}#${run.runIndex} completed without a verification verdict.`,
    };
  }
  if (run.skippedTests === null) {
    return {
      passed: false,
      violation: `Run ${run.arm}/${run.taskId}#${run.runIndex} has unknown skippedTests count and cannot count as controlled verification.`,
    };
  }
  if (run.skippedTests > 0 && run.verifiedPassed) {
    return {
      passed: false,
      violation: `Run ${run.arm}/${run.taskId}#${run.runIndex} skipped ${run.skippedTests} tests and cannot count as passed.`,
    };
  }
  if (run.changedSinceTests && run.verifiedPassed) {
    return {
      passed: false,
      violation: `Run ${run.arm}/${run.taskId}#${run.runIndex} edited files after tests and cannot count as passed.`,
    };
  }
  return { passed: run.verifiedPassed, violation: null };
}

function summarizeArm(
  arm: ControlledArmIdentity,
  tasks: readonly ControlledTaskSpec[],
  runsByTask: ReadonlyMap<string, readonly ControlledRunRecord[]>,
): { stats: ControlledArmStats; taskScores: Map<string, number> } {
  const taskScores = new Map<string, number>();
  let totalRuns = 0;
  let verifiedRunPasses = 0;
  let firstPassTaskSum = 0;
  let firstPassTasksEligible = 0;
  let incompleteOrTimeout = 0;
  const latencies: number[] = [];
  const retries: number[] = [];

  for (const task of tasks) {
    const runs = runsByTask.get(task.taskId) ?? [];
    if (!runs.length) continue;
    let taskPassSum = 0;
    let taskFirstPassSum = 0;
    let taskFirstPassKnown = 0;
    for (const r of runs) {
      totalRuns += 1;
      if (r.status !== 'completed') incompleteOrTimeout += 1;
      const eff = effectiveRunPass(r);
      if (eff.passed) {
        taskPassSum += 1;
        verifiedRunPasses += 1;
      }
      if (typeof r.retries === 'number' && Number.isInteger(r.retries) && r.retries >= 0) {
        retries.push(r.retries);
        taskFirstPassKnown += 1;
        if (eff.passed && r.retries === 0) taskFirstPassSum += 1;
      }
      if (typeof r.latencyMs === 'number' && Number.isFinite(r.latencyMs) && r.latencyMs > 0) {
        latencies.push(r.latencyMs);
      }
    }
    taskScores.set(task.taskId, taskPassSum / runs.length);
    if (taskFirstPassKnown === runs.length) {
      firstPassTasksEligible += 1;
      firstPassTaskSum += taskFirstPassSum / runs.length;
    }
  }

  const taskCount = taskScores.size;
  const scoreSum = [...taskScores.values()].reduce((a, b) => a + b, 0);
  const passRate = taskCount > 0 ? scoreSum / taskCount : null;
  const firstPassRate = firstPassTasksEligible > 0 ? firstPassTaskSum / firstPassTasksEligible : null;
  const meanRetries = retries.length > 0 ? retries.reduce((a, b) => a + b, 0) / retries.length : null;

  return {
    taskScores,
    stats: {
      arm,
      taskCount,
      runCount: totalRuns,
      verifiedPassCount: verifiedRunPasses,
      firstPassCount: Math.round(firstPassTaskSum),
      incompleteOrTimeoutCount: incompleteOrTimeout,
      passRate,
      wilson95: taskCount > 0 ? wilson95(scoreSum, taskCount) : null,
      firstPassRate,
      latencyMedianMs: median(latencies),
      latencyP95Ms: percentile(latencies, 0.95),
      meanRetries,
    },
  };
}

/**
 * Evaluates a controlled paired model comparison against strict validity gates and deterministic
 * paired bootstrap resampling. Structural violations always yield 'invalid_protocol'.
 */
export function evaluateControlledComparison(
  spec: ControlledProtocolSpec,
  records: readonly ControlledRunRecord[],
): ControlledComparisonResult {
  const protocolVersion = spec.protocolVersion ?? CONTROLLED_PROTOCOL_VERSION;
  const thresholdIssues: string[] = [];
  if (!Number.isFinite(spec.thresholds.minGain) || spec.thresholds.minGain < 0 || spec.thresholds.minGain > 1) {
    thresholdIssues.push('Invalid minGain threshold (must be in [0, 1]).');
  }
  if (!Number.isFinite(spec.thresholds.maxLoss) || spec.thresholds.maxLoss < 0 || spec.thresholds.maxLoss > 1) {
    thresholdIssues.push('Invalid maxLoss threshold (must be in [0, 1]).');
  }
  if (!Number.isInteger(spec.thresholds.minCases) || spec.thresholds.minCases < 1) {
    thresholdIssues.push('Invalid minCases threshold (must be a positive integer).');
  }
  if (
    spec.thresholds.rounds !== undefined &&
    (!Number.isInteger(spec.thresholds.rounds) || spec.thresholds.rounds < 200)
  ) {
    thresholdIssues.push('Invalid bootstrap rounds (must be an integer >= 200).');
  }
  const rounds =
    typeof spec.thresholds.rounds === 'number' &&
    Number.isInteger(spec.thresholds.rounds) &&
    spec.thresholds.rounds >= 200
      ? spec.thresholds.rounds
      : 4000;
  const seed =
    typeof spec.thresholds.seed === 'number' && Number.isInteger(spec.thresholds.seed) ? spec.thresholds.seed : 1;
  const minGain =
    Number.isFinite(spec.thresholds.minGain) && spec.thresholds.minGain >= 0 ? spec.thresholds.minGain : 0;
  const maxLoss =
    Number.isFinite(spec.thresholds.maxLoss) && spec.thresholds.maxLoss >= 0 ? spec.thresholds.maxLoss : 0;
  const minCases =
    Number.isInteger(spec.thresholds.minCases) && spec.thresholds.minCases >= 1 ? spec.thresholds.minCases : 20;

  const violations: string[] = [...thresholdIssues];
  const checks: ControlledCheckResult[] = [];
  if (thresholdIssues.length > 0) {
    checks.push({
      id: 'thresholds_valid',
      label: 'Pre-registered thresholds are valid',
      passed: false,
      detail: thresholdIssues.join(' '),
    });
  }

  // 1. Suite & arm declarations
  const armIssues: string[] = [];
  if (!spec.suiteId || !spec.suiteId.trim()) armIssues.push('Missing suiteId.');
  if (!isValidTaskCategory(spec.taskCategory) || spec.taskCategory === 'unknown') {
    armIssues.push('Controlled protocol requires a specific task category (not unknown).');
  }
  for (const [label, arm] of [
    ['baseline', spec.baseline],
    ['candidate', spec.candidate],
  ] as const) {
    if (!isValidProvider(arm.provider)) armIssues.push(`Invalid ${label} provider.`);
    if (!arm.model || !arm.model.trim()) armIssues.push(`Missing explicit ${label} model slug.`);
    if (!isValidEffort(arm.effort)) armIssues.push(`Missing explicit ${label} effort level.`);
  }
  if (!spec.allowSameArmCalibration && armsEqual(spec.baseline, spec.candidate)) {
    armIssues.push('Baseline and candidate arms are identical (set allowSameArmCalibration for A/A calibration).');
  }
  checks.push({
    id: 'explicit_arms',
    label: 'Explicit baseline and candidate arms',
    passed: armIssues.length === 0,
    detail:
      armIssues.length === 0
        ? `${formatArmLabel(spec.baseline)} vs ${formatArmLabel(spec.candidate)}`
        : armIssues.join(' '),
  });
  violations.push(...armIssues);

  // 2. Frozen task suite integrity
  const taskMap = new Map<string, ControlledTaskSpec>();
  const suiteIssues: string[] = [];
  if (spec.tasks.length === 0) suiteIssues.push('Frozen task list is empty.');
  for (const t of spec.tasks) {
    if (!t.taskId.trim()) suiteIssues.push('Task has empty taskId.');
    if (!t.baseCommit.trim()) suiteIssues.push(`Task ${t.taskId || '(unnamed)'} has empty baseCommit.`);
    if (!t.verifierId.trim()) suiteIssues.push(`Task ${t.taskId || '(unnamed)'} has empty verifierId.`);
    if (taskMap.has(t.taskId)) suiteIssues.push(`Duplicate taskId ${t.taskId} in suite.`);
    taskMap.set(t.taskId, t);
  }
  checks.push({
    id: 'frozen_suite',
    label: 'Frozen task suite pinned to commits and verifiers',
    passed: suiteIssues.length === 0,
    detail: suiteIssues.length === 0 ? `${spec.tasks.length} tasks pinned` : suiteIssues.join(' '),
  });
  violations.push(...suiteIssues);

  // 3. Environment parity
  const envIssues: string[] = [];
  if (!spec.budget.sameToolPolicy) envIssues.push('Tool permission policy differs between arms.');
  if (!spec.budget.sameKnowledgeBase) envIssues.push('Knowledge base configuration differs between arms.');
  if (!Number.isFinite(spec.budget.maxWallMsPerRun) || spec.budget.maxWallMsPerRun <= 0) {
    envIssues.push('Invalid maxWallMsPerRun budget.');
  }
  if (!Number.isInteger(spec.budget.maxRetriesAllowed) || spec.budget.maxRetriesAllowed < 0) {
    envIssues.push('Invalid maxRetriesAllowed budget.');
  }
  checks.push({
    id: 'environment_parity',
    label: 'Matched tools, knowledge base and caps',
    passed: envIssues.length === 0,
    detail:
      envIssues.length === 0
        ? `Wall cap ${spec.budget.maxWallMsPerRun} ms, retry cap ${spec.budget.maxRetriesAllowed}`
        : envIssues.join(' '),
  });
  violations.push(...envIssues);

  // 4. Validate individual runs and bucket by arm + task
  const baseRuns = new Map<string, ControlledRunRecord[]>();
  const candRuns = new Map<string, ControlledRunRecord[]>();
  const seenRunKeys = new Set<string>();
  const runMatchIssues: string[] = [];
  const verifyIssues: string[] = [];

  for (const r of records) {
    const task = taskMap.get(r.taskId);
    if (!task) {
      runMatchIssues.push(`Run references unknown taskId ${r.taskId}.`);
      continue;
    }
    const runKey = `${r.arm}:${r.taskId}:${r.runIndex}`;
    if (!Number.isInteger(r.runIndex) || r.runIndex < 0) {
      runMatchIssues.push(`Invalid runIndex on ${r.arm}/${r.taskId}.`);
      continue;
    }
    if (seenRunKeys.has(runKey)) {
      runMatchIssues.push(`Duplicate run ${runKey}.`);
      continue;
    }
    seenRunKeys.add(runKey);

    const expectedArm = r.arm === 'baseline' ? spec.baseline : spec.candidate;
    if (!runMatchesArm(r, expectedArm)) {
      runMatchIssues.push(`Run ${runKey} model/effort does not match declared ${r.arm} arm.`);
    }
    if (r.baseCommit !== task.baseCommit) {
      runMatchIssues.push(`Run ${runKey} baseCommit ${r.baseCommit} != pinned ${task.baseCommit}.`);
    }
    if (!r.verifierId || !r.verifierId.trim()) {
      runMatchIssues.push(`Run ${runKey} has unknown verifierId.`);
    } else if (r.verifierId !== task.verifierId) {
      runMatchIssues.push(`Run ${runKey} verifierId ${r.verifierId} != pinned ${task.verifierId}.`);
    }
    if (
      r.skippedTests !== null &&
      (typeof r.skippedTests !== 'number' || !Number.isInteger(r.skippedTests) || r.skippedTests < 0)
    ) {
      verifyIssues.push(`Run ${runKey} has invalid skippedTests count.`);
    }
    if (
      r.retries !== null &&
      (!Number.isInteger(r.retries) || r.retries < 0 || r.retries > spec.budget.maxRetriesAllowed)
    ) {
      runMatchIssues.push(`Run ${runKey} retries (${r.retries}) exceed budget cap (${spec.budget.maxRetriesAllowed}).`);
    }
    const eff = effectiveRunPass(r);
    if (eff.violation) verifyIssues.push(eff.violation);

    const map = r.arm === 'baseline' ? baseRuns : candRuns;
    const list = map.get(r.taskId) ?? [];
    list.push(r);
    map.set(r.taskId, list);
  }

  checks.push({
    id: 'run_identity_and_commits',
    label: 'All runs match arm config, pinned commit and verifier',
    passed: runMatchIssues.length === 0,
    detail:
      runMatchIssues.length === 0
        ? `${records.length} runs verified against suite`
        : `${runMatchIssues.length} mismatch(es): ${runMatchIssues[0]}`,
  });
  violations.push(...runMatchIssues);

  checks.push({
    id: 'verification_integrity',
    label: 'No skipped tests, stale edits or unverified passes',
    passed: verifyIssues.length === 0,
    detail:
      verifyIssues.length === 0
        ? 'All completed runs have fresh verdicts'
        : `${verifyIssues.length} issue(s): ${verifyIssues[0]}`,
  });
  violations.push(...verifyIssues);

  // 5. Paired coverage and balanced run counts per task
  const pairingIssues: string[] = [];
  const pairedTaskList: ControlledTaskSpec[] = [];
  for (const t of spec.tasks) {
    const b = baseRuns.get(t.taskId) ?? [];
    const c = candRuns.get(t.taskId) ?? [];
    if (b.length === 0 || c.length === 0) {
      pairingIssues.push(`Task ${t.taskId} missing ${b.length === 0 ? 'baseline' : 'candidate'} runs.`);
      continue;
    }
    if (b.length !== c.length) {
      pairingIssues.push(`Task ${t.taskId} unbalanced runs (baseline ${b.length}, candidate ${c.length}).`);
      continue;
    }
    pairedTaskList.push(t);
  }
  checks.push({
    id: 'paired_coverage',
    label: 'Complete balanced pairing across frozen tasks',
    passed: pairingIssues.length === 0 && pairedTaskList.length === spec.tasks.length && spec.tasks.length > 0,
    detail:
      pairingIssues.length === 0
        ? `${pairedTaskList.length} of ${spec.tasks.length} tasks paired`
        : `${pairingIssues.length} pairing gap(s): ${pairingIssues[0]}`,
  });
  violations.push(...pairingIssues);

  const baseSum = spec.tasks.length
    ? summarizeArm(spec.baseline, spec.tasks, baseRuns)
    : { stats: emptyArmStats(spec.baseline), taskScores: new Map<string, number>() };
  const candSum = spec.tasks.length
    ? summarizeArm(spec.candidate, spec.tasks, candRuns)
    : { stats: emptyArmStats(spec.candidate), taskScores: new Map<string, number>() };

  // 6. Must-pass check (on candidate)
  const lostMustPassIds: string[] = [];
  for (const t of pairedTaskList) {
    if (!t.mustPass) continue;
    const score = candSum.taskScores.get(t.taskId) ?? 0;
    if (score < 1) lostMustPassIds.push(t.taskId);
  }
  checks.push({
    id: 'must_pass',
    label: 'Zero lost must-pass tasks',
    passed: lostMustPassIds.length === 0,
    detail: lostMustPassIds.length === 0 ? 'All must-pass tasks held' : `Lost must-pass: ${lostMustPassIds.join(', ')}`,
  });

  // 7. Sample size gate
  const hasEnoughCases = pairedTaskList.length >= minCases;
  checks.push({
    id: 'sample_size',
    label: `Minimum paired task count (>= ${minCases})`,
    passed: hasEnoughCases,
    detail: `${pairedTaskList.length} paired tasks (requires ${minCases} for a decision)`,
  });

  // 8. Optional latency p95 ceiling gate
  const maxP95 = spec.thresholds.maxP95LatencyMs ?? null;
  let latencyBudgetFailed = false;
  if (maxP95 !== null && Number.isFinite(maxP95) && maxP95 > 0) {
    const candP95 = candSum.stats.latencyP95Ms;
    const ok = candP95 !== null && candP95 <= maxP95;
    latencyBudgetFailed = !ok;
    checks.push({
      id: 'latency_budget',
      label: `Candidate p95 latency within ${Math.round(maxP95)} ms`,
      passed: ok,
      detail:
        candP95 === null
          ? 'Candidate p95 latency is unknown'
          : `Candidate p95 is ${Math.round(candP95)} ms (limit ${Math.round(maxP95)} ms)`,
    });
  }

  // 9. Paired differences & seeded bootstrap (suppressed when structural protocol violations exist)
  const diffs =
    violations.length === 0
      ? pairedTaskList.map((t) => (candSum.taskScores.get(t.taskId) ?? 0) - (baseSum.taskScores.get(t.taskId) ?? 0))
      : [];
  const passRateDelta = diffs.length > 0 ? diffs.reduce((a, b) => a + b, 0) / diffs.length : null;
  let deltaBootstrap95: readonly [number, number] | null = null;
  if (diffs.length > 0) {
    const rng = seededRandom(seed);
    const means: number[] = [];
    const n = diffs.length;
    for (let r = 0; r < rounds; r++) {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += diffs[Math.floor(rng() * n)]!;
      means.push(sum / n);
    }
    means.sort((a, b) => a - b);
    deltaBootstrap95 = [means[Math.floor(rounds * 0.025)]!, means[Math.ceil(rounds * 0.975) - 1]!];
  }

  const latencyP95DeltaMs =
    candSum.stats.latencyP95Ms !== null && baseSum.stats.latencyP95Ms !== null
      ? candSum.stats.latencyP95Ms - baseSum.stats.latencyP95Ms
      : null;

  // 10. Verdict
  let verdict: ControlledVerdict;
  let verdictSummary: string;
  if (violations.length > 0) {
    verdict = 'invalid_protocol';
    verdictSummary = `Protocol invalid (${violations.length} violation${violations.length === 1 ? '' : 's'}): ${violations[0]}`;
  } else if (lostMustPassIds.length > 0) {
    verdict = 'blocked';
    verdictSummary = `Blocked: candidate lost ${lostMustPassIds.length} must-pass task${lostMustPassIds.length === 1 ? '' : 's'} (${lostMustPassIds.join(', ')}).`;
  } else if (latencyBudgetFailed) {
    verdict = 'blocked';
    verdictSummary = `Blocked: candidate p95 latency did not stay within the ${Math.round(maxP95!)} ms ceiling.`;
  } else if (!hasEnoughCases || !deltaBootstrap95) {
    verdict = 'not_shown';
    verdictSummary = `Not shown: only ${pairedTaskList.length} paired tasks ran (protocol requires at least ${minCases}).`;
  } else if (deltaBootstrap95[0] >= minGain && deltaBootstrap95[0] > 0) {
    verdict = 'better';
    verdictSummary = `Better: paired 95% interval stays above the +${(minGain * 100).toFixed(1)} pp gain threshold with zero lost must-pass tasks.`;
  } else if (deltaBootstrap95[1] < 0) {
    verdict = 'worse';
    verdictSummary = 'Worse: paired 95% interval lies entirely below 0.';
  } else if (maxLoss > 0 && deltaBootstrap95[0] >= -maxLoss) {
    verdict = 'no_worse';
    verdictSummary = `No worse: paired 95% lower bound stays within the -${(maxLoss * 100).toFixed(1)} pp allowed loss.`;
  } else {
    verdict = 'not_shown';
    verdictSummary = 'Not shown: paired 95% interval crosses 0 (or does not clear the minimum gain threshold).';
  }

  return {
    protocolVersion,
    suiteId: spec.suiteId,
    taskCategory: isValidTaskCategory(spec.taskCategory) ? spec.taskCategory : 'unknown',
    seed,
    rounds,
    minGain,
    maxLoss,
    minCases,
    pairedTasks: pairedTaskList.length,
    baseline: baseSum.stats,
    candidate: candSum.stats,
    passRateDelta,
    deltaBootstrap95,
    latencyP95DeltaMs,
    lostMustPassIds,
    verdict,
    verdictSummary,
    checks,
    violations,
  };
}

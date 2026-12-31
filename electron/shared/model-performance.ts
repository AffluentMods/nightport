import { PROVIDER_NAMES, type ProviderId, type EffortLevel } from './types';
/** Allowlisted structural task buckets derived from Nightport metadata, never from raw prompts. */
export const TASK_CATEGORIES = [
  'compare',
  'team_build',
  'deliverable_build',
  'deliverable_design',
  'deliverable_asset',
  'code_review',
  'code_build',
  'game_check',
  'broadcast',
  'coding',
  'architecture',
  'ui_vision',
  'art_3d',
  'audio',
  'playtest',
  'security_review',
  'boilerplate',
  'unknown',
] as const;

export type TaskCategory = (typeof TASK_CATEGORIES)[number];

export const TASK_CATEGORY_LABELS: Record<TaskCategory, string> = {
  compare: 'Compare run',
  team_build: 'Team task',
  deliverable_build: 'Deliverable: build',
  deliverable_design: 'Deliverable: design doc',
  deliverable_asset: 'Deliverable: asset',
  code_review: 'Review chat',
  code_build: 'Build chat',
  game_check: 'Game check',
  broadcast: 'Broadcast',
  coding: 'Domain: coding',
  architecture: 'Domain: architecture',
  ui_vision: 'Domain: UI and vision',
  art_3d: 'Domain: 3D art',
  audio: 'Domain: audio',
  playtest: 'Domain: playtest',
  security_review: 'Domain: security review',
  boilerplate: 'Domain: boilerplate',
  unknown: 'Unknown (unclassified chat)',
};

export type LatencyPrecision = 'exact_ms' | 'coarse_wall_sec' | 'unknown';

export type OutcomeState =
  | 'verified_first_pass'
  | 'verified_after_retry'
  | 'verified_pass_retry_unknown'
  | 'verified_fail'
  | 'unverified'
  | 'incomplete';

export type VerificationSource =
  | 'automated_tests'
  | 'deliverable_review'
  | 'game_proof'
  | 'game_checks'
  | 'compare_kept'
  | 'provider_error'
  | 'none';

export type RecordSource = 'compare_run' | 'team_task' | 'deliverable' | 'broadcast' | 'chat_turn';

export const RECORD_SOURCE_LABELS: Record<RecordSource, string> = {
  compare_run: 'Compare runs',
  team_task: 'Team tasks',
  deliverable: 'Review feed deliverables',
  broadcast: 'Broadcast dispatches',
  chat_turn: 'Chat turns',
};

export interface LatencySummary {
  measuredCount: number;
  exactMsCount: number;
  coarseWallCount: number;
  unknownCount: number;
  medianMs: number | null;
  p95Ms: number | null;
  minMs: number | null;
  maxMs: number | null;
}

export interface RetrySummary {
  measuredCount: number;
  unknownCount: number;
  zeroRetryCount: number;
  retriedCount: number;
  totalRetries: number | null;
  meanRetries: number | null;
  retryRate: number | null;
}

export interface OutcomeSummary {
  verifiedFirstPass: number;
  verifiedAfterRetry: number;
  verifiedPassRetryUnknown: number;
  verifiedFail: number;
  unverified: number;
  incomplete: number;
  verifiedTotal: number;
  verifiedPassRateAll: number | null;
  verifiedPassRateAmongVerified: number | null;
  firstPassRate: number | null;
  verifiedPassWilson95: readonly [number, number] | null;
  sources: Partial<Record<VerificationSource, number>>;
}

export interface TokenSummary {
  measuredCount: number;
  unknownCount: number;
  medianTokens: number | null;
  exactCostCount: number;
  totalExactCostUsd: number | null;
  unpricedPlanCount: number;
}

export interface ModelPerformanceCell {
  key: string;
  /** Null when local records contain no immutable provider evidence for these observations. */
  provider: ProviderId | null;
  /** Null when local records did not store an immutable model slug for the turn or trial. */
  model: string | null;
  /** Null when local records did not pin an immutable effort level for the turn or trial. */
  effort: EffortLevel | null;
  /** True when ultra was pinned on for every sample, false when pinned off, 'mixed', or null when unrecorded. */
  ultra: boolean | 'mixed' | null;
  task: TaskCategory;
  sampleCount: number;
  lowSample: boolean;
  latency: LatencySummary;
  retries: RetrySummary;
  outcomes: OutcomeSummary;
  tokens: TokenSummary;
  recordSources: Partial<Record<RecordSource, number>>;
}

export interface UnknownBreakdown {
  missingProvider: number;
  missingModel: number;
  missingEffort: number;
  missingTaskCategory: number;
  missingLatency: number;
  coarseLatencyOnly: number;
  confoundedLatencyExcluded: number;
  missingRetryCount: number;
  unverifiedOutcomes: number;
  staleTestsAfterEdit: number;
  incompleteRuns: number;
  unpricedPlanTurns: number;
  unpinnedCompareRunsExcluded: number;
  conflictingAttribution: number;
}

export interface SourceScanStatus {
  source: RecordSource;
  recordsFound: number;
  available: boolean;
  note: string;
}

export interface ControlledArmIdentity {
  provider: ProviderId | null;
  model: string | null;
  effort: EffortLevel | null;
  ultra?: boolean;
}

export interface ControlledCheckResult {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export type ControlledVerdict = 'better' | 'worse' | 'no_worse' | 'not_shown' | 'blocked' | 'invalid_protocol';

export interface ControlledArmStats {
  arm: ControlledArmIdentity;
  taskCount: number;
  runCount: number;
  verifiedPassCount: number;
  firstPassCount: number;
  incompleteOrTimeoutCount: number;
  passRate: number | null;
  wilson95: readonly [number, number] | null;
  firstPassRate: number | null;
  latencyMedianMs: number | null;
  latencyP95Ms: number | null;
  meanRetries: number | null;
}

export interface ControlledComparisonResult {
  protocolVersion: string;
  suiteId: string;
  taskCategory: TaskCategory;
  seed: number;
  rounds: number;
  minGain: number;
  maxLoss: number;
  minCases: number;
  pairedTasks: number;
  baseline: ControlledArmStats;
  candidate: ControlledArmStats;
  passRateDelta: number | null;
  deltaBootstrap95: readonly [number, number] | null;
  latencyP95DeltaMs: number | null;
  lostMustPassIds: string[];
  verdict: ControlledVerdict;
  verdictSummary: string;
  checks: ControlledCheckResult[];
  violations: string[];
}

export interface ProtocolRequirement {
  id: string;
  title: string;
  rule: string;
}

export interface ModelPerformanceReport {
  schemaVersion: 1;
  generatedAt: string;
  measurementMode: 'observational_local';
  totalObservations: number;
  totalChatsScanned: number;
  lowSampleThreshold: number;
  cells: ModelPerformanceCell[];
  unknowns: UnknownBreakdown;
  sourcesScanned: SourceScanStatus[];
  controlledComparisons: ControlledComparisonResult[];
  protocolRequirements: ProtocolRequirement[];
  caveats: string[];
}

export function formatProviderLabel(provider: ProviderId | null): string {
  return provider ? (PROVIDER_NAMES[provider] ?? provider) : 'Unknown provider';
}
export function formatArmLabel(arm: ControlledArmIdentity): string {
  const parts = [formatProviderLabel(arm.provider), arm.model ?? 'model unknown', `effort: ${arm.effort ?? 'unknown'}`];
  if (arm.ultra) parts.push('ultra');
  return parts.join(', ');
}
